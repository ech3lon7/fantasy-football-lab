import contextlib
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import tempfile

import polars as pl

from scripts.nflverse import fetch, fundamentals, signs, weather
from scripts.nflverse.test_fetch import TimedTestCase

NOW = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)


def game(week, pid, position, targets=0, carries=0, points=0.0):
    return {"team": "KC", "week": week, "player_id": pid, "position": position, "targets": targets, "carries": carries, "points": points}


def player(**extra):
    return {"position": "RB", "report": None, "practice": None, "gp": 10, "ppg": 12.0, "r3": 14.0, "r_snap": 0.6, "last_week": 14, "prev_game_week": 14,
            "r_td": 1.0, "r_pts": 42.0, "t_csh": 0.0, "r_cshare": 0.5, "cshare": 0.5, "t_snap": 0.0, "t_tsh": 0.0, "r_tshare": 0.1, "tshare": 0.1, **extra}


def found(r, fill=None, doubt=None, since=None, changed=None, qb_name=None, teammates=(), qb_back=None):
    return {s["key"]: s for s in signs.player_signs(r, fill, doubt, since, changed, qb_name, list(teammates), qb_back)}


def schedule(**extra):
    row = {"season": 2026, "week": 15, "game_type": "REG", "gameday": "2026-12-20", "gametime": "13:00", "home_team": "GB", "away_team": "MIA",
           "home_score": None, "away_score": None, "location": "Home", "roof": "outdoors"}
    return {**row, **extra}


def forecast_for(count, hour, **values):
    hourly = {"time": [hour], "temperature_2m": [24.6], "wind_speed_10m": [15.2], "wind_gusts_10m": [30.0], "snowfall": [0.123], "rain": [0.0], **values}
    return [{"hourly": hourly} for _ in range(count)]


