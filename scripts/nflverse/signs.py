"""Warning and breakout signs for the start check (approved start-check proposal, section 4) and recent form (approved recent-form proposal).
Every rate is measured on 2016-2026; the depth-chart rates on 2025-2026, the only seasons with dated depth charts."""

MIN_GAMES, MIN_POINTS, MIN_SNAPS = 3, 8.0, 0.25  # the players the signs were tested on
FILL_MISSED, FILL_POINTS = 2, 8.0
# kind: positions, the absent starter's usual share (last 6 games played), the fill-in's gain in share while he was out.
FILL_KINDS = {"targets": (("WR", "TE"), 0.15, 0.05), "carries": (("RB",), 0.35, 0.15)}
LONG_ABSENCE, TD_SHARE, CARRIES_UP = 4, 0.5, 0.10
TEAMMATE_POINTS = -0.3
STASH_PPG, STASH_SNAPS = (4.0, 10.0), 0.2
DEPTH_POINTS = 5.0  # the forecast, before its depth-chart adjustment, a depth-chart line needs
BENCH_STARTS, BENCH_POINTS = 3, 10.0
# Recent form: the last 3 games played against the season.
FORM_GAMES, FORM_POINTS = 5, {"QB": 10.0, "RB": 8.0, "WR": 8.0, "TE": 8.0}
FORM_GAP, FORM_SHARE = 3.0, 0.25
QB_PASSES, QB_YARDS_PASS, QB_RUSH, QB_RUNNER = 5, 1.0, 10, 25
CARRY_SHARE, RB_TARGETS, TARGET_SHARE, SNAPS = 0.08, 1.5, 0.04, 0.10
# How far this week's volume sits from the season average toward the last 3 games.
VOLUME_LATELY = {"passes": 0.25, "carries": 0.4, "targets": 0.2}
VOLUME_STATS = {"passes": ("att_pg", "r_att_pg"), "carries": ("car_pg", "r_car_pg"), "targets": ("tgt_pg", "r_tgt_pg")}
VOLUME_KINDS = {"QB": ("passes",), "RB": ("carries", "targets"), "WR": ("targets",), "TE": ("targets",)}


def sign(key, level, title, detail, stat=None, points=None):
    """level: strong (Risky), light (Check first) or good."""
    out = {"key": key, "level": level, "title": title, "detail": detail}
    if stat:
        out.update(stat=stat, points=points)
    return out


def unconfirmed(report, practice):
    """The latest report's words when a player's return is not certain yet; None when nothing is in doubt."""
    practice = practice or ""
    words = "did not practice" if practice.startswith("Did Not") else "limited practice" if practice.startswith("Limited") else None
    if report == "Questionable":
        return f"Questionable, {words}" if words else "Questionable"
    return f"{words}, no game status yet" if report is None and words else None


def fill_ins(weekly, returning):
    """Who filled in for a returning teammate, by player id. weekly: this season's earlier stat rows (team, week, player_id,
    position, targets, carries, points). returning: {player_id: (name, team, position)} of players back this week."""
    teams = {}
    for r in weekly:
        team = teams.setdefault(r["team"], {"weeks": {}, "players": {}})
        total = team["weeks"].setdefault(r["week"], {"targets": 0, "carries": 0})
        for kind in FILL_KINDS:
            total[kind] += r[kind] or 0
        team["players"].setdefault(r["player_id"], {})[r["week"]] = r
    found = {}
    for star, (name, team_name, pos) in sorted(returning.items()):
        team = teams.get(team_name)
        games = team and team["players"].get(star)
        if not games or len(games) < 2:
            continue
        weeks = sorted(team["weeks"])
        played = [w for w in weeks if w in games]
        missed = [w for w in weeks if w > played[-1]]
        for kind, (positions, usual, gain) in FILL_KINDS.items():
            share = lambda r, w: (r[kind] or 0) / max(1, team["weeks"][w][kind])
            if pos not in positions or sum(share(games[w], w) for w in played[-6:]) / len(played[-6:]) < usual:
                continue
            for pid, own in team["players"].items():
                without, with_him = [w for w in missed if w in own], [w for w in played if w in own]
                if pid == star or len(without) < FILL_MISSED or not with_him or own[without[-1]]["position"] not in positions:
                    continue
                mean = lambda ws, f: sum(f(w) for w in ws) / len(ws)
                points = lambda w: own[w]["points"] or 0.0
                boost = mean(without, lambda w: share(own[w], w)) - mean(with_him, lambda w: share(own[w], w))
                case = {"star": star, "name": name, "games": len(without), "without": mean(without, points), "with": mean(with_him, points), "boost": boost}
                if boost >= gain and case["without"] >= FILL_POINTS and (pid not in found or boost > found[pid]["boost"]):
                    found[pid] = case
    return found


