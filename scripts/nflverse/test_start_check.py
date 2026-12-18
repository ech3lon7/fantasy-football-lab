import contextlib
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import tempfile

import polars as pl

from scripts.nflverse import fetch, signs, weather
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