class SignTests(TimedTestCase):
    def test_fill_in_needs_the_starters_usual_share_and_a_real_boost(self):
        weekly = []
        for week in range(1, 11):
            weekly.append(game(week, "star", "RB", carries=16, points=18.0))
            weekly.append(game(week, "backup", "RB", carries=4, points=5.0))
        for week in (11, 12, 13):
            weekly.append(game(week, "backup", "RB", carries=17, points=20.0))
            weekly.append(game(week, "third", "RB", carries=3, points=2.0))
        case = signs.fill_ins(weekly, {"star": ("Kenneth Walker III", "KC", "RB")})
        self.assertEqual(list(case), ["backup"])
        self.assertEqual((case["backup"]["games"], case["backup"]["without"], case["backup"]["with"]), (3, 20.0, 5.0))
        self.assertEqual(signs.fill_ins(weekly, {}), {})
        # One missed game is not enough.
        self.assertEqual(signs.fill_ins([r for r in weekly if r["week"] <= 11], {"star": ("Kenneth Walker III", "KC", "RB")}), {})
        back = found(player(), case["backup"])["fill_in"]
        self.assertEqual((back["level"], back["title"]), ("strong", "Kenneth Walker III is back"))
        self.assertEqual(back["detail"], "20.0 points a game in the 3 games Kenneth Walker III missed, 5.0 with him playing")
        maybe = found(player(), case["backup"], "did not practice, no game status yet")["fill_in"]
        self.assertEqual((maybe["level"], maybe["title"]), ("light", "Kenneth Walker III may return"))

    def test_unconfirmed_returns(self):
        self.assertIsNone(signs.unconfirmed(None, None))
        self.assertIsNone(signs.unconfirmed(None, "Full Participation in Practice"))
        self.assertEqual(signs.unconfirmed(None, "Did Not Participate In Practice"), "did not practice, no game status yet")
        self.assertEqual(signs.unconfirmed("Questionable", "Limited Participation in Practice"), "Questionable, limited practice")
        self.assertEqual(signs.unconfirmed("Questionable", None), "Questionable")

    def test_injury_and_absence_signs(self):
        self.assertEqual(found(player()), {})
        self.assertEqual(found(player(report="Questionable", practice="Did Not Participate In Practice"))["no_practice"]["level"], "strong")
        self.assertEqual(found(player(report="Questionable", practice="Limited Participation in Practice"))["limited"]["level"], "light")
        self.assertEqual(found(player(practice="Limited Participation in Practice"))["no_status"]["detail"], "Limited in practice in the latest report")
        self.assertEqual(found(player(last_week=9, prev_game_week=13))["long_absence"]["level"], "strong")
        self.assertEqual(found(player(last_week=10, prev_game_week=13)), {})

    def test_touchdowns_breakouts_and_teammates(self):
        self.assertEqual(found(player(r_td=3.5, r_pts=42.0))["touchdowns"]["level"], "strong")
        self.assertEqual(found(player(r_td=3.4, r_pts=42.0)), {})
        self.assertNotIn("touchdowns", found(player(position="QB", r_td=3.5)))
        since = {"week": 8, "before": 10.6, "after": 23.3}
        line = found(player(position="QB"), since=since, changed="His team since then: 35 passes a game (was 30).")["breakout"]
        self.assertEqual(line["detail"], "23.3 points a game since Week 8, 10.6 before. Breakouts like this kept about half the gain, so expect about 17. "
                         "His team since then: 35 passes a game (was 30).")
        self.assertNotIn("breakout", found(player(), since={"week": 8, "before": 0.7, "after": 6.1}))
        self.assertNotIn("breakout", found(player(), since={"week": 8, "before": 23.3, "after": 10.6}))
        self.assertEqual(found(player(position="WR"), qb_name="Joe Burrow")["qb_out"]["title"], "Joe Burrow is out")
        self.assertEqual(found(player(position="QB"), qb_back=("Joe Burrow", None))["starter_back"]["level"], "strong")
        mates = [("ret_car", "carries", ["Quinshon Judkins"], 0.54, "did not practice, no game status yet", -1.5)]
        back = found(player(), teammates=mates)["teammate_back"]
        self.assertEqual((back["title"], back["stat"], back["points"]), ("Quinshon Judkins may return", "ret_car", -1.5))
        self.assertEqual(back["detail"], "Usually gets 54% of the carries. Latest report: did not practice, no game status yet")
        self.assertEqual(found(player(), teammates=[(*mates[0][:5], -0.2)]), {})
        self.assertEqual(found(player(t_csh=0.12))["carries_up"]["level"], "good")

    def test_what_changed_and_stash(self):
        self.assertEqual(signs.what_changed({1: (30, 171), 2: (30, 171), 3: (35, 263), 4: (35, 263)}, 3),
                         "His team since then: 35 passes a game (was 30), 7.5 yards a pass (was 5.7).")
        self.assertIsNone(signs.what_changed({1: (30, 180), 2: (31, 186)}, 2))
        quiet = player(ppg=8.0, r3=8.0)
        self.assertIsNone(signs.stash(quiet))
        self.assertIn("20% of RBs", signs.stash({**quiet, "t_csh": 0.12}))
        self.assertIn("12% of players", signs.stash({**quiet, "position": "WR", "t_tsh": 0.05}))
        self.assertIsNone(signs.stash({**quiet, "ppg": 12.0, "t_csh": 0.12}))


def line(r, games=(), back=20, missed=(), promoted=False, shown=()):
    return {x["key"]: x for x in signs.recent_form(r, list(games), back, list(missed), promoted, set(shown))}


