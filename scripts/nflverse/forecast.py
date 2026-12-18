"""Build the public weekly forecast (approved optimization proposal, P1). Public nflverse data only."""
import argparse
import datetime as dtm
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

import numpy as np
import polars as pl
import lightgbm as lgb
import nflreadpy as nfl

from scripts.nflverse import fetch

FIRST, MAXW = 2016, 17
POS = ["QB", "RB", "WR", "TE"]
KEY = ["player_id", "season"]
HISTORY = ["gp", "ppg", "r3", "sd", "p_g", "p_ppg", "team_pts_pg"]
USAGE = ["tshare", "cshare", "r_tshare", "r_cshare", "airshare", "tdshare", "tgt_pg", "car_pg", "att_pg", "r_tgt_pg", "r_car_pg", "r_att_pg",
         "nontd_per_opp", "td_pg", "ptd_pg", "team_att_pg", "team_car_pg", "team_tgt_pg", "snap_avg", "r_snap", "p_tshare", "p_cshare"]
LINES = ["implied", "total", "spread", "line_pct"]
QB = ["qb_out", "qb_back", "q_start", "q_recent", "qb_delta", "qb_delta_pts", "qb_new", "is_starter"]
OTHER = ["pos_i", "home", "week", "qdnp"]
FEATURES = ["pos_i", "gp", "ppg", "r3", "sd", "p_g", "p_ppg", "team_pts_pg", "home", "week", "qdnp"] + USAGE + LINES + \
           ["qb_out", "qb_back", "q_start", "q_recent", "qb_delta", "qb_delta_pts", "qb_new", "is_starter"]
GROUPS = {"history": HISTORY, "usage": USAGE, "lines": LINES, "qb": QB, "other": OTHER}
SEEDS = (7, 11, 23)
PARAMS = dict(objective="regression", learning_rate=0.03, num_leaves=31, min_data_in_leaf=100, bagging_fraction=0.8, bagging_freq=1,
              feature_fraction=0.8, lambda_l2=1.0, verbose=-1, num_threads=1, deterministic=True, force_row_wise=True)
ROUNDS = 500
CALIBRATION = {"QB": (0.709, 1.134, 1.001), "RB": (1.025, 1.031, 0.982), "WR": (1.026, 1.048, 0.972), "TE": (1.108, 1.046, 0.989)}
DEPTH = {"promoted to starter": 1.073, "demoted from starter": 0.778, "moved down": 0.793, "off chart": 0.713, "new on chart": 0.851,
         "moved up": 1.0, "unchanged": 1.0, "no depth data": 1.0}
COLUMNS = {
    "player_stats": ["player_id", "position", "season", "week", "season_type", "team", "targets", "carries", "attempts", "passing_yards",
                     "passing_tds", "passing_interceptions", "rushing_tds", "receiving_tds", "receiving_air_yards", "fantasy_points_ppr"],
    "schedules": ["season", "week", "game_type", "gameday", "home_team", "away_team", "home_score", "away_score", "spread_line", "total_line",
                  "home_qb_id", "away_qb_id"],
    "injuries": ["season", "week", "game_type", "gsis_id", "report_status", "practice_status"],
    "snap_counts": ["season", "week", "game_type", "pfr_player_id", "offense_pct"],
    "rosters_weekly": ["season", "week", "game_type", "team", "position", "status", "gsis_id", "pfr_id"],
    "players": ["gsis_id", "espn_id", "display_name"],
    "depth_charts": ["dt", "team", "gsis_id", "pos_abb", "pos_rank"],
}


def normalize(name, frame):
    frame = frame.select(COLUMNS[name])
    casts = [pl.col(c).cast(pl.Int32) for c in ("season", "week", "pos_rank") if c in frame.columns]
    casts += [pl.col(c).cast(pl.Utf8) for c in ("gsis_id", "espn_id", "player_id", "pfr_id", "pfr_player_id", "home_qb_id", "away_qb_id", "dt", "gameday")
              if c in frame.columns]
    return frame.with_columns(casts)


def ratio(a, b):
    return pl.when(pl.col(b) > 0).then(pl.col(a) / pl.col(b)).otherwise(None)