def what_changed(team_games, week):
    """One plain sentence on the team's passing before and since a breakout week; None when it did not grow.
    team_games: {week: (passes, passing yards)}."""
    before, since = ([g for w, g in team_games.items() if (w >= week) is after] for after in (False, True))
    if not before or not since:
        return None
    passes = [sum(g[0] for g in x) / len(x) for x in (before, since)]
    yards = [sum(g[1] for g in x) / max(1, sum(g[0] for g in x)) for x in (before, since)]
    parts = []
    if passes[1] - passes[0] >= 3:
        parts.append(f"{passes[1]:.0f} passes a game (was {passes[0]:.0f})")
    if yards[1] - yards[0] >= 1:
        parts.append(f"{yards[1]:.1f} yards a pass (was {yards[0]:.1f})")
    return f"His team since then: {', '.join(parts)}." if parts else None


def together(names):
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def absence(team_weeks, played):
    """team_weeks: the team's games before this week. played: the weeks he played. (games since his latest absence, the weeks he missed
    in it); 0 games since means this would be his first game back. Nothing is missed before his first game of the season."""
    weeks = sorted(team_weeks, reverse=True)
    since = next((i for i, w in enumerate(weeks) if w not in played), len(weeks))
    end = next((i for i in range(since, len(weeks)) if weeks[i] in played), None)
    return (since, []) if end is None else (since, sorted(weeks[since:end]))


def benching(r, depth, starts):
    """Signs that a healthy player may lose his place. depth: his forecast.json facts (points before the depth-chart adjustment, the move
    on the chart, starter and the expected starter's name for QBs), or None. starts: this QB started his team's last 3 games."""
    pos, depth = r["position"], depth or {}
    if pos == "QB":
        if depth.get("starter") is False:
            name = depth.get("expected")
            return [sign("not_starter", "strong", "Not the starter", f"{name} is expected to start" if name else "Another QB is expected to start")]
        if starts and r["report"] is None and (r["r3"] or 0) < BENCH_POINTS:
            return [sign("bench_risk", "light", "Could be benched",
                         f"{r['r3'] or 0:.1f} points a game in his last 3. 1 in 8 QBs like this lost the job the next week, against 1 in 40 normally")]
    elif (depth.get("points") or 0) >= DEPTH_POINTS:
        if depth["move"] == "demoted from starter":
            return [sign("lost_spot", "strong", "Lost his starting spot", "First on his team's depth chart a week ago, lower now. Players like this scored at least 27% less than expected")]
        if depth["move"] == "moved down":
            return [sign("moved_down", "light", "Moved down the depth chart", "Players like this scored at least 12% less than expected")]
    return []


def volume(r):
    """Whole passes, carries or targets to expect: his season average moved a little toward his last 3 games. The betting line is left out on
    purpose: in real games it barely moves a player's volume."""
    out = {}
    for kind in VOLUME_KINDS[r["position"]]:
        season, lately = (r[key] for key in VOLUME_STATS[kind])
        if season is None:
            return None
        out[kind] = round(season + VOLUME_LATELY[kind] * ((season if lately is None else lately) - season))
    return out