class LongSlumpTests(TimedTestCase):
    weeks = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14]
    points = [9.8, 17.2, 7.4, 22.4, 19.8, 2.8, 6.5, 7.2, 2.6, 9.2, 14.4, 5.3, 5.8]
    targets = [8, 7, 4, 13, 5, 2, 5, 5, 4, 6, 5, 7, 4]

    def slump(self, points=None, targets=None, pos="TE", key="targets"):
        points = points or self.points
        return fundamentals.long_slump([(w, p, {key: t}) for w, p, t in zip(self.weeks, points, targets or self.targets)], pos)

    def test_a_long_slump_names_the_week_and_the_work(self):
        line = self.slump()
        self.assertEqual((line["key"], line["tone"], line["title"]), ("long_slump", "bad", "Scoring is down since Week 7"))
        self.assertEqual(line["detail"], "6.7 points a game in 8 games, 15.3 before. 4.8 targets a game since, 7.4 before")
        self.assertTrue(self.slump(targets=[6] * 13)["detail"].endswith("15.3 before. His workload has held"))
        self.assertIn("4.8 passes a game since, 7.4 before", self.slump(pos="QB", key="attempts")["detail"])

    def test_ordinary_ups_and_downs_get_no_line(self):
        self.assertIsNone(self.slump(points=self.points[:8]))  # 3 games since the drop
        self.assertIsNone(self.slump(points=[p * 0.5 for p in self.points]))  # never a useful average
        self.assertIsNone(self.slump(points=self.points[:10] + [13.0, 12.0, 14.0]))  # recovered
        self.assertIsNone(self.slump(points=[p if p > 12 else p + 4 for p in self.points]))  # under 40%
        self.assertIsNone(self.slump(points=[1.8, 5.4, 7.3, 25.2, 4.9, 2.1, 6.0, 4.5, 8.0, 5.0]))  # one big game, not a slump