def target_week(sch, season):
    open_weeks = sch.filter((pl.col("season") == season) & (pl.col("game_type") == "REG") & pl.col("home_score").is_null())["week"]
    w = open_weeks.min() if open_weeks.len() else None
    return w if w is not None and 2 <= w <= MAXW else None


def calibration_factor(pos, raw):
    return CALIBRATION[pos][0 if raw < 8 else 1 if raw < 14 else 2]


def classify_move(rank_now, rank_before):
    a, b = rank_now, rank_before
    if a is None and b is None:
        return "no depth data"
    return ("off chart" if a is None else "new on chart" if b is None else "promoted to starter" if a == 1 and b > 1 else
            "demoted from starter" if a > 1 and b == 1 else "moved down" if a > b else "moved up" if a < b else "unchanged")


def expected_qb(qb_ranks, prev_starter, out_now, reserve_now):
    """qb_ranks: [(gsis, pos_rank)] from the team's latest depth snapshot, or None when the team has none.
    Returns (expected starter gsis or None, status)."""
    gone = set(out_now)
    if qb_ranks is None:
        if prev_starter is not None and prev_starter not in gone and prev_starter not in reserve_now:
            return prev_starter, "previous starter"
        return None, "none"
    ok = sorted((r, g) for g, r in qb_ranks if g is not None and g not in gone)
    if not ok:
        return None, "none"
    proxy = ok[0][1]
    if prev_starter is None or proxy == prev_starter or prev_starter in gone or prev_starter in reserve_now:
        return proxy, "expected"
    return proxy, "unconfirmed"


