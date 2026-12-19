"""Build the public start-or-sit fundamentals (approved start-sit-fundamentals proposal). Public nflverse data only."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

import numpy as np
import polars as pl
import nflreadpy as nfl

from scripts.nflverse import fetch
from scripts.nflverse import forecast as fc
from scripts.nflverse import signs as sg

FIRST, MAXW, POS = fc.FIRST, fc.MAXW, fc.POS
LAMBDA = 0.05
TOP = {"QB": 18, "RB": 45, "WR": 55, "TE": 18}
GROUPS = ["Role", "Scoring chances", "Efficiency", "Matchup", "Game", "Depends on"]
KEY_TEAMMATES = ["qb_out", "qb_back", "vac_tgt", "ret_tgt", "vac_car", "ret_car", "ol_out"]
STATS = {
    "Role": {"QB": ["att_pg", "r_att_pg", "car_pg", "r_snap", "exp_att"],
             "RB": ["r_snap", "snap_season", "cshare", "r_cshare", "tshare", "r_tshare", "exp_opp"],
             "WR": ["r_snap", "snap_season", "tshare", "r_tshare", "airshare", "tgt_pg", "exp_opp"],
             "TE": ["r_snap", "snap_season", "tshare", "r_tshare", "airshare", "tgt_pg", "exp_opp"]},
    "Scoring chances": {"QB": ["ptd_pg", "qb_rz_pg", "gl_car_pg"], "RB": ["gl_share", "rz_car_pg", "rz_tgt_pg", "tdshare"],
                        "WR": ["rz_tgt_share", "ez_tgt_share", "tdshare"], "TE": ["rz_tgt_share", "ez_tgt_share", "tdshare"]},
    "Efficiency": {"QB": ["qb_epa_att"], "RB": ["ypc", "epa_opp", "nontd_per_opp"], "WR": ["epa_tgt", "nontd_per_opp"], "TE": ["epa_tgt", "nontd_per_opp"]},
    "Matchup": {p: ["def_resid"] for p in POS},
    "Game": {p: ["implied", "total", "spread"] for p in POS},
    "Depends on": {"QB": ["qdnp", "qlim", "qfull", "is_starter", "qb_delta_pts", "t_snap"] + KEY_TEAMMATES,
                   "RB": ["qdnp", "qlim", "qfull", "qb_delta_pts", "t_snap", "t_csh"] + KEY_TEAMMATES,
                   "WR": ["qdnp", "qlim", "qfull", "qb_delta_pts", "t_snap", "t_tsh"] + KEY_TEAMMATES,
                   "TE": ["qdnp", "qlim", "qfull", "qb_delta_pts", "t_snap", "t_tsh"] + KEY_TEAMMATES},
}
# Label and display format of every stat. "pct": a share as a percent; "spct": signed percent; "num0"/"num1"/"num2": decimals;
# "snum1"/"snum2": signed decimals; "flag": yes or no.
LABELS = {
    "att_pg": ("Pass attempts per game", "num1"), "r_att_pg": ("Pass attempts per game, last 3", "num1"), "car_pg": ("Carries per game", "num1"),
    "r_snap": ("Snap share, last 3", "pct"), "snap_season": ("Snap share, season", "pct"), "exp_att": ("Workload, adjusted for the betting line", "num1"),
    "cshare": ("Carry share, season", "pct"), "r_cshare": ("Carry share, last 3", "pct"), "tshare": ("Target share, season", "pct"),
    "r_tshare": ("Target share, last 3", "pct"), "airshare": ("Air-yards share", "pct"), "tgt_pg": ("Targets per game", "num1"),
    "exp_opp": ("Workload, adjusted for the betting line", "num1"),
    "ptd_pg": ("Passing TDs per game", "num2"), "qb_rz_pg": ("Red-zone pass attempts per game", "num1"), "gl_car_pg": ("Goal-line carries per game", "num2"),
    "gl_share": ("Goal-line carry share (inside the 5)", "pct"), "rz_car_pg": ("Red-zone carries per game", "num1"), "rz_tgt_pg": ("Red-zone targets per game", "num1"),
    "tdshare": ("Share of team touchdowns", "pct"), "rz_tgt_share": ("Red-zone target share", "pct"), "ez_tgt_share": ("End-zone target share", "pct"),
    "qb_epa_att": ("Expected points added per pass", "snum2"), "ypc": ("Yards per carry", "num1"), "epa_opp": ("Expected points added per touch chance", "snum2"),
    "nontd_per_opp": ("Non-touchdown points per chance", "num2"), "epa_tgt": ("Expected points added per target", "snum2"),
    "def_resid": ("Opponent's points allowed to the position, adjusted", "snum1"),
    "implied": ("Team's implied points", "num1"), "total": ("Game total", "num1"), "spread": ("Spread (positive = favored)", "snum1"),
    "qdnp": ("Questionable and did not practice", "flag"), "qlim": ("Questionable, limited practice", "flag"),
    "qfull": ("Questionable, full practice", "flag"), "is_starter": ("Expected starter", "flag"), "qb_delta_pts": ("Change in QB quality, points", "snum1"),
    "t_snap": ("Snap share trend (last 3 minus season)", "spct"), "t_csh": ("Carry share trend", "spct"), "t_tsh": ("Target share trend", "spct"),
    "qb_out": ("Starting QB out", "flag"), "qb_back": ("Starting QB back", "flag"), "vac_tgt": ("Target share of pass-catchers out", "pct"),
    "ret_tgt": ("Target share of pass-catchers returning", "pct"), "vac_car": ("Carry share of runners out", "pct"),
    "ret_car": ("Carry share of runners returning", "pct"), "ol_out": ("Regular linemen out", "num0"),
}
NO_RANK = {"Depends on"}
# Key-teammate situations (§6.3): how each changed the position's scoring in 2016-2025, in whole percent (None: not measured or not stated).
SITUATIONS = [
    ("qb_out", "Starting QB out"), ("qb_back", "Starting QB back"), ("tgt_out", "Pass-catcher out"), ("tgt_back", "Pass-catcher returning"),
    ("car_out", "Lead RB out"), ("car_back", "Lead RB returning"), ("ol_out", "2+ linemen out"),
]
EFFECTS = {}  # filled in below from the measured table
CHIP_MIN = 5
# Regular players (at least 50% of snaps, last 3) by final injury status, 2016-2025 (§4).
PLAY_RATES = {"Full": 92, "Limited": 76, "DNP": 52}
DOUBTFUL_RATE = 1
SINCE_MIN_GAMES, SINCE_MIN_POINTS, SINCE_MIN_SHARE = 3, 4.0, 0.35
# A change must also beat chance: the same games shuffled into random order give a change at least as large under 5% of the time.
SINCE_SHUFFLES, SINCE_MAX_P = 1000, 0.05
# A longer slump (information on the player card only): at least 5 games since the drop and 4 before it, 4 points and 40% down from a useful
# average, not recovered in his last 3 games, and a drop this big in under 20% of random game orders.
SLUMP_SINCE, SLUMP_BEFORE, SLUMP_MIN_SHARE, SLUMP_RECOVERED, SLUMP_MAX_P, SLUMP_WORK = 5, 4, 0.4, 0.75, 0.2, 0.2
SLUMP_STATS = {"QB": [("attempts", "passes")], "RB": [("carries", "carries"), ("targets", "targets")], "WR": [("targets", "targets")], "TE": [("targets", "targets")]}
SINCE_STATS = [("passing_yards", "passing yards", 0.04, 0), ("passing_tds", "passing TDs", 4, 1), ("passing_interceptions", "interceptions", -2, 1),
               ("rushing_yards", "rushing yards", 0.1, 0), ("rushing_tds", "rushing TDs", 6, 1), ("receptions", "catches", 1, 1),
               ("receiving_yards", "receiving yards", 0.1, 0), ("receiving_tds", "receiving TDs", 6, 1)]
OL = ["T", "G", "C", "OL", "OT", "OG", "C/G"]
PBP = ["season", "week", "posteam", "player_id", "gl_car", "rz_car", "car", "ryd", "repa", "rz_tgt", "ez_tgt", "tgt", "tepa", "qb_rz_att", "qb_epa", "qb_att",
       "t_gl_car", "t_rz_tgt", "t_ez_tgt"]
COLUMNS = {**fc.COLUMNS,
           "player_stats": fc.COLUMNS["player_stats"] + ["rushing_yards", "receptions", "receiving_yards"],
           "snap_counts": fc.COLUMNS["snap_counts"] + ["team", "position"],
           "players": fc.COLUMNS["players"] + ["pfr_id"],
           "pbp": PBP}
OUTPUT = "fundamentals.json"
# A last-game snap share older than this many weeks is left out.
SNAP_WEEKS = 3
MAX_BYTES = 800_000
CREDIT = "Fundamentals: Fantasy Football Lab model (ridge regression) on nflverse data (CC-BY 4.0)"


def normalize(name, frame):
    frame = frame.select(COLUMNS[name])
    casts = [pl.col(c).cast(pl.Int32) for c in ("season", "week", "pos_rank") if c in frame.columns]
    casts += [pl.col(c).cast(pl.Utf8) for c in ("gsis_id", "espn_id", "player_id", "pfr_id", "pfr_player_id", "home_qb_id", "away_qb_id", "dt", "gameday")
              if c in frame.columns]
    return frame.with_columns(casts)


def reduce_pbp(p):
    """One row per player, team and week: goal-line, red-zone and end-zone chances and expected points, plus team totals."""
    p = p.filter((pl.col("season_type") == "REG") & pl.col("play_type").is_in(["run", "pass"])).select(
        pl.col("season", "week").cast(pl.Int32), "posteam", "yardline_100", "air_yards", "epa", "yards_gained", "rush_attempt", "pass_attempt",
        "rusher_player_id", "receiver_player_id", "passer_player_id")
    ru = p.filter(pl.col("rush_attempt") == 1).group_by("season", "week", "posteam", player_id="rusher_player_id").agg(
        gl_car=(pl.col("yardline_100") <= 5).sum(), rz_car=(pl.col("yardline_100") <= 20).sum(), car=pl.len(),
        ryd=pl.col("yards_gained").sum(), repa=pl.col("epa").sum())
    re = p.filter((pl.col("pass_attempt") == 1) & pl.col("receiver_player_id").is_not_null()).group_by(
        "season", "week", "posteam", player_id="receiver_player_id").agg(
        rz_tgt=(pl.col("yardline_100") <= 20).sum(), ez_tgt=(pl.col("air_yards") >= pl.col("yardline_100")).sum(), tgt=pl.len(), tepa=pl.col("epa").sum())
    qb = p.filter(pl.col("pass_attempt") == 1).group_by("season", "week", "posteam", player_id="passer_player_id").agg(
        qb_rz_att=(pl.col("yardline_100") <= 20).sum(), qb_epa=pl.col("epa").sum(), qb_att=pl.len())
    team = p.group_by("season", "week", "posteam").agg(
        t_gl_car=((pl.col("rush_attempt") == 1) & (pl.col("yardline_100") <= 5)).sum(),
        t_rz_tgt=((pl.col("pass_attempt") == 1) & (pl.col("yardline_100") <= 20) & pl.col("receiver_player_id").is_not_null()).sum(),
        t_ez_tgt=((pl.col("pass_attempt") == 1) & (pl.col("air_yards") >= pl.col("yardline_100"))).sum())
    k = ["season", "week", "posteam", "player_id"]
    w = ru.join(re, on=k, how="full", coalesce=True).join(qb, on=k, how="full", coalesce=True).filter(pl.col("player_id").is_not_null())
    w = w.join(team, on=["season", "week", "posteam"], how="left").fill_null(0)
    return w.select(PBP).with_columns(pl.col(c).cast(pl.Float64) for c in PBP[4:])


def ratio(a, b):
    return pl.when(pl.col(b) > 0).then(pl.col(a) / pl.col(b)).otherwise(None)


def features(d, season):
    """The forecast's player-week rows plus the fundamentals' own stats. None when no week is open."""
    p = fc.prepare(d, season)
    if p is None:
        return None
    W, u, ros = p["W"], p["u"], p["ros"]
    played = (pl.col("season") < season) | (pl.col("week") < W)
    # Season-to-date play-by-play chances, before the game.
    S = PBP[4:]
    pb = d["pbp"].filter((pl.col("season") >= FIRST) & ((pl.col("season") < season) | (pl.col("week") < W))).group_by(
        "player_id", "season", "week").agg([pl.col(c).sum() for c in S]).sort("player_id", "season", "week")
    pb = pb.with_columns([pl.col(c).cum_sum().over("player_id", "season").alias("c_" + c) for c in S]
                         + [(pl.int_range(pl.len()).over("player_id", "season") + 1).alias("c_pg")]).with_columns(k=pl.col("week").cast(pl.Float64))
    u = u.with_columns(k=pl.col("week").cast(pl.Float64) - 0.5).sort("k").join_asof(
        pb.select(["player_id", "season", "k", "c_pg"] + ["c_" + c for c in S]).sort("k"), on="k", by=["player_id", "season"],
        strategy="backward", check_sortedness=False).drop("k")
    # True per-game rates. The forecast's frame holds team volume and snap share as season totals, which its trees
    # absorb through the week number; an additive model and its labels need per-game values.
    ps = d["player_stats"].filter((pl.col("season_type") == "REG") & pl.col("season").is_between(FIRST, season) & (pl.col("week") <= MAXW) & played)
    tg = ps.group_by(["season", "week", "team"]).agg(
        g_tgt=pl.col("targets").fill_null(0).sum(), g_car=pl.col("carries").fill_null(0).sum(), g_att=pl.col("attempts").fill_null(0).sum()).sort(
        ["team", "season", "week"]).with_columns(n=pl.int_range(pl.len()).over(["team", "season"]) + 1).with_columns(
        team_tgt_g=pl.col("g_tgt").cum_sum().over(["team", "season"]) / pl.col("n"), team_car_g=pl.col("g_car").cum_sum().over(["team", "season"]) / pl.col("n"),
        team_att_g=pl.col("g_att").cum_sum().over(["team", "season"]) / pl.col("n")).select("team", "season", "week", "team_tgt_g", "team_car_g", "team_att_g").sort("week")
    u = u.sort("week").join_asof(tg, on="week", by=["team", "season"], strategy="backward", allow_exact_matches=False, check_sortedness=False)
    snaps = d["snap_counts"].filter((pl.col("game_type") == "REG") & pl.col("offense_pct").is_not_null()).select(
        "season", "week", pfr_id="pfr_player_id", snap="offense_pct").sort(["pfr_id", "season", "week"]).with_columns(
        snap_season=pl.col("snap").cum_sum().over(["pfr_id", "season"]) / (pl.int_range(pl.len()).over(["pfr_id", "season"]) + 1)).select(
        "pfr_id", "season", "week", "snap_season").sort("week")
    u = u.sort("week").join_asof(snaps, on="week", by=["pfr_id", "season"], strategy="backward", allow_exact_matches=False, check_sortedness=False)
    u = u.with_columns(
        gl_share=ratio("c_gl_car", "c_t_gl_car"), rz_tgt_share=ratio("c_rz_tgt", "c_t_rz_tgt"), ez_tgt_share=ratio("c_ez_tgt", "c_t_ez_tgt"),
        rz_car_pg=ratio("c_rz_car", "c_pg"), rz_tgt_pg=ratio("c_rz_tgt", "c_pg"), qb_rz_pg=ratio("c_qb_rz_att", "c_pg"), gl_car_pg=ratio("c_gl_car", "c_pg"),
        ypc=pl.when(pl.col("c_car") >= 10).then(pl.col("c_ryd") / pl.col("c_car")),
        epa_opp=pl.when(pl.col("c_car") + pl.col("c_tgt") >= 10).then((pl.col("c_repa") + pl.col("c_tepa")) / (pl.col("c_car") + pl.col("c_tgt"))),
        epa_tgt=pl.when(pl.col("c_tgt") >= 8).then(pl.col("c_tepa") / pl.col("c_tgt")),
        qb_epa_att=pl.when(pl.col("c_qb_att") >= 20).then(pl.col("c_qb_epa") / pl.col("c_qb_att")),
        t_snap=pl.col("r_snap") - pl.col("snap_season"), t_tsh=pl.col("r_tshare") - pl.col("tshare"), t_csh=pl.col("r_cshare") - pl.col("cshare"),
        exp_opp=(pl.col("tshare").fill_null(0) * pl.col("team_tgt_g") + pl.col("cshare").fill_null(0) * pl.col("team_car_g")) * (1 + pl.col("line_pct")),
        exp_att=pl.col("att_pg") * (1 + pl.col("line_pct")), qb_delta_pts=pl.col("qb_delta") * pl.col("team_att_g"))
    # Teammates out (played the team's previous game) and returning (out or on reserve for the team's previous game,
    # available now, 2+ games this season). The player himself never counts as his own teammate.
    team_keys = ["season", "week", "team"]
    prev = u.select("season", "player_id", prev_game_week="week", prev_unavailable="unavailable")
    u = u.join(prev, on=["season", "player_id", "prev_game_week"], how="left").with_columns(pl.col("prev_unavailable").fill_null(False))
    out_rows = u.filter(pl.col("unavailable") & pl.col("played_prev").fill_null(False)).select(
        team_keys + ["player_id", pl.col("r_tshare").fill_null(0).alias("o_tgt"), pl.col("r_cshare").fill_null(0).alias("o_car")])
    back_rows = u.filter(~pl.col("unavailable") & pl.col("prev_unavailable") & (pl.col("gp") >= 2)).select(
        team_keys + ["player_id", pl.col("tshare").fill_null(0).alias("b_tgt"), pl.col("cshare").fill_null(0).alias("b_car")])
    vac = out_rows.group_by(team_keys).agg(vac_tgt=pl.col("o_tgt").sum(), vac_car=pl.col("o_car").sum())
    ret = back_rows.group_by(team_keys).agg(ret_tgt_all=pl.col("b_tgt").sum(), ret_car_all=pl.col("b_car").sum())
    own = back_rows.select(team_keys + ["player_id", "b_tgt", "b_car"])
    u = u.join(vac, on=team_keys, how="left").join(ret, on=team_keys, how="left").join(own, on=team_keys + ["player_id"], how="left").with_columns(
        vac_tgt=pl.col("vac_tgt").fill_null(0.0), vac_car=pl.col("vac_car").fill_null(0.0),
        ret_tgt=pl.col("ret_tgt_all").fill_null(0.0) - pl.col("b_tgt").fill_null(0.0),
        ret_car=pl.col("ret_car_all").fill_null(0.0) - pl.col("b_car").fill_null(0.0)).drop("ret_tgt_all", "ret_car_all", "b_tgt", "b_car")
    # Regular offensive linemen out: at least 60% of snaps over the previous 4 games (2 or more).
    sn = d["snap_counts"].filter(pl.col("game_type") == "REG").select(
        "season", "week", pfr_id="pfr_player_id", spos="position", opct="offense_pct").sort(["pfr_id", "season", "week"]).with_columns(
        o_avg=pl.col("opct").rolling_mean(4, min_samples=2).over(["pfr_id", "season"])).select("pfr_id", "season", "week", "spos", "o_avg").sort("week")
    pfrmap = d["players"].select("gsis_id", pfr_map="pfr_id").drop_nulls().unique("gsis_id")
    allros = d["rosters_weekly"].filter((pl.col("game_type") == "REG") & (pl.col("week") <= MAXW) & pl.col("season").is_between(FIRST, season))
    hist_ros = allros.filter(played)
    cur = allros.filter((pl.col("season") == season) & (pl.col("week") <= W))
    cur = cur.filter(pl.col("week") == pl.col("week").max().over("team")).with_columns(week=pl.lit(W, pl.Int32))
    inj = d["injuries"].filter(pl.col("game_type") == "REG").select("season", "week", "gsis_id", "report_status").unique(["season", "week", "gsis_id"], keep="last")
    lin = pl.concat([hist_ros, cur]).join(pfrmap, on="gsis_id", how="left").with_columns(pfr_id=pl.coalesce("pfr_id", "pfr_map")).filter(
        pl.col("pfr_id").is_not_null()).select("season", "week", "team", "status", "pfr_id", "gsis_id").unique(["season", "week", "pfr_id"], keep="last")
    lin = lin.join(inj, on=["season", "week", "gsis_id"], how="left").with_columns(
        unavail=((pl.col("status") == "RES") | pl.col("report_status").is_in(["Out", "Doubtful"]).fill_null(False)).fill_null(False)).sort("week")
    lin = lin.join_asof(sn, on="week", by=["pfr_id", "season"], strategy="backward", allow_exact_matches=False, check_sortedness=False)
    ol_rows = lin.filter(pl.col("unavail") & pl.col("spos").is_in(OL) & (pl.col("o_avg") >= 0.6))
    ol = ol_rows.group_by(team_keys).agg(ol_out=pl.len().cast(pl.Float64))
    u = u.join(ol, on=team_keys, how="left").with_columns(pl.col("ol_out").fill_null(0.0))
    # Opponent's points allowed to the position above each player's own average, shrunk with 3 games.
    res = u.filter(played & ~pl.col("unavailable") & (pl.col("gp") >= 2)).with_columns(resid=pl.col("actual") - pl.col("ppg")).group_by(
        ["season", "week", "opp", "position"]).agg(pl.col("resid").sum()).sort(["opp", "position", "season", "week"]).with_columns(
        c_res=pl.col("resid").cum_sum().over(["opp", "position", "season"]), c_n=pl.lit(1).cum_sum().over(["opp", "position", "season"])).with_columns(
        def_resid=pl.col("c_res") / (pl.col("c_n") + 3)).select("season", "week", "opp", "position", "def_resid").sort("week")
    u = u.sort("week").join_asof(res, on="week", by=["season", "opp", "position"], strategy="backward", allow_exact_matches=False,
                                 check_sortedness=False).with_columns(pl.col("def_resid").fill_null(0.0))
    # Ties in points per game are broken by player id, so the training rows never depend on row order.
    questionable = (pl.col("report") == "Questionable").fill_null(False)
    u = u.with_columns(qlim=questionable & pl.col("practice").str.starts_with("Limited").fill_null(False),
                       qfull=questionable & pl.col("practice").str.starts_with("Full").fill_null(False))
    u = u.sort(["season", "week", "player_id"]).with_columns(pl.col("qdnp", "qlim", "qfull", "qb_out", "qb_back", "is_starter").cast(pl.Float64),
                       rank=pl.col("ppg").rank("ordinal", descending=True).over(["season", "week", "position"]))
    u = u.with_columns(evalset=(pl.col("week") >= 4) & (pl.col("gp") >= 2) & ~pl.col("unavailable")
                       & (pl.col("rank") <= pl.col("position").replace_strict(TOP, default=0)))
    return {"W": W, "u": u, "p": p, "out_rows": out_rows, "back_rows": back_rows, "ol_rows": ol_rows}


def columns(pos):
    return [s for g in GROUPS for s in STATS[g][pos]]


def fit(train, lam=LAMBDA):
    """Additive ridge per position on clipped, standardised stats; missing values count as the average."""
    models = {}
    for pos in POS:
        f = train.filter(pl.col("position") == pos)
        cols = columns(pos)
        X = f.select(cols).cast(pl.Float64).to_numpy()
        lo, hi = np.nanpercentile(X, 1, axis=0), np.nanpercentile(X, 99, axis=0)
        mu = np.nanmean(np.clip(X, lo, hi), axis=0)
        Z = np.where(np.isnan(X), mu, np.clip(X, lo, hi))
        sd = Z.std(axis=0) + 1e-9
        Z = (Z - mu) / sd
        y = f["actual"].to_numpy().astype(float)
        b = np.linalg.solve(Z.T @ Z + lam * len(y) * np.eye(len(cols)), Z.T @ (y - y.mean()))
        models[pos] = {"cols": cols, "lo": lo, "hi": hi, "mu": mu, "sd": sd, "b": b, "base": float(y.mean())}
    return models


def terms(frame, m):
    """Each stat's points against the position average, one row per player."""
    X = frame.select(m["cols"]).cast(pl.Float64).to_numpy()
    return (np.where(np.isnan(X), m["mu"], np.clip(X, m["lo"], m["hi"])) - m["mu"]) / m["sd"] * m["b"]