class RecentFormTests(TimedTestCase):
    wr = dict(position="WR", ppg=17.4, r3=10.5, r_tshare=0.138, tshare=0.206, r_snap=0.82, snap_season=0.80, tgt_pg=7.45, r_tgt_pg=5.0)
    qb = dict(position="QB", ppg=17.0, r3=11.4, att_pg=32.0, r_att_pg=31.0)

    def test_absences_count_team_games(self):
        weeks = [1, 2, 3, 4, 6, 7, 8]
        self.assertEqual(signs.absence(weeks, {1, 2, 3, 4, 6, 7, 8}), (7, []))
        self.assertEqual(signs.absence(weeks, {1, 2, 3, 8}), (1, [4, 6, 7]))  # the Week 5 bye is not a missed game
        self.assertEqual(signs.absence(weeks, {1, 2, 3, 4, 6}), (0, [7, 8]))
        self.assertEqual(signs.absence(weeks, {7, 8}), (2, []))  # nothing is missed before his first game
        self.assertEqual(signs.absence([], set()), (0, []))

    def test_scoring_lines_name_the_cause(self):
        down = line(player(**self.wr), back=1, missed=[12, 13])
        self.assertEqual(list(down), ["scoring_down", "missed"])
        self.assertEqual(down["scoring_down"]["detail"], "10.5 points a game in his last 3, 17.4 for the season. 14% of targets lately, 21% for the season")
        self.assertEqual((down["missed"]["title"], down["missed"]["detail"]), ("Missed Weeks 12 and 13", "One game since"))
        held = line(player(**{**self.wr, "r_tshare": 0.2}))
        self.assertTrue(held["scoring_down"]["detail"].endswith("His role has held"))
        up = line(player(**{**self.wr, "ppg": 12.4, "r3": 19.2, "r_tshare": 0.21, "tshare": 0.14}), promoted=True)
        self.assertEqual([(x["tone"], x["title"]) for x in up.values()], [("good", "Scoring is up"), ("good", "Promoted to starter")])
        # Both 3 points and 25% are needed, and five games.
        self.assertEqual(line(player(**{**self.wr, "ppg": 14.0, "r3": 11.2, "r_tshare": 0.2})), {})
        self.assertEqual(line(player(**{**self.wr, "ppg": 14.0, "r3": 11.0, "r_tshare": 0.2})), {})
        self.assertEqual(line(player(**{**self.wr, "gp": 4}), back=1, missed=[2, 3]), {})

    def test_each_position_has_its_own_causes(self):
        game_ = lambda yards, rush: {"attempts": 32, "passing_yards": yards, "rushing_yards": rush}
        games = [game_(290, 40)] * 7 + [game_(190, 10)] * 3
        qb = line(player(**self.qb), games)["scoring_down"]["detail"]
        self.assertIn("5.9 yards a pass lately, 8.1 for the season; 10 rushing yards a game lately, 31 for the season", qb)
        self.assertNotIn("passes a game", qb)
        # Yards a pass alone is not a role, and a role that moved both ways is no clear change.
        self.assertEqual(line(player(**{**self.qb, "r3": 16.0}), [game_(290, 0)] * 7 + [game_(190, 0)] * 3), {})
        self.assertEqual(line(player(**{**self.qb, "r3": 16.0, "r_att_pg": 37.0}), [game_(224, 40)] * 7 + [game_(224, 20)] * 3), {})
        self.assertEqual(line(player(**{**self.qb, "r3": 16.0, "r_att_pg": 27.0}))["role_down"]["detail"], "27 passes a game lately, 32 for the season")
        rb = player(ppg=12.0, r3=12.0, r_cshare=0.42, cshare=0.5, r_tgt_pg=1.5, tgt_pg=3.0, r_snap=0.5, snap_season=0.6)
        self.assertEqual(line(rb)["role_down"]["detail"], "42% of carries lately, 50% for the season; 1.5 targets a game lately, 3.0 for the season; 50% of snaps lately, 60% for the season")
        more = player(ppg=12.0, r3=12.0, r_cshare=0.62, cshare=0.5, r_tgt_pg=3.0, tgt_pg=3.0, r_snap=0.6, snap_season=0.6)
        self.assertEqual(list(line(more)), ["role_up"])
        self.assertEqual(line(more, shown=["carries_up"]), {})

    def test_volume_leans_on_the_season(self):
        self.assertEqual(signs.volume(player(**self.wr)), {"targets": 7})
        self.assertEqual(signs.volume(player(car_pg=20.0, r_car_pg=15.0, tgt_pg=4.0, r_tgt_pg=None)), {"carries": 18, "targets": 4})
        self.assertEqual(signs.volume(player(**self.qb)), {"passes": 32})
        self.assertIsNone(signs.volume(player(**{**self.wr, "tgt_pg": None})))

    def test_benching_signs(self):
        def keys(r, depth=None, **extra):
            return [s["key"] for s in signs.player_signs(r, None, None, None, None, None, [], extra.pop("qb_back", None), depth=depth, **extra)]
        depth = {"points": 10.7, "move": "demoted from starter"}
        self.assertEqual(keys(player(), depth), ["lost_spot"])
        self.assertEqual(keys(player(), {**depth, "move": "moved down"}), ["moved_down"])
        self.assertEqual(keys(player(), {**depth, "points": 4.9}), [])
        self.assertEqual(keys(player(), {**depth, "move": "unchanged"}), [])
        cold = player(position="QB", r3=7.4)
        self.assertEqual(keys(cold, starts=True), ["bench_risk"])
        self.assertEqual(keys(cold), [])
        self.assertEqual(keys({**cold, "r3": 10.0}, starts=True), [])
        self.assertEqual(keys({**cold, "report": "Questionable"}, starts=True), [])
        backup = {"points": 1.0, "move": "demoted from starter", "starter": False, "expected": "Joe Burrow"}
        found_ = signs.player_signs(cold, None, None, None, None, None, [], depth=backup, starts=True)
        self.assertEqual([(s["key"], s["detail"]) for s in found_], [("not_starter", "Joe Burrow is expected to start")])
        self.assertEqual(keys(cold, backup, qb_back=("Joe Burrow", None)), ["starter_back"])

    def test_first_game_back(self):
        def first(**extra):
            args = {"back": 0, "missed": [12, 13], **extra}
            return [s["key"] for s in signs.player_signs(player(**args.pop("r", {})), None, None, None, None, None, [], **args)]
        self.assertEqual(first(), ["first_back"])
        self.assertEqual(first(missed=[13]), [])
        self.assertEqual(first(back=1), [])
        self.assertEqual(first(r={"position": "QB"}), [])
        self.assertEqual(first(missed=[11, 12, 13], r={"last_week": 10}), ["long_absence"])

    def test_depth_facts_need_this_weeks_forecast(self):
        row = {"gsis": "a", "team": "CIN", "pos": "QB", "raw": 10.0, "calibration": 1.1, "depthMove": "unchanged", "qb": {"expectedStarter": False}}
        doc = {"season": 2026, "week": 15, "teams": [{"team": "CIN", "expectedQB": "b"}], "rows": [row, {**row, "gsis": "c", "team": "DEN"}]}
        facts = fundamentals.depth_facts(doc, 2026, 15, {"b": "Joe Burrow"})
        self.assertEqual((facts["a"]["starter"], facts["a"]["expected"], round(facts["a"]["points"], 1)), (False, "Joe Burrow", 11.0))
        self.assertNotIn("starter", facts["c"])  # no expected starter known for his team
        self.assertEqual(fundamentals.depth_facts(doc, 2026, 14, {}), {})
        self.assertEqual(fundamentals.depth_facts(None, 2026, 15, {}), {})