def prepare(d, season):
    """Player-week rows up to the target week, shared by the forecast and the fundamentals. None when no week is open."""
    W = target_week(d["schedules"], season)
    if W is None:
        return None
    ps_all = d["player_stats"].filter((pl.col("season_type") == "REG") & pl.col("season").is_between(FIRST, season) & (pl.col("week") <= MAXW)
                                      & ((pl.col("season") < season) | (pl.col("week") < W))).with_columns(
        pl.col(c).fill_null(0) for c in ["targets", "carries", "attempts", "passing_tds", "rushing_tds", "receiving_tds", "fantasy_points_ppr", "receiving_air_yards"])
    team_week = ps_all.group_by(["season", "week", "team"]).agg(
        t_tgt=pl.col("targets").sum(), t_car=pl.col("carries").sum(), t_att=pl.col("attempts").sum(),
        t_td=(pl.col("passing_tds") + pl.col("rushing_tds")).sum(), t_air=pl.col("receiving_air_yards").sum())
    pg = ps_all.filter(pl.col("position").is_in(POS)).join(team_week, on=["season", "week", "team"], how="left").with_columns(
        pts=pl.col("fantasy_points_ppr"), td=pl.col("rushing_tds") + pl.col("receiving_tds"), ptd=pl.col("passing_tds"), g=pl.lit(1),
    ).with_columns(nontd=pl.col("pts") - 6 * pl.col("td") - 4 * pl.col("ptd"), rec_air=pl.col("receiving_air_yards")).sort(["player_id", "season", "week"])
    SUMS = ["g", "pts", "nontd", "td", "ptd", "targets", "carries", "attempts", "rec_air", "t_tgt", "t_car", "t_att", "t_td", "t_air"]
    pg = pg.with_columns([pl.col(c).cum_sum().over(KEY).alias(f"c_{c}") for c in SUMS]
                         + [pl.col(c).rolling_sum(3, min_samples=1).over(KEY).alias(f"r_{c}") for c in SUMS]
                         + [(pl.col("pts") ** 2).cum_sum().over(KEY).alias("c_pts2"), pl.col("week").alias("last_week")])
    hist = pg.select(KEY + ["week", "last_week", "c_pts2"] + [f"c_{c}" for c in SUMS] + [f"r_{c}" for c in SUMS]).sort("week")
    prev = pg.group_by(KEY).agg(p_g=pl.col("g").sum(), p_pts=pl.col("pts").sum(), p_tgt=pl.col("targets").sum(), p_car=pl.col("carries").sum(),
                                p_ttgt=pl.col("t_tgt").sum(), p_tcar=pl.col("t_car").sum()).with_columns(
        p_ppg=pl.col("p_pts") / pl.col("p_g"), p_tshare=pl.col("p_tgt") / pl.col("p_ttgt"), p_cshare=pl.col("p_car") / pl.col("p_tcar"),
        season=pl.col("season") + 1).select(KEY + ["p_g", "p_ppg", "p_tshare", "p_cshare"])

    sch = d["schedules"].filter((pl.col("game_type") == "REG") & pl.col("season").is_between(FIRST, season) & (pl.col("week") <= MAXW)
                                & ((pl.col("season") < season) | (pl.col("week") <= W)))
    home = sch.select("season", "week", "gameday", team="home_team", opp="away_team", home=pl.lit(1), implied=pl.col("total_line") / 2 + pl.col("spread_line") / 2,
                      total="total_line", spread="spread_line", scored="home_score", starter="home_qb_id")
    away = sch.select("season", "week", "gameday", team="away_team", opp="home_team", home=pl.lit(0), implied=pl.col("total_line") / 2 - pl.col("spread_line") / 2,
                      total="total_line", spread=-pl.col("spread_line"), scored="away_score", starter="away_qb_id")
    tw = pl.concat([home, away]).with_columns(wk_avg_implied=pl.col("implied").mean().over(["season", "week"])).sort(["team", "season", "week"])
    tw = tw.with_columns(prev_game_week=pl.col("week").shift(1).over(["team", "season"]))
    tvol = team_week.join(tw.select("season", "week", "team", "scored"), on=["season", "week", "team"], how="left").sort(["team", "season", "week"]).with_columns(
        tg=pl.lit(1).cum_sum().over(["team", "season"]), tc_att=pl.col("t_att").cum_sum().over(["team", "season"]),
        tc_car=pl.col("t_car").cum_sum().over(["team", "season"]), tc_tgt=pl.col("t_tgt").cum_sum().over(["team", "season"]),
        tc_pts=pl.col("scored").cum_sum().over(["team", "season"])).select("team", "season", "week", "tg", "tc_att", "tc_car", "tc_tgt", "tc_pts").sort("week")

    inj = d["injuries"].filter((pl.col("game_type") == "REG") & pl.col("season").is_between(FIRST, season)).select(
        "season", "week", player_id="gsis_id", report="report_status", practice="practice_status").unique(["season", "week", "player_id"], keep="last")
    ros = d["rosters_weekly"].filter((pl.col("game_type") == "REG") & pl.col("season").is_between(FIRST, season) & (pl.col("week") <= MAXW)
                                     & pl.col("position").is_in(POS) & pl.col("status").is_in(["ACT", "INA", "RES"]) & pl.col("gsis_id").is_not_null())
    hist_ros = ros.filter((pl.col("season") < season) | (pl.col("week") < W))
    cur = ros.filter((pl.col("season") == season) & (pl.col("week") <= W))
    cur = cur.filter(pl.col("week") == pl.col("week").max().over("team")).with_columns(week=pl.lit(W, pl.Int32))
    ros = pl.concat([hist_ros, cur]).select("season", "week", "team", "position", "status", "pfr_id", player_id="gsis_id").unique(
        ["season", "week", "player_id"], keep="last")
    ros = ros.join(inj, on=["season", "week", "player_id"], how="left").with_columns(
        unavailable=((pl.col("status") == "RES") | pl.col("report").is_in(["Out", "Doubtful"]).fill_null(False)).fill_null(False),
        qdnp=((pl.col("report") == "Questionable").fill_null(False) & pl.col("practice").str.starts_with("Did Not Participate").fill_null(False)))

    u = ros.join(tw, on=["season", "week", "team"], how="inner").sort("week")
    u = u.join_asof(hist, on="week", by=KEY, strategy="backward", allow_exact_matches=False, check_sortedness=False)
    u = u.join(prev, on=KEY, how="left").sort("week")
    u = u.join_asof(tvol.rename({"week": "tv_week"}).with_columns(week=pl.col("tv_week")).sort("week"), on="week", by=["team", "season"],
                    strategy="backward", allow_exact_matches=False, check_sortedness=False)
    sn = d["snap_counts"].filter((pl.col("game_type") == "REG") & pl.col("season").is_between(FIRST, season)).select(
        "season", "week", pfr_id="pfr_player_id", snap="offense_pct").sort(["pfr_id", "season", "week"]).with_columns(
        c_snap=pl.col("snap").cum_sum().over(["pfr_id", "season"]), c_sng=pl.lit(1).cum_sum().over(["pfr_id", "season"]),
        r_snap=pl.col("snap").rolling_mean(3, min_samples=1).over(["pfr_id", "season"])).with_columns(
        snap_avg=pl.col("c_snap") / pl.col("c_sng")).select("pfr_id", "season", "week", "snap_avg", "r_snap").sort("week")
    u = u.sort("week").join_asof(sn, on="week", by=["pfr_id", "season"], strategy="backward", allow_exact_matches=False, check_sortedness=False)
    act = ps_all.select(KEY + ["week", pl.col("fantasy_points_ppr").alias("actual")])
    u = u.join(act, on=KEY + ["week"], how="left").with_columns(pl.col("actual").fill_null(0.0))
    u = u.with_columns(
        gp=pl.col("c_g").fill_null(0), ppg=ratio("c_pts", "c_g"), r3=ratio("r_pts", "r_g"),
        sd=((pl.col("c_pts2") / pl.col("c_g")) - (pl.col("c_pts") / pl.col("c_g")) ** 2).clip(0, None).sqrt(),
        tshare=ratio("c_targets", "c_t_tgt"), cshare=ratio("c_carries", "c_t_car"), r_tshare=ratio("r_targets", "r_t_tgt"),
        r_cshare=ratio("r_carries", "r_t_car"), airshare=ratio("c_rec_air", "c_t_air"), tdshare=ratio("c_td", "c_t_td"),
        tgt_pg=ratio("c_targets", "c_g"), car_pg=ratio("c_carries", "c_g"), att_pg=ratio("c_attempts", "c_g"),
        r_tgt_pg=ratio("r_targets", "r_g"), r_car_pg=ratio("r_carries", "r_g"), r_att_pg=ratio("r_attempts", "r_g"),
        nontd_per_opp=pl.when((pl.col("c_targets") + pl.col("c_carries") + pl.col("c_attempts")) > 0).then(
            pl.col("c_nontd") / (pl.col("c_targets") + pl.col("c_carries") + pl.col("c_attempts"))).otherwise(None),
        td_pg=ratio("c_td", "c_g"), ptd_pg=ratio("c_ptd", "c_g"), team_att_pg=ratio("tc_att", "tg"), team_car_pg=ratio("tc_car", "tg"),
        team_tgt_pg=ratio("tc_tgt", "tg"), team_pts_pg=ratio("tc_pts", "tg"), line_pct=pl.col("implied") / pl.col("wk_avg_implied") - 1,
        played_prev=(pl.col("last_week") == pl.col("prev_game_week")))
    qbs = u.filter(pl.col("position") == "QB").sort(["c_attempts", "player_id"], descending=[True, False], nulls_last=True).group_by(
        ["season", "week", "team"], maintain_order=True).first().select(
        "season", "week", "team", qb_out=pl.col("unavailable") & (pl.col("gp") >= 2),
        qb_back=~pl.col("unavailable") & ~pl.col("played_prev").fill_null(False) & (pl.col("gp") >= 2))
    u = u.join(qbs, on=["season", "week", "team"], how="left").with_columns(pl.col("qb_out", "qb_back").fill_null(False))

    # ---- QB starter and quality
    def t():
        return pl.col("season") * 100 + pl.col("week")
    qg = d["player_stats"].filter((pl.col("season_type") == "REG") & (pl.col("week") <= MAXW) & ((pl.col("season") < season) | (pl.col("week") < W))
                                  & (pl.col("attempts").fill_null(0) > 0)).select(
        "player_id", "season", "week", att=pl.col("attempts"),
        pp=0.04 * pl.col("passing_yards").fill_null(0) + 4 * pl.col("passing_tds").fill_null(0) - 2 * pl.col("passing_interceptions").fill_null(0),
    ).with_columns(t=t()).sort(["player_id", "t"]).with_columns(
        r_pp=pl.col("pp").rolling_sum(16, min_samples=1).over("player_id"), r_att=pl.col("att").rolling_sum(16, min_samples=1).over("player_id"),
    ).with_columns(q=(pl.col("r_pp") + 200 * 0.36) / (pl.col("r_att") + 200)).select("player_id", "t", "q").sort("t")
    def qual(pid):
        return (lambda r: 0.36 if r.height == 0 else float(r["q"][-1]))(qg.filter((pl.col("player_id") == pid) & (pl.col("t") < season * 100 + W)))

    dc = d["depth_charts"].filter(pl.col("gsis_id").is_not_null() & pl.col("pos_abb").is_in(POS)).with_columns(day=pl.col("dt").str.slice(0, 10))
    cur_inj = inj.filter((pl.col("season") == season) & (pl.col("week") == W))
    out_now = set(cur_inj.filter(pl.col("report").is_in(["Out", "Doubtful"]))["player_id"].to_list())
    reserve_now = set(ros.filter((pl.col("season") == season) & (pl.col("week") == W) & (pl.col("status") == "RES"))["player_id"].to_list())
    gameday = dict(tw.filter((pl.col("season") == season) & (pl.col("week") == W)).select("team", "gameday").iter_rows())

    def snapshot(team, cut):
        s = dc.filter((pl.col("team") == team) & (pl.col("day") < cut))
        return None if s.height == 0 else s.filter(pl.col("dt") == s["dt"].max())

    expected, moves, teams = {}, {}, []
    st_hist = tw.filter((pl.col("season") < season) | (pl.col("week") < W)).select("season", "week", "team", "starter")
    for team, day in sorted(gameday.items()):
        now = snapshot(team, day)
        before = snapshot(team, str(dtm.date.fromisoformat(day) - dtm.timedelta(days=6)))
        prev_rows = st_hist.filter((pl.col("team") == team) & (pl.col("season") == season)).sort("week")
        prev_starter = prev_rows["starter"][-1] if prev_rows.height else None
        qb_ranks = None if now is None else list(now.filter(pl.col("pos_abb") == "QB").select("gsis_id", "pos_rank").iter_rows())
        proxy, status = expected_qb(qb_ranks, prev_starter, out_now, reserve_now)
        expected[team] = proxy
        teams.append({"team": team, "expectedQB": proxy, "previousQB": prev_starter, "qbStatus": status})
        if now is None or before is None:
            continue
        rn = dict(now.group_by("gsis_id").agg(pl.col("pos_rank").min()).iter_rows())
        rb = dict(before.group_by("gsis_id").agg(pl.col("pos_rank").min()).iter_rows())
        for pid in set(rn) | set(rb):
            moves[pid] = classify_move(rn.get(pid), rb.get(pid))

    st = pl.concat([st_hist, pl.DataFrame({"season": [season] * len(expected), "week": [W] * len(expected), "team": list(expected),
                                           "starter": list(expected.values())}, schema={"season": pl.Int32, "week": pl.Int32, "team": pl.Utf8, "starter": pl.Utf8})])
    st = st.with_columns(t=t()).sort("t").join_asof(qg.rename({"player_id": "starter"}), on="t", by="starter", strategy="backward",
                                                     allow_exact_matches=False, check_sortedness=False)
    st = st.with_columns(q_start=pl.col("q").fill_null(0.36)).drop("q").sort(["team", "season", "week"]).with_columns(
        q_recent=pl.col("q_start").shift(1).rolling_mean(3, min_samples=1).over(["team", "season"]),
        prev_starter=pl.col("starter").shift(1).over(["team", "season"])).with_columns(
        qb_delta=pl.col("q_start") - pl.col("q_recent"), qb_new=(pl.col("starter") != pl.col("prev_starter")).fill_null(False).cast(pl.Int8),
    ).select("season", "week", "team", "starter", "prev_starter", "q_start", "q_recent", "qb_delta", "qb_new")
    u = u.drop("starter").join(st, on=["season", "week", "team"], how="left").with_columns(
        is_starter=pl.when(pl.col("position") == "QB").then((pl.col("player_id") == pl.col("starter")).fill_null(False).cast(pl.Int8)).otherwise(None),
        qb_delta_pts=pl.col("qb_delta") * pl.col("team_att_pg"))
    u = u.with_columns(pl.col("qb_out", "qb_back", "qdnp").cast(pl.Int8), pos_i=pl.col("position").replace_strict({"QB": 0, "RB": 1, "WR": 2, "TE": 3}))
    return {"W": W, "u": u, "ros": ros, "expected": expected, "moves": moves, "teams": teams, "qual": qual}