def predict(frame, models):
    out = np.full(frame.height, np.nan)
    pos = frame["position"].to_numpy()
    for p, m in models.items():
        k = pos == p
        if k.any():
            out[k] = np.maximum(0, m["base"] + terms(frame.filter(pl.col("position") == p), m).sum(axis=1))
    return out


def plays(report, practice, status, r_snap):
    """The 'Plays' line (§6.4) and its rate (None when no rate applies)."""
    if status == "RES":
        return "On reserve", None
    if report == "Out":
        return "Out", 0
    if report == "Doubtful":
        return f"Doubtful · regulars in this spot almost never played ({DOUBTFUL_RATE}%)", DOUBTFUL_RATE
    if report is None and status != "RES" and practice is not None and practice.startswith(("Limited", "Did Not")):
        # Mid-week: practice is reported but the game status comes with the final report (usually Friday).
        return f"No game status yet · {'limited practice' if practice.startswith('Limited') else 'did not practice'} (latest report)", None
    if report != "Questionable":
        return "Active", None
    kind = None if practice is None else "Full" if practice.startswith("Full") else "Limited" if practice.startswith("Limited") else \
        "DNP" if practice.startswith("Did Not") else None
    words = {"Full": "full practice", "Limited": "limited practice", "DNP": "no practice"}
    if kind is None:
        return "Questionable", None
    if r_snap is None or r_snap < 0.5:
        return f"Questionable, {words[kind]}", None
    return f"Questionable, {words[kind]} · regulars in this spot played {PLAY_RATES[kind]}% of the time", PLAY_RATES[kind]


