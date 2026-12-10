import contextlib
import io
import json
from pathlib import Path
import tempfile
from unittest.mock import patch

import polars as pl

from scripts.nflverse import fetch, forecast
from scripts.nflverse.test_fetch import TimedTestCase

RUN = "2026-12-09T09:00:00Z"
PAYLOAD = {"version": 1, "week": 14, "rows": [{"gsis": "g1"}]}


def manifest(out):
    (out / "manifest.json").write_text(json.dumps({"files": {}}), encoding="utf-8")


def entry(out):
    return json.loads((out / "manifest.json").read_text(encoding="utf-8"))["files"]["forecast.json"]


def loaders():
    return {name: lambda: pl.DataFrame({"stub": [1]}) for name in forecast.COLUMNS}


def offline(_url):
    raise OSError("offline")


def live(url):
    if url.endswith("manifest.json"):
        return {"files": {"forecast.json": {"status": "fresh", "rows": 1, "sourceUTC": RUN}}}
    return PAYLOAD


class ForecastTests(TimedTestCase):
    def test_target_week(self):
        for weeks, scores, expected in [([4, 3, 2], [None, None, 10], 3), ([2, 3], [10, 20], None), ([1], [None], None), ([18], [None], None)]:
            with self.subTest(weeks=weeks):
                sch = pl.DataFrame({"season": [2026] * len(weeks), "game_type": ["REG"] * len(weeks), "week": weeks, "home_score": scores})
                self.assertEqual(forecast.target_week(sch, 2026), expected)

    def test_calibration_boundaries(self):
        self.assertEqual([forecast.calibration_factor("QB", x) for x in (7.99, 8.0, 13.99, 14.0)], [0.709, 1.134, 1.134, 1.001])

    def test_depth_moves(self):
        cases = [(1, 2, "promoted to starter"), (2, 1, "demoted from starter"), (3, 2, "moved down"), (2, 3, "moved up"),
                 (None, 2, "off chart"), (2, None, "new on chart"), (1, 1, "unchanged"), (None, None, "no depth data")]
        for now, before, expected in cases:
            with self.subTest(now=now, before=before):
                self.assertEqual(forecast.classify_move(now, before), expected)

    def test_expected_qb_rank_and_gsis_tie_break(self):
        self.assertEqual(forecast.expected_qb([("g3", 2), ("g2", 1), ("g1", 1)], None, set(), set()), ("g1", "expected"))

    def test_expected_qb_skips_out_and_doubtful(self):
        for unavailable in ("out-qb", "doubtful-qb"):
            with self.subTest(unavailable=unavailable):
                self.assertEqual(forecast.expected_qb([(unavailable, 1), ("g2", 2)], unavailable, {unavailable}, set()), ("g2", "expected"))
        self.assertEqual(forecast.expected_qb([("g1", 1)], "g1", {"g1"}, set()), (None, "none"))

    def test_expected_qb_status_and_previous_starter(self):
        cases = [([("g1", 1)], "g1", set(), set(), ("g1", "expected")),
                 ([("g2", 1)], "g1", set(), set(), ("g2", "unconfirmed")),
                 ([("g2", 1)], "g1", {"g1"}, set(), ("g2", "expected")),
                 ([("g2", 1)], "g1", set(), {"g1"}, ("g2", "expected")),
                 (None, "g1", set(), set(), ("g1", "previous starter")),
                 (None, None, set(), set(), (None, "none"))]
        for ranks, previous, out, reserve, expected in cases:
            with self.subTest(ranks=ranks, previous=previous, out=out, reserve=reserve):
                self.assertEqual(forecast.expected_qb(ranks, previous, out, reserve), expected)

    def test_source_failure_carries_over(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            with patch.object(forecast, "load_all", side_effect=fetch.SourceError("offline")), contextlib.redirect_stdout(io.StringIO()) as stdout:
                forecast.run(2026, out, "https://example.test", download=live, run_utc=RUN)
            self.assertEqual(entry(out), {"status": "carried over", "rows": 1, "sourceUTC": RUN})
            self.assertEqual(json.loads((out / "forecast.json").read_text()), PAYLOAD)
            self.assertIn("forecast.json: carried over, 1 rows", stdout.getvalue())

    def test_raising_loader_is_source_error_and_removes_missing_file(self):
        injected = loaders()
        injected["player_stats"] = lambda: (_ for _ in ()).throw(OSError("offline"))
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            (out / "forecast.json").write_text("old")
            with contextlib.redirect_stdout(io.StringIO()):
                forecast.run(2026, out, "https://example.test", loaders=injected, download=offline)
            self.assertEqual(entry(out), {"status": "missing", "rows": 0, "sourceUTC": None})
            self.assertFalse((out / "forecast.json").exists())

    def test_missing_column_is_shape_error_and_main_carries_over_before_exit_one(self):
        injected = loaders()
        injected["player_stats"] = lambda: forecast.normalize("player_stats", pl.DataFrame({"wrong": [1]}))
        with self.assertRaisesRegex(fetch.ShapeError, "player_stats is missing a required column"):
            forecast.load_all(injected)
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            with patch.object(forecast, "live_loaders", return_value=injected), patch.object(fetch, "carry_over", return_value=(PAYLOAD, {"status": "carried over", "rows": 1, "sourceUTC": RUN})), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(forecast.main(["--season", "2026", "--out", folder]), 1)
            self.assertEqual(entry(out)["status"], "carried over")
            self.assertEqual(json.loads((out / "forecast.json").read_text()), PAYLOAD)

    def test_missing_manifest_exits_one_before_carry_over(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(fetch, "carry_over") as carry, contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(forecast.main(["--season", "2026", "--out", folder]), 1)
            self.assertIn("Run fetch.py first: manifest.json is missing.", stderr.getvalue())
            carry.assert_not_called()

    def test_oversized_document_exits_one_and_records_missing_without_file(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            (out / "forecast.json").write_text("old")
            with patch.object(forecast, "MAX_FORECAST_BYTES", 10), patch.object(forecast, "live_loaders", return_value=loaders()), patch.object(forecast, "build", return_value=None), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(forecast.main(["--season", "2026", "--out", folder]), 1)
            self.assertIn("forecast.json exceeds 10 bytes", stderr.getvalue())
            self.assertEqual(entry(out)["status"], "missing")
            self.assertFalse((out / "forecast.json").exists())

    def test_runtime_error_carries_over_then_reraises_original_exception(self):
        failure = RuntimeError("training failed")
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            manifest(out)
            with patch.object(forecast, "build", side_effect=failure), contextlib.redirect_stdout(io.StringIO()) as stdout:
                with self.assertRaises(RuntimeError) as caught:
                    forecast.run(2026, out, "https://example.test", loaders=loaders(), download=live)
            self.assertIs(caught.exception, failure)
            self.assertEqual(entry(out)["status"], "carried over")
            self.assertEqual(json.loads((out / "forecast.json").read_text()), PAYLOAD)
            self.assertIn("forecast.json: carried over", stdout.getvalue())

    def test_empty_document_and_key_order(self):
        doc = forecast.document(None, 2026, RUN)
        self.assertEqual(list(doc), ["version", "season", "week", "runUTC", "lightgbm", "trainingRows", "calibration", "depthMultipliers", "credit", "teams", "rows"])
        self.assertIsNone(doc["week"])
        self.assertEqual(doc["rows"], [])
        self.assertEqual(doc["trainingRows"], 0)