def build(d, season):
    p = prepare(d, season)
    if p is None:
        return None
    W, u, expected, moves, teams, qual = p["W"], p["u"], p["expected"], p["moves"], p["teams"], p["qual"]
    train = u.filter(((pl.col("season") < season) | (pl.col("week") < W)) & (pl.col("week") >= 2) & ~pl.col("unavailable") & (pl.col("gp") >= 1)).sort(["season", "week", "player_id"])
    test = u.filter((pl.col("season") == season) & (pl.col("week") == W) & (pl.col("gp") >= 1)).sort("player_id")
    # QB variants: as starter (team starter = this QB) and as backup (team features of the expected starter, is_starter 0)
    qb_rows = test.filter(pl.col("position") == "QB")
    as_start = qb_rows.with_columns(q_start=pl.Series([qual(p) for p in qb_rows["player_id"]]), is_starter=pl.lit(1, pl.Int8),
                                    qb_new=(pl.col("player_id") != pl.col("prev_starter")).fill_null(False).cast(pl.Int8)).with_columns(
        qb_delta=pl.col("q_start") - pl.col("q_recent")).with_columns(qb_delta_pts=pl.col("qb_delta") * pl.col("team_att_pg"))
    as_bench = qb_rows.with_columns(is_starter=pl.lit(0, pl.Int8))

    Xtr = train.select(FEATURES).cast(pl.Float64).to_numpy(); y = train["actual"].to_numpy()
    models = [lgb.train(dict(PARAMS, seed=s), lgb.Dataset(Xtr, y, categorical_feature=[FEATURES.index("pos_i")]), num_boost_round=ROUNDS) for s in SEEDS]
    def X(f):
        return f.select(FEATURES).cast(pl.Float64).to_numpy()
    def pred(f):
        return np.mean([m.predict(X(f)) for m in models], axis=0)
    contrib = np.mean([m.predict(X(test), pred_contrib=True) for m in models], axis=0)
    raw = np.maximum(0, pred(test)); raw_start = dict(zip(qb_rows["player_id"], np.maximum(0, pred(as_start)))) if qb_rows.height else {}
    raw_bench = dict(zip(qb_rows["player_id"], np.maximum(0, pred(as_bench)))) if qb_rows.height else {}

    names = dict(d["players"].select("gsis_id", "display_name").unique("gsis_id").iter_rows())
    espn = dict(d["players"].filter(pl.col("espn_id").is_not_null()).select("gsis_id", "espn_id").unique("gsis_id").iter_rows())
    cal = calibration_factor
    def r2(x):
        return round(float(x), 2)
    rows = []
    for i, r in enumerate(test.iter_rows(named=True)):
        move = moves.get(r["player_id"], "no depth data"); dm = DEPTH[move]
        c = cal(r["position"], raw[i])
        row = {"gsis": r["player_id"], "espn": espn.get(r["player_id"]), "name": names.get(r["player_id"]), "pos": r["position"], "team": r["team"],
               "opp": r["opp"], "report": r["report"], "raw": r2(raw[i]), "calibration": c, "depthMove": move, "depthMultiplier": dm,
               "model": r2(raw[i] * c * dm),
               "contrib": {"base": r2(contrib[i, -1]), **{g: r2(sum(contrib[i, FEATURES.index(f)] for f in fs)) for g, fs in GROUPS.items()}}}
        if r["position"] == "QB":
            s, b = raw_start[r["player_id"]], raw_bench[r["player_id"]]
            row["qb"] = {"expectedStarter": r["player_id"] == expected.get(r["team"]),
                         "start": r2(s * cal("QB", s) * dm), "bench": r2(b * cal("QB", b) * dm)}
        rows.append(row)
    return {"week": W, "trainingRows": train.height, "teams": teams, "rows": rows}