def since_chance(points, change):
    """Share of random game orders whose largest before/after change is at least as large (fixed seed, so repeatable)."""
    x = np.tile(np.asarray(points, dtype=float), (SINCE_SHUFFLES, 1))
    x = np.random.default_rng(0).permuted(x, axis=1)
    n = x.shape[1]
    cs = np.cumsum(x, axis=1)
    i = np.arange(SINCE_MIN_GAMES, n - SINCE_MIN_GAMES + 1)
    shuffled = np.abs((cs[:, -1:] - cs[:, i - 1]) / (n - i) - cs[:, i - 1] / i).max(axis=1)
    return float((shuffled >= change - 1e-9).mean())


def since_week(games):
    """games: [(week, points, {stat: value})] in week order. The 'Since Week N' line (§6.5) or None."""
    n = len(games)
    best = None
    for i in range(SINCE_MIN_GAMES, n - SINCE_MIN_GAMES + 1):
        before = sum(g[1] for g in games[:i]) / i
        after = sum(g[1] for g in games[i:]) / (n - i)
        change = after - before
        if best is None or abs(change) > abs(best[1]):
            best = (i, change, before, after)
    if best is None:
        return None
    i, change, before, after = best
    if abs(change) < SINCE_MIN_POINTS or abs(change) < SINCE_MIN_SHARE * before:
        return None
    if since_chance([g[1] for g in games], abs(change)) >= SINCE_MAX_P:
        return None
    rows = []
    for key, label, weight, digits in SINCE_STATS:
        b = sum(g[2].get(key) or 0 for g in games[:i]) / i
        a = sum(g[2].get(key) or 0 for g in games[i:]) / (n - i)
        rows.append((abs((a - b) * weight), label, a, b, digits))
    rows = [r for r in sorted(rows, key=lambda r: -r[0]) if r[0] >= 0.5][:3]
    week = games[i][0]
    text = f"Since Week {week}: {after:.1f} points a game (before {before:.1f})."
    if rows:
        text += " Per game: " + ", ".join(f"{r[2]:.{r[4]}f} {r[1]}" for r in rows) + " (before " + ", ".join(f"{r[3]:.{r[4]}f}" for r in rows) + ")."
    return {"week": int(week), "change": round(change, 1), "text": text}