class WeatherTests(TimedTestCase):
    def build(self, rows, download, payload=None, live=None):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            (out / "manifest.json").write_text(json.dumps({"files": {}}), encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                weather.run(2026, out, live, schedules=lambda: pl.DataFrame(rows, schema_overrides={"home_score": pl.Int64, "away_score": pl.Int64, "roof": pl.Utf8}),
                            download=download, now=NOW)
            entry = json.loads((out / "manifest.json").read_text(encoding="utf-8"))["files"]["weather.json"]
            path = out / "weather.json"
            return entry, json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def test_kickoff_hour_weather_for_outdoor_games_only(self):
        asked = []

        def download(url):
            asked.append(url)
            return forecast_for(2, "2026-12-20T18:00")
        rows = [schedule(), schedule(home_team="DET", away_team="CHI", roof="dome"), schedule(home_team="HOU", away_team="TEN", roof=None),
                schedule(home_team="JAX", away_team="NE", location="Neutral")]
        entry, doc = self.build(rows, download)
        self.assertEqual((entry["status"], entry["rows"], doc["week"], doc["credit"]), ("fresh", 4, 15, weather.CREDIT))
        games = {g["home"]: g for g in doc["games"]}
        self.assertEqual(games["GB"], {"home": "GB", "away": "MIA", "kickoffUTC": "2026-12-20T18:00:00Z", "roof": "outdoors",
                                       "temp": 25, "wind": 15, "gust": 30, "snow": 0.12, "rain": 0.0})
        self.assertEqual((games["DET"]["roof"], games["DET"]["temp"]), ("indoors", None))
        self.assertEqual((games["HOU"]["roof"], games["HOU"]["wind"]), ("retractable", 15))
        self.assertIsNone(games["JAX"]["temp"])
        # One request, with stadium coordinates and nothing else about the league.
        self.assertEqual(len(asked), 1)
        self.assertIn("latitude=44.5,29.68&longitude=-88.06,-95.41", asked[0])

    def test_failed_request_keeps_the_published_file(self):
        old = {"version": 1, "week": 15, "games": []}

        def live(url):
            if "open-meteo" in url:
                raise OSError("offline")
            return {"files": {"weather.json": {"status": "fresh", "rows": 0, "sourceUTC": "2026-12-17T09:00:00Z"}}} if url.endswith("manifest.json") else old

        def offline(_url):
            raise OSError("offline")
        entry, doc = self.build([schedule()], live, live="https://example.test/")
        self.assertEqual((entry["status"], doc), ("carried over", old))
        entry, doc = self.build([schedule()], offline)
        self.assertEqual((entry["status"], doc), ("missing", None))

    def test_eastern_kickoffs_in_summer_and_winter_time(self):
        self.assertEqual(fetch.iso(weather.utc("2026-09-13", "13:00")), "2026-09-13T17:00:00Z")
        self.assertEqual(fetch.iso(weather.utc("2026-12-21", "20:15")), "2026-12-22T01:15:00Z")
