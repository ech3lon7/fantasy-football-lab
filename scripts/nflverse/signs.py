"""Warning and breakout signs for the start check (approved start-check proposal, section 4). Every rate is measured on 2016-2026."""

MIN_GAMES, MIN_POINTS, MIN_SNAPS = 3, 8.0, 0.25  # the players the signs were tested on
FILL_MISSED, FILL_POINTS = 2, 8.0
# kind: positions, the absent starter's usual share (last 6 games played), the fill-in's gain in share while he was out.
FILL_KINDS = {"targets": (("WR", "TE"), 0.15, 0.05), "carries": (("RB",), 0.35, 0.15)}
LONG_ABSENCE, TD_SHARE, CARRIES_UP = 4, 0.5, 0.10
TEAMMATE_POINTS = -0.3
STASH_PPG, STASH_SNAPS = (4.0, 10.0), 0.2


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


def player_signs(r, fill, star_doubt, since, changed, qb_name, teammates, qb_back=None):
    """r: the player's row. fill: his fill_ins case or None. star_doubt: that teammate's unconfirmed() words.
    since: his Since Week N change with before and after, or None. teammates: [(stat, word, [names], their share together, doubt, points)].
    qb_back: (name, doubt) of the starting QB returning ahead of a backup QB."""
    out = []
    pos, report, practice = r["position"], r["report"], r["practice"] or ""
    regular = (r["gp"] or 0) >= MIN_GAMES and max(r["ppg"] or 0, r["r3"] or 0) >= MIN_POINTS and (r["r_snap"] or 0) >= MIN_SNAPS
    if report == "Questionable" and practice.startswith("Did Not"):
        out.append(sign("no_practice", "strong", "May not play", "Questionable and did not practice. Players in this spot played about half the time"))
    if regular and r["last_week"] is not None and r["prev_game_week"] is not None and r["prev_game_week"] - r["last_week"] >= LONG_ABSENCE:
        out.append(sign("long_absence", "strong", "Back after a long absence",
                        f"Last played in Week {r['last_week']}. Players like this played 45% of the time, and scored 18% less than expected when they did"))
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