def long_slump(games, pos):
    """games as in since_week(). The 'Scoring is down since Week N' form line or None."""
    n = len(games)
    splits = [(sum(g[1] for g in games[i:]) / (n - i), sum(g[1] for g in games[:i]) / i, i) for i in range(SLUMP_BEFORE, n - SLUMP_SINCE + 1)]
    if not splits:
        return None
    after, before, i = min(splits, key=lambda x: x[0] - x[1])
    drop = before - after
    if before < sg.FORM_POINTS[pos] or drop < SINCE_MIN_POINTS or drop < SLUMP_MIN_SHARE * before:
        return None
    if sum(g[1] for g in games[-3:]) / 3 > SLUMP_RECOVERED * before or since_chance([g[1] for g in games], drop) >= SLUMP_MAX_P:
        return None
    work = []
    for key, label in SLUMP_STATS[pos]:
        b, a = sum(g[2].get(key) or 0 for g in games[:i]) / i, sum(g[2].get(key) or 0 for g in games[i:]) / (n - i)
        if b > 0 and a <= (1 - SLUMP_WORK) * b:
            work.append(f"{a:.1f} {label} a game since, {b:.1f} before")
    return {"key": "long_slump", "tone": "bad", "title": f"Scoring is down since Week {games[i][0]}",
            "detail": f"{after:.1f} points a game in {n - i} games, {before:.1f} before. {'; '.join(work) or 'His workload has held'}"}