def recent_form(r, games, back, missed, promoted, signs):
    """Information for the player card; never a warning and never counted in points. games: his games this season in week order as
    {attempts, passing_yards, rushing_yards}. back, missed: absence(). signs: the keys of the signs he already shows."""
    pos, out = r["position"], []
    ppg, r3 = r["ppg"], r["r3"]
    if (r["gp"] or 0) >= FORM_GAMES and ppg is not None and r3 is not None and max(ppg, r3) >= FORM_POINTS[pos]:
        down, up = [], []

        def compare(lately, season, gap, text):
            if lately is None or season is None or abs(lately - season) < gap - 1e-9:
                return
            (up if lately > season else down).append(text(lately, season))
        if pos == "QB":
            last, n = games[-3:], len(games)
            per_pass = [sum(g["passing_yards"] or 0 for g in x) / max(1, sum(g["attempts"] or 0 for g in x)) for x in (last, games)]
            rush = [sum(g["rushing_yards"] or 0 for g in x) / max(1, len(x)) for x in (last, games)]
            compare(r["r_att_pg"], r["att_pg"], QB_PASSES, lambda a, b: f"{a:.0f} passes a game lately, {b:.0f} for the season")
            compare(per_pass[0], per_pass[1], QB_YARDS_PASS, lambda a, b: f"{a:.1f} yards a pass lately, {b:.1f} for the season")
            if n and max(rush) >= QB_RUNNER:
                compare(rush[0], rush[1], QB_RUSH, lambda a, b: f"{a:.0f} rushing yards a game lately, {b:.0f} for the season")
        else:
            def share(word):
                return lambda a, b: f"{a:.0%} of {word} lately, {b:.0%} for the season"
            if pos == "RB":
                compare(r["r_cshare"], r["cshare"], CARRY_SHARE, share("carries"))
                compare(r["r_tgt_pg"], r["tgt_pg"], RB_TARGETS, lambda a, b: f"{a:.1f} targets a game lately, {b:.1f} for the season")
            else:
                compare(r["r_tshare"], r["tshare"], TARGET_SHARE, share("targets"))
            compare(r["r_snap"], r["snap_season"], SNAPS, share("snaps"))
        moved = abs(r3 - ppg) >= FORM_GAP - 1e-9 and abs(r3 - ppg) >= FORM_SHARE * ppg - 1e-9
        if moved:
            # One line with every change in his role, the ones that explain it first.
            cold = r3 < ppg
            causes = "; ".join(down + up if cold else up + down) or ("His role has held" if cold else "His role is the same")
            out.append({"key": "scoring_down" if cold else "scoring_up", "tone": "bad" if cold else "good", "title": f"Scoring is {'down' if cold else 'up'}",
                        "detail": f"{r3:.1f} points a game in his last 3, {ppg:.1f} for the season. {causes}"})
        else:
            # Yards a pass is how well he throws, not his role. A role that moved both ways is no clear change.
            lost, gained = ([x for x in part if " yards a pass " not in x] for part in (down, up))
            if lost and not gained:
                out.append({"key": "role_down", "tone": "bad", "title": "Role is shrinking", "detail": "; ".join(lost)})
            # "Getting more carries" already says that he runs more.
            gained = [x for x in gained if "carries_up" not in signs or " of carries " not in x]
            if gained and not lost:
                out.append({"key": "role_up", "tone": "good", "title": "Role is growing", "detail": "; ".join(gained)})
        if len(missed) >= 2 and 1 <= back <= 2:
            weeks = [str(w) for w in missed]
            out.append({"key": "missed", "tone": "bad", "title": f"Missed Weeks {together(weeks)}", "detail": f"{'One game' if back == 1 else 'Two games'} since"})
    if promoted:
        out.append({"key": "promoted", "tone": "good", "title": "Promoted to starter", "detail": "Now first on his team's depth chart"})
    return out


