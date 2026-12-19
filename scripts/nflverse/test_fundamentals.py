import contextlib
import io
import json
from pathlib import Path
import tempfile
from unittest.mock import patch

import numpy as np
import polars as pl

from scripts.nflverse import fetch, fundamentals
from scripts.nflverse.test_fetch import TimedTestCase

RUN = "2026-12-17T09:00:00Z"
PAYLOAD = {"version": 1, "week": 15, "rows": [{"gsis": "g1"}]}


def manifest(out):
    (out / "manifest.json").write_text(json.dumps({"files": {}}), encoding="utf-8")


def entry(out):
    return json.loads((out / "manifest.json").read_text(encoding="utf-8"))["files"]["fundamentals.json"]


def loaders():
    return {name: lambda: pl.DataFrame({"stub": [1]}) for name in fundamentals.COLUMNS}


def offline(_url):
    raise OSError("offline")


def live(url):
    if url.endswith("manifest.json"):
        return {"files": {"fundamentals.json": {"status": "fresh", "rows": 1, "sourceUTC": RUN}}}
    return PAYLOAD


class FundamentalsTests(TimedTestCase):
    def test_plays_line(self):
        self.assertEqual(fundamentals.plays(None, None, "ACT", 0.8), ("Active", None))
        self.assertEqual(fundamentals.plays("Out", None, "ACT", 0.8), ("Out", 0))
        self.assertEqual(fundamentals.plays(None, None, "RES", 0.8), ("On reserve", None))
        self.assertEqual(fundamentals.plays("Doubtful", None, "ACT", 0.8)[1], 1)
        self.assertEqual(fundamentals.plays("Questionable", "Limited Participation in Practice", "ACT", 0.7),
                         ("Questionable, limited practice · regulars in this spot played 76% of the time", 76))
        self.assertEqual(fundamentals.plays("Questionable", "Full Participation in Practice", "ACT", 0.5)[1], 92)
        self.assertEqual(fundamentals.plays("Questionable", "Did Not Participate In Practice", "ACT", 0.9)[1], 52)
        self.assertEqual(fundamentals.plays("Questionable", "Did Not Participate In Practice", "ACT", 0.49), ("Questionable, no practice", None))
        self.assertEqual(fundamentals.plays("Questionable", None, "ACT", 0.9), ("Questionable", None))
        # Mid-week, before the game status: practice so far, without a rate.
        self.assertEqual(fundamentals.plays(None, "Did Not Participate In Practice", "ACT", 0.9),
                         ("No game status yet · did not practice (latest report)", None))
        self.assertEqual(fundamentals.plays(None, "Limited Participation in Practice", "ACT", 0.3),
                         ("No game status yet · limited practice (latest report)", None))
        self.assertEqual(fundamentals.plays(None, "Full Participation in Practice", "ACT", 0.9), ("Active", None))
        self.assertEqual(fundamentals.plays(None, "Did Not Participate In Practice", "RES", 0.9), ("On reserve", None))

    def test_since_week_finds_the_largest_change(self):
        stats = lambda yards, tds: {"passing_yards": yards, "passing_tds": tds}
        games = [(w, 10.0, stats(170, 0.6)) for w in range(1, 8)] + [(w, 23.0, stats(264, 1.8)) for w in range(8, 15)]
        line = fundamentals.since_week(games)
        self.assertEqual(line["week"], 8)
        self.assertEqual(line["change"], 13.0)
        self.assertTrue(line["text"].startswith("Since Week 8: 23.0 points a game (before 10.0). Per game: 1.8 passing TDs, 264 passing yards"))

    def test_since_week_needs_four_points_and_35_percent(self):
        flat = [(w, 15.0 + (w % 2), {}) for w in range(1, 13)]
        self.assertIsNone(fundamentals.since_week(flat))
        small = [(w, 20.0, {}) for w in range(1, 7)] + [(w, 24.5, {}) for w in range(7, 13)]
        self.assertIsNone(fundamentals.since_week(small))  # +4.5 points is only 22%
        self.assertIsNone(fundamentals.since_week([(w, 1.0, {}) for w in range(1, 6)]))

    def test_since_week_must_beat_chance(self):
        # Three big games early, then the same mix of big and small games: a 13-point drop that random orders often give.
        points = [30, 28, 26, 10, 12, 8, 30, 9, 11, 29, 10, 12]
        self.assertGreaterEqual(fundamentals.since_chance(points, 13.4), fundamentals.SINCE_MAX_P)
        self.assertIsNone(fundamentals.since_week([(w + 1, float(v), {}) for w, v in enumerate(points)]))
        self.assertEqual(fundamentals.since_chance(points, 13.4), fundamentals.since_chance(points, 13.4))  # repeatable
        steady = [10.0] * 7 + [23.0] * 7
        self.assertLess(fundamentals.since_chance(steady, 13.0), fundamentals.SINCE_MAX_P)

    def test_terms_add_up_to_the_prediction(self):
        rng = np.random.default_rng(1)
        cols = {pos: fundamentals.columns(pos) for pos in fundamentals.POS}
        frames = []
        for pos in fundamentals.POS:
            n = 300
            data = {c: rng.normal(size=n) for c in cols[pos]}
            data["actual"] = 10 + 2 * data[cols[pos][0]] + rng.normal(size=n)
            frames.append(pl.DataFrame({"position": [pos] * n, **data}))
        train = pl.concat(frames, how="diagonal")
        models = fundamentals.fit(train)
        rb = train.filter(pl.col("position") == "RB").head(5).with_columns(pl.lit(None, pl.Float64).alias(cols["RB"][1]))
        t = fundamentals.terms(rb, models["RB"])
        self.assertAlmostEqual(float(t[:, 1].sum()), 0.0, places=6)  # a missing stat counts as the average
        expected = np.maximum(0, models["RB"]["base"] + t.sum(axis=1))
        np.testing.assert_allclose(fundamentals.predict(rb, models), expected)
        self.assertGreater(models["RB"]["b"][0], 1.0)

    def test_reduce_pbp_counts_chances(self):
        plays = pl.DataFrame({
            "season": [2026] * 4, "week": [3] * 4, "season_type": ["REG"] * 4, "play_type": ["run", "pass", "pass", "run"],
            "posteam": ["DET"] * 4, "yardline_100": [3.0, 15.0, 40.0, 50.0], "air_yards": [None, 15.0, 10.0, None], "epa": [0.5, 1.0, -0.5, 0.1],
            "yards_gained": [3.0, 15.0, 0.0, 4.0], "rush_attempt": [1, 0, 0, 1], "pass_attempt": [0, 1, 1, 0],
            "rusher_player_id": ["rb", None, None, "rb"], "receiver_player_id": [None, "wr", "wr", None], "passer_player_id": [None, "qb", "qb", None]})
        rows = {r["player_id"]: r for r in fundamentals.reduce_pbp(plays).iter_rows(named=True)}
        self.assertEqual((rows["rb"]["gl_car"], rows["rb"]["rz_car"], rows["rb"]["car"], rows["rb"]["ryd"]), (1, 1, 2, 7))
        self.assertEqual((rows["wr"]["rz_tgt"], rows["wr"]["ez_tgt"], rows["wr"]["tgt"]), (1, 1, 2))
        self.assertEqual((rows["qb"]["qb_rz_att"], rows["qb"]["qb_att"]), (1, 2))
        self.assertEqual((rows["rb"]["t_gl_car"], rows["rb"]["t_rz_tgt"], rows["rb"]["t_ez_tgt"]), (1, 1, 1))

    def test_effects_and_chip_threshold(self):
        self.assertEqual(fundamentals.EFFECTS["car_out"]["RB"], 24)
        self.assertIsNone(fundamentals.EFFECTS["qb_out"]["QB"])
        chips = {pos: {k for k in fundamentals.EFFECTS if fundamentals.is_chip(k, pos)} for pos in fundamentals.POS}
        self.assertEqual(chips, {"QB": {"qb_back", "car_back", "ol_out"}, "RB": {"car_out"}, "WR": {"qb_out", "tgt_out"}, "TE": {"car_back"}})
        self.assertFalse(fundamentals.is_chip("ol_out", "TE"))  # +7% with a standard error of 4: could be chance

    def test_source_failure_carries_over(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            with patch.object(fundamentals, "load_all", side_effect=fetch.SourceError("offline")), contextlib.redirect_stdout(io.StringIO()) as stdout:
                fundamentals.run(2026, out, "https://example.test", download=live, run_utc=RUN)
            self.assertEqual(entry(out), {"status": "carried over", "rows": 1, "sourceUTC": RUN})
            self.assertEqual(json.loads((out / "fundamentals.json").read_text()), PAYLOAD)
            self.assertIn("fundamentals.json: carried over, 1 rows", stdout.getvalue())

    def test_raising_loader_removes_missing_file(self):
        injected = loaders()
        injected["pbp"] = lambda: (_ for _ in ()).throw(OSError("offline"))
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            (out / "fundamentals.json").write_text("old")
            with contextlib.redirect_stdout(io.StringIO()):
                fundamentals.run(2026, out, "https://example.test", loaders=injected, download=offline)
            self.assertEqual(entry(out), {"status": "missing", "rows": 0, "sourceUTC": None})
            self.assertFalse((out / "fundamentals.json").exists())

    def test_oversized_document_exits_one(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            with patch.object(fundamentals, "MAX_BYTES", 10), patch.object(fundamentals, "live_loaders", return_value=loaders()), \
                    patch.object(fundamentals, "build", return_value=None), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(fundamentals.main(["--season", "2026", "--out", folder]), 1)
            self.assertIn("fundamentals.json exceeds 10 bytes", stderr.getvalue())
            self.assertEqual(entry(out)["status"], "missing")

    def test_runtime_error_carries_over_then_reraises(self):
        failure = RuntimeError("fit failed")
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            with patch.object(fundamentals, "build", side_effect=failure), contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaises(RuntimeError) as caught:
                    fundamentals.run(2026, out, "https://example.test", loaders=loaders(), download=live)
            self.assertIs(caught.exception, failure)
            self.assertEqual(entry(out)["status"], "carried over")

    def test_breakout_facts(self):
        row = {"gp": 11, "tshare": 0.12, "cshare": 0.31, "snap_season": 0.5, "r_tgt_pg": 4.333333, "r_tshare": 0.15}
        facts = fundamentals.breakout_facts(row, {9: 0.4, 12: 0.66}, {9, 12, 13}, 15)
        self.assertEqual(facts, {"games": 11, "share": 0.31, "lastWeek": 13, "snaps": 0.66, "seasonSnaps": 0.5, "targets": 4.33, "targetShare": 0.15})
        # A snap share from four weeks ago is old news; a missing number stays missing.
        self.assertIsNone(fundamentals.breakout_facts(row, {11: 0.66}, {11}, 15)["snaps"])
        empty = fundamentals.breakout_facts({"gp": 1, "tshare": None, "cshare": None, "snap_season": None, "r_tgt_pg": None, "r_tshare": None}, {}, set(), 15)
        self.assertEqual(empty, {"games": 1, "share": 0.0, "lastWeek": None, "snaps": None, "seasonSnaps": None, "targets": None, "targetShare": None})

    def test_empty_document_and_key_order(self):
        doc = fundamentals.document(None, 2026, RUN)
        self.assertEqual(list(doc), ["version", "season", "week", "runUTC", "credit", "trainingRows", "base", "stats", "playRates", "rows"])
        self.assertIsNone(doc["week"])
        self.assertEqual(doc["rows"], [])