def averages(games, week):
    """Points a game before a week and from it on."""
    parts = [[p for w, p, _ in games if (w >= week) is later] for later in (False, True)]
    return [sum(x) / len(x) for x in parts]


def sig(x, digits=3):
    if x is None or (isinstance(x, float) and np.isnan(x)):
        return None
    return float(f"{x:.{digits}g}")


def breakout_facts(r, snaps, weeks, week):
    """What the Breakout games chart needs from one row, for the player and for his teammates. snaps: {week: share of the offense's snaps}.

    share: his part of the team's targets (the larger of targets and carries), season to date. lastWeek: the last week he played.
    snaps: his last game's snap share, kept only if that game was in the last 3 weeks.
    """
    last = max(weeks, default=None)
    recent = max((w for w in snaps if w >= week - SNAP_WEEKS), default=None)
    return {"games": int(r["gp"]), "share": sig(max(r["tshare"] or 0.0, r["cshare"] or 0.0)), "lastWeek": last,
            "snaps": None if recent is None else sig(snaps[recent]), "seasonSnaps": sig(r["snap_season"]),
            "targets": sig(r["r_tgt_pg"]), "targetShare": sig(r["r_tshare"])}


def depth_facts(forecast, season, week, names):
    """{gsis: depth-chart facts for signs.benching} from this week's forecast.json; empty when that file is missing or for another week."""
    if not forecast or forecast.get("season") != season or forecast.get("week") != week:
        return {}
    starters = {t["team"]: t["expectedQB"] for t in forecast["teams"]}
    facts = {}
    for r in forecast["rows"]:
        facts[r["gsis"]] = {"points": r["raw"] * r["calibration"], "move": r["depthMove"]}
        if r["pos"] == "QB" and starters.get(r["team"]):
            facts[r["gsis"]].update(starter=r["qb"]["expectedStarter"], expected=names.get(starters[r["team"]]))
    return facts