def player_signs(r, fill, star_doubt, since, changed, qb_name, teammates, qb_back=None, back=None, missed=(), depth=None, starts=False):
    """r: the player's row. fill: his fill_ins case or None. star_doubt: that teammate's unconfirmed() words.
    since: his Since Week N change with before and after, or None. teammates: [(stat, word, [names], their share together, doubt, points)].
    qb_back: (name, doubt) of the starting QB returning ahead of a backup QB. back, missed: absence(). depth, starts: for benching()."""
    out = []
    pos, report, practice = r["position"], r["report"], r["practice"] or ""
    regular = (r["gp"] or 0) >= MIN_GAMES and max(r["ppg"] or 0, r["r3"] or 0) >= MIN_POINTS and (r["r_snap"] or 0) >= MIN_SNAPS
    if report == "Questionable" and practice.startswith("Did Not"):
        out.append(sign("no_practice", "strong", "May not play", "Questionable and did not practice. Players in this spot played about half the time"))
    if regular and r["last_week"] is not None and r["prev_game_week"] is not None and r["prev_game_week"] - r["last_week"] >= LONG_ABSENCE:
        out.append(sign("long_absence", "strong", "Back after a long absence",
                        f"Last played in Week {r['last_week']}. Players like this played 45% of the time, and scored 18% less than expected when they did"))
    elif regular and pos != "QB" and back == 0 and 2 <= len(missed) <= 3:
        out.append(sign("first_back", "light", "First game back", f"Missed {'two' if len(missed) == 2 else 'three'} games. "
                        "3 in 10 players like this scored nothing, mostly because they did not play, against 1 in 20 normally"))
    if fill:
        facts = f"{fill['without']:.1f} points a game in the {fill['games']} games {fill['name']} missed, {fill['with']:.1f} with him playing"
        if star_doubt:
            out.append(sign("fill_in", "light", f"{fill['name']} may return", f"{facts}. Latest report: {star_doubt}"))
        else:
            out.append(sign("fill_in", "strong", f"{fill['name']} is back", facts))
    td = 6 * (r["r_td"] or 0) / max(1.0, r["r_pts"] or 0)
    if regular and pos != "QB" and td >= TD_SHARE:
        out.append(sign("touchdowns", "strong", "Living on touchdowns",
                        f"{min(td, 1):.0%} of his points in his last 3 games. Players like this scored 21% less than expected"))
    if report == "Questionable" and practice.startswith("Limited"):
        out.append(sign("limited", "light", "May not play", "Questionable, limited in practice. Players in this spot played 73% of the time"))
    elif report is None and practice.startswith(("Limited", "Did Not")):
        out.append(sign("no_status", "light", "No game status yet", f"{'Limited in practice' if practice.startswith('Limited') else 'Did not practice'} in the latest report"))
    if since and since["after"] > since["before"] and since["after"] >= MIN_POINTS:
        text = (f"{since['after']:.1f} points a game since Week {since['week']}, {since['before']:.1f} before. Breakouts like this kept about half the gain, "
                f"so expect about {(since['after'] + since['before']) / 2:.0f}")
        out.append(sign("breakout", "light", "His hot streak may cool off", f"{text}. {changed}" if changed else text))
    if pos in ("WR", "TE") and qb_name is not None:
        out.append(sign("qb_out", "light", f"{qb_name or 'His starting QB'} is out", "WRs and TEs scored 5% less than expected without their starting QB"))
    if pos == "QB" and qb_back:
        name, doubt = qb_back
        detail = "Backups scored 44% less when the starter returned"
        out.append(sign("starter_back", "light" if doubt else "strong", f"{name} {'may return' if doubt else 'is back'}", f"{detail}. Latest report: {doubt}" if doubt else detail))
    out += [x for x in benching(r, depth, starts) if not (x["key"] == "not_starter" and qb_back)]
    for stat, word, who, share, doubt, points in teammates:
        if points <= TEAMMATE_POINTS and not (fill and fill["name"] in who):
            verb = "may return" if doubt else "is back" if len(who) == 1 else "are back"
            detail = f"Usually {'gets' if len(who) == 1 else 'get'} {share:.0%} of the {word}"
            out.append(sign("teammate_back", "light", f"{together(who)} {verb}", f"{detail}. Latest report: {doubt}" if doubt else detail, stat, points))
    if pos == "RB" and regular and (r["t_csh"] or 0) >= CARRIES_UP:
        out.append(sign("carries_up", "good", "Getting more carries", f"{r['r_cshare']:.0%} of them lately, {r['cshare']:.0%} for the season. RBs like this scored 7% more than expected"))
    return out


def stash(r):
    """A tested breakout sign for a player averaging 4-10 points, or None."""
    if (r["gp"] or 0) < MIN_GAMES or not STASH_PPG[0] <= (r["ppg"] or 0) <= STASH_PPG[1] or (r["r_snap"] or 0) < STASH_SNAPS:
        return None
    pos = r["position"]
    if pos == "RB" and (r["t_csh"] or 0) >= CARRIES_UP:
        return f"His share of the carries is up: {r['r_cshare']:.0%} lately, {r['cshare']:.0%} for the season. 20% of RBs like this became startable, against 12% usually"
    if pos == "RB" and (r["r3"] or 0) - r["ppg"] >= 3 and (r["t_snap"] or 0) >= 0.10:
        return f"His scoring and snaps are up: {r['r3']:.1f} points a game lately, {r['ppg']:.1f} for the season. 20% of RBs like this became startable, against 12% usually"
    if pos in ("WR", "TE") and (r["t_tsh"] or 0) >= 0.04:
        return f"His share of the targets is up: {r['r_tshare']:.0%} lately, {r['tshare']:.0%} for the season. 12% of players like this became startable, against 8% usually"
    return None