OUTPUT = "forecast.json"
MAX_FORECAST_BYTES = 300_000
CREDIT = "Forecast: Fantasy Football Lab model (LightGBM) on nflverse data (CC-BY 4.0)"


def live_loaders(season):
    def player_stats():
        return normalize("player_stats", nfl.load_player_stats(list(range(FIRST, season + 1)), summary_level="week"))

    def schedules():
        return normalize("schedules", nfl.load_schedules(list(range(FIRST, season + 1))))

    def injuries():
        previous = normalize("injuries", nfl.load_injuries(list(range(FIRST, season))))
        try:
            current = nfl.load_injuries([season])
        except Exception:
            return previous
        if current.is_empty():
            return previous
        return pl.concat([previous, normalize("injuries", current)])

    def snap_counts():
        return normalize("snap_counts", nfl.load_snap_counts(list(range(FIRST, season + 1))))

    def rosters_weekly():
        return normalize("rosters_weekly", nfl.load_rosters_weekly(list(range(FIRST, season + 1))))

    def players():
        return normalize("players", nfl.load_players())

    def depth_charts():
        try:
            frame = nfl.load_depth_charts([season])
        except Exception:
            frame = pl.DataFrame()
        if frame.is_empty():
            return pl.DataFrame(schema={"dt": pl.Utf8, "team": pl.Utf8, "gsis_id": pl.Utf8, "pos_abb": pl.Utf8, "pos_rank": pl.Int32})
        return normalize("depth_charts", frame)

    return dict(zip(COLUMNS, (player_stats, schedules, injuries, snap_counts, rosters_weekly, players, depth_charts)))