def build(d, season, forecast=None):
    f = features(d, season)
    if f is None:
        return None
    W, u = f["W"], f["u"]
    played = (pl.col("season") < season) | (pl.col("week") < W)
    # Every player with 2+ games from Week 4 on, not only the fantasy-relevant ones, so free agents' totals are not too high.
    train = u.filter(played & (pl.col("week") >= 4) & (pl.col("gp") >= 2) & ~pl.col("unavailable")).sort(["season", "week", "player_id"])
    test = u.filter((pl.col("season") == season) & (pl.col("week") == W) & (pl.col("gp") >= 1)).sort("player_id")
    models = fit(train)
    names = dict(d["players"].select("gsis_id", "display_name").unique("gsis_id").iter_rows())
    espn = dict(d["players"].filter(pl.col("espn_id").is_not_null()).select("gsis_id", "espn_id").unique("gsis_id").iter_rows())
    # Ranks among this week's players at the position, highest value first.
    ranks = {}
    for pos in POS:
        t = test.filter(pl.col("position") == pos)
        for g in GROUPS:
            if g in NO_RANK:
                continue
            for s in STATS[g][pos]:
                r = t.select("player_id", pl.col(s).cast(pl.Float64).fill_nan(None).rank("min", descending=True).alias("r"))
                ranks.update({(pid, s): int(v) for pid, v in r.iter_rows() if v is not None})
    # Key-teammate situations this week, per team.
    now = (pl.col("season") == season) & (pl.col("week") == W)
    out_rows, back_rows = f["out_rows"].filter(now), f["back_rows"].filter(now)
    def who(rows, share):
        return [(names.get(pid) or pid, round(float(v), 2), pid) for pid, v in rows.sort([share, "player_id"], descending=[True, False]).select("player_id", share).iter_rows() if v >= 0.05]
    ol_names = {t: sorted(names.get(g) or g for g in rows["gsis_id"].to_list()) for (t,), rows in f["ol_rows"].filter(now).group_by(["team"])}
    qbs = f["p"]["u"].filter(now & (pl.col("position") == "QB")).sort(["c_attempts", "player_id"], descending=[True, False], nulls_last=True).group_by(
        "team", maintain_order=True).first().select("team", "player_id")
    top_qb = dict(qbs.iter_rows())
    doubt = {r["player_id"]: sg.unconfirmed(r["report"], r["practice"]) for r in test.iter_rows(named=True)}
    weekly = d["player_stats"].filter((pl.col("season") == season) & (pl.col("season_type") == "REG") & (pl.col("week") < W)).sort("week")
    games = {}
    for r in weekly.iter_rows(named=True):
        games.setdefault(r["player_id"], []).append((r["week"], r["fantasy_points_ppr"] or 0.0, r))
    # A player with a snap or a stat line played. Team games and QB starts come from the schedule.
    pfr = dict(d["players"].filter(pl.col("pfr_id").is_not_null()).select("pfr_id", "gsis_id").unique("pfr_id").iter_rows())
    weeks_played = {pid: {w for w, _, _ in g} for pid, g in games.items()}
    snaps_by_week = {}
    for pid, w, share in d["snap_counts"].filter((pl.col("season") == season) & (pl.col("game_type") == "REG") & (pl.col("week") < W) & (pl.col("offense_pct") > 0)).select(
            "pfr_player_id", "week", "offense_pct").iter_rows():
        if pid in pfr:
            weeks_played.setdefault(pfr[pid], set()).add(w)
            snaps_by_week.setdefault(pfr[pid], {})[w] = share
    team_starters = {}
    for r in d["schedules"].filter((pl.col("season") == season) & (pl.col("game_type") == "REG") & (pl.col("week") < W) & pl.col("home_score").is_not_null()).iter_rows(named=True):
        for side in ("home", "away"):
            team_starters.setdefault(r[f"{side}_team"], {})[r["week"]] = r[f"{side}_qb_id"]
    depth = depth_facts(forecast, season, W, names)
    team_passing = {}
    for r in weekly.group_by("team", "week").agg(pl.col("attempts").fill_null(0).sum(), pl.col("passing_yards").fill_null(0).sum()).iter_rows(named=True):
        team_passing.setdefault(r["team"], {})[r["week"]] = (r["attempts"], r["passing_yards"])
    position = dict(test.select("player_id", "position").iter_rows())
    returning = {pid: (names.get(pid) or pid, team, position[pid]) for pid, team in back_rows.select("player_id", "team").iter_rows() if pid in position}
    fills = sg.fill_ins([{**r, "points": r["fantasy_points_ppr"]} for r in weekly.filter(pl.col("position").is_in(POS)).iter_rows(named=True)], returning)
    rows = []
    for pos in POS:
        t = test.filter(pl.col("position") == pos)
        if t.height == 0:
            continue
        m = models[pos]
        T = terms(t, m)
        for i, r in enumerate(t.iter_rows(named=True)):
            pid, team = r["player_id"], r["team"]
            unavailable = bool(r["unavailable"])
            groups, j = {}, 0
            stats = []
            for g in GROUPS:
                k = len(STATS[g][pos])
                groups[g] = round(float(T[i, j:j + k].sum()), 2)
                for s in STATS[g][pos]:
                    v = r[s]
                    stats.append([sig(None if v is None else float(v)), ranks.get((pid, s)), round(float(T[i, j]), 2)])
                    j += 1
            total = None if unavailable else round(max(0.0, m["base"] + float(T[i].sum())), 2)
            text, rate = plays(r["report"], r["practice"], r["status"], r["r_snap"])
            team_out = out_rows.filter(pl.col("team") == team)
            team_back = back_rows.filter((pl.col("team") == team) & (pl.col("player_id") != pid))
            found = {
                "qb_out": r["qb_out"] == 1 and top_qb.get(team) != pid, "qb_back": r["qb_back"] == 1 and top_qb.get(team) != pid,
                "tgt_out": r["vac_tgt"] >= 0.15, "tgt_back": r["ret_tgt"] >= 0.15, "car_out": r["vac_car"] >= 0.4, "car_back": r["ret_car"] >= 0.4,
                "ol_out": r["ol_out"] >= 2,
            }
            detail = {
                "qb_out": [names.get(top_qb.get(team)) or ""], "qb_back": [names.get(top_qb.get(team)) or ""],
                "tgt_out": [f"{n} ({v:.0%} of targets)" for n, v, _ in who(team_out, "o_tgt")],
                "tgt_back": [f"{n} ({v:.0%} of targets)" for n, v, _ in who(team_back, "b_tgt")],
                "car_out": [f"{n} ({v:.0%} of carries)" for n, v, _ in who(team_out, "o_car")],
                "car_back": [f"{n} ({v:.0%} of carries)" for n, v, _ in who(team_back, "b_car")],
                "ol_out": ol_names.get(team, []),
            }
            situations = []
            for key, label in SITUATIONS:
                if not found[key]:
                    continue
                effect = EFFECTS[key][pos]
                # A teammate listed as returning is only likely until his report is clean.
                back = [top_qb.get(team)] if key == "qb_back" else [p for _, _, p in who(team_back, "b_tgt" if key == "tgt_back" else "b_car")] if key in ("tgt_back", "car_back") else []
                if any(doubt.get(p) for p in back):
                    label = label.removesuffix(" returning").removesuffix(" back") + " may return"
                situations.append({"key": key, "label": label, "effect": effect, "who": detail[key], "chip": is_chip(key, pos)})
            g = games.get(pid, [])
            since = since_week([(w, p, s) for w, p, s in g]) if len(g) >= 2 * SINCE_MIN_GAMES else None
            points = {s: stats[k][2] for k, s in enumerate(m["cols"])}
            teammates = []
            for key, stat, share, word in (("tgt_back", "ret_tgt", "b_tgt", "targets"), ("car_back", "ret_car", "b_car", "carries")):
                who_back = who(team_back, share) if found[key] else []
                if who_back:
                    unsure = next((doubt[p] for _, _, p in who_back if doubt.get(p)), None)
                    teammates.append((stat, word, [n for n, _, _ in who_back], sum(v for _, v, _ in who_back), unsure, points[stat]))
            fill = fills.get(pid)
            breakout = dict(zip(("before", "after"), averages(g, since["week"])), week=since["week"]) if since else None
            team_games = team_starters.get(team, {})
            back, missed = sg.absence(team_games, weeks_played.get(pid, set()))
            last_starts = [team_games[w] for w in sorted(team_games)[-sg.BENCH_STARTS:]]
            facts = depth.get(pid)
            signs = [] if unavailable else sg.player_signs(
                r, fill, fill and doubt.get(fill["star"]), breakout, breakout and sg.what_changed(team_passing.get(team, {}), breakout["week"]),
                detail["qb_out"][0] if found["qb_out"] else None, teammates,
                (detail["qb_back"][0] or "The starting QB", doubt.get(top_qb.get(team))) if found["qb_back"] else None,
                back, missed, facts, pos == "QB" and last_starts == [pid] * sg.BENCH_STARTS)
            promoted = bool(facts) and facts["move"] == "promoted to starter" and facts["points"] >= sg.DEPTH_POINTS
            form = [] if unavailable else sg.recent_form(r, [s for _, _, s in g], back, missed, promoted, {x["key"] for x in signs})
            # His last 3 games already tell the story when they moved; otherwise look further back.
            slump = None if unavailable or any(x["key"] in ("scoring_down", "scoring_up") for x in form) else long_slump(g, pos)
            form = [slump, *form] if slump else form
            row = {"gsis": pid, "espn": espn.get(pid), "name": names.get(pid), "pos": pos, "team": team, "opp": r["opp"],
                   "total": total, "groups": groups, "stats": stats, "plays": {"text": text, "rate": rate},
                   "situations": situations, "since": since, "signs": signs, "form": form, "volume": sg.volume(r),
                   "stash": None if unavailable else sg.stash(r),
                   "breakout": breakout_facts(r, snaps_by_week.get(pid, {}), weeks_played.get(pid, set()), W)}
            rows.append(row)
    rows.sort(key=lambda x: x["gsis"])
    stats_doc = {pos: [{"key": s, "group": g, "label": LABELS[s][0], "format": LABELS[s][1], "ranked": g not in NO_RANK,
                        "helps": bool(models[pos]["b"][models[pos]["cols"].index(s)] > 0)}
                       for g in GROUPS for s in STATS[g][pos]] for pos in POS}
    base = {pos: round(models[pos]["base"], 2) for pos in POS}
    return {"week": W, "trainingRows": train.height, "base": base, "stats": stats_doc, "rows": rows}


def is_chip(key, pos):
    """A lineup-row chip: the effect is at least 5% and at least twice its standard error."""
    effect, spread = EFFECTS[key][pos], EFFECT_SE[key][pos]
    return effect is not None and abs(effect) >= CHIP_MIN and abs(effect) >= 2 * spread


def measured_effects(table):
    return {key: dict(zip(POS, values)) for key, values in table.items()}


# QB, RB, WR, TE: change in the position's scoring when the situation applies, 2016-2025, whole percent (None: fewer than 40 cases).
EFFECT_TABLE = {
    "qb_out": (None, -4, -7, 0), "qb_back": (-44, 7, -4, 6), "tgt_out": (-1, 3, 10, 10), "tgt_back": (-4, -3, 3, -9),
    "car_out": (4, 24, -1, 14), "car_back": (-12, -13, -5, -16), "ol_out": (-7, -3, -1, 7),
}
# Standard error of each effect (bootstrap over player-weeks), whole percent. A chip needs an effect of at least 5% and at
# least twice its standard error, so effects that could be chance stay in Depends on without a chip.
EFFECT_SE_TABLE = {
    "qb_out": (None, 3, 3, 7), "qb_back": (6, 4, 3, 7), "tgt_out": (3, 3, 4, 7), "tgt_back": (3, 3, 3, 6),
    "car_out": (6, 10, 4, 8), "car_back": (5, 8, 5, 7), "ol_out": (3, 2, 2, 4),
}
EFFECTS.update(measured_effects(EFFECT_TABLE))
EFFECT_SE = measured_effects(EFFECT_SE_TABLE)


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

    def pbp():
        # One season at a time keeps memory low; only the reduced rows are kept.
        parts = []
        for s in range(FIRST, season + 1):
            try:
                frame = nfl.load_pbp([s])
            except Exception:
                if s == season:
                    continue
                raise
            if not frame.is_empty():
                parts.append(reduce_pbp(frame))
        return pl.concat(parts, how="diagonal_relaxed")

    return dict(zip(COLUMNS, (player_stats, schedules, injuries, snap_counts, rosters_weekly, players, depth_charts, pbp)))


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
        if name in ("player_stats", "schedules", "snap_counts", "rosters_weekly", "players", "pbp") and frame.is_empty():
            raise fetch.SourceError(f"{name} is empty.")
        data[name] = frame
    return data


def document(result, season, run_utc):
    return {"version": 1, "season": season, "week": result["week"] if result else None, "runUTC": run_utc, "credit": CREDIT,
            "trainingRows": result["trainingRows"] if result else 0, "base": result["base"] if result else {},
            "stats": result["stats"] if result else {}, "playRates": PLAY_RATES, "rows": result["rows"] if result else []}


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
        # Built just before this file by forecast.py. Without it only the depth-chart lines are missing.
        forecast_path = out / fc.OUTPUT
        forecast = json.loads(forecast_path.read_text(encoding="utf-8")) if forecast_path.exists() else None
        doc = document(build(data, season, forecast), season, run_utc)
        encoded = json.dumps(doc, **options).encode("utf-8")
        size = len(encoded)
        if size > MAX_BYTES:
            raise ValueError(f"{OUTPUT} exceeds {MAX_BYTES} bytes ({size} bytes).")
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
    print(f"{OUTPUT}: {entry['status']}, {entry['rows']} rows, {size / 1000:.2f} KB")
    if entry["status"] == "fresh":
        print(f"Fundamentals week {doc['week']}, {doc['trainingRows']} training rows")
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