def snapshot_loaders(folder):
    folder = Path(folder)

    def loader(name):
        def load():
            return normalize(name, pl.read_parquet(folder / f"{name}.parquet"))
        return load

    return {name: loader(name) for name in COLUMNS}


def load_all(loaders):
    data = {}
    for name in COLUMNS:
        try:
            frame = loaders[name]()
        except pl.exceptions.ColumnNotFoundError as error:
            raise fetch.ShapeError(f"{name} is missing a required column.") from error
        except Exception as error:
            raise fetch.SourceError(str(error)) from error
        if name in ("player_stats", "schedules", "snap_counts", "rosters_weekly", "players") and frame.is_empty():
            raise fetch.SourceError(f"{name} is empty.")
        data[name] = frame
    return data


def document(result, season, run_utc):
    return {"version": 1, "season": season, "week": result["week"] if result else None, "runUTC": run_utc,
            "lightgbm": lgb.__version__, "trainingRows": result["trainingRows"] if result else 0,
            "calibration": {k: list(v) for k, v in CALIBRATION.items()}, "depthMultipliers": DEPTH, "credit": CREDIT,
            "teams": result["teams"] if result else [], "rows": result["rows"] if result else []}


def run(season, out, live_url=None, loaders=None, download=fetch.download_json, run_utc=None):
    run_utc = run_utc or fetch.iso(datetime.now(timezone.utc))
    out = Path(out)
    manifest_path = out / "manifest.json"
    if not manifest_path.exists():
        raise fetch.ShapeError("Run fetch.py first: manifest.json is missing.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    options = dict(ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    path = out / OUTPUT
    failure = None
    try:
        data = load_all(loaders or live_loaders(season))
        doc = document(build(data, season), season, run_utc)
        encoded = json.dumps(doc, **options).encode("utf-8")
        size = len(encoded)
        if size > MAX_FORECAST_BYTES:
            raise ValueError(f"forecast.json exceeds {MAX_FORECAST_BYTES} bytes ({size} bytes).")
        path.write_bytes(encoded)
        entry = {"status": "fresh", "rows": len(doc["rows"]), "sourceUTC": run_utc}
    except Exception as error:
        failure = error
        payload, entry = fetch.carry_over(OUTPUT, live_url, download)
        if payload is None:
            path.unlink(missing_ok=True)
            size = 0
        else:
            encoded = json.dumps(payload, **options).encode("utf-8")
            path.write_bytes(encoded)
            size = len(encoded)
    manifest["files"][OUTPUT] = entry
    manifest_path.write_text(json.dumps(manifest, **options), encoding="utf-8")
    print(f"forecast.json: {entry['status']}, {entry['rows']} rows, {size / 1000:.2f} KB")
    if entry["status"] == "fresh":
        print(f"Forecast week {doc['week']}, {doc['trainingRows']} training rows")
    if failure is not None and not isinstance(failure, fetch.SourceError):
        raise failure


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, required=True)
    parser.add_argument("--out", default="public/nflverse")
    parser.add_argument("--live-url")
    parser.add_argument("--snapshot")
    parser.add_argument("--run-utc")
    args = parser.parse_args(argv)
    try:
        run(args.season, args.out, args.live_url,
            loaders=snapshot_loaders(args.snapshot) if args.snapshot else None, run_utc=args.run_utc)
    except (fetch.ShapeError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
