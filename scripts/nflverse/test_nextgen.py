from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.nflverse import fetch, nextgen as ng

NOW = datetime(2026, 12, 25, 9, tzinfo=timezone.utc)


def frame(stat, rows):
    """rows: (gsis, week, season type, values in the order of STATS)."""
    columns = list(ng.STATS[stat].values())
    schema = {"season": pl.Int32, "season_type": pl.String, "week": pl.Int32, "player_gsis_id": pl.String, **{c: pl.Float64 for c in columns}}
    return pl.DataFrame([{"season": 2026, "season_type": kind, "week": week, "player_gsis_id": gsis, **dict(zip(columns, values))} for gsis, week, kind, values in rows], schema=schema)


FRAMES = {
    "receiving": [("g1", 0, "REG", (14.2712, 4.2, 1.27)), ("g1", 15, "REG", (9.0, 3.0, 0.0)), ("g2", 0, "REG", (0.0, None, -0.5)), ("g3", 0, "POST", (5.0, 5.0, 5.0))],
    "rushing": [("g4", 0, "REG", (4.95, 1.07))],
    "passing": [("g5", 0, "REG", (8.5, float("nan"), 3.3)), ("g5", 16, "REG", (8.0, 1.0, 3.0))],
}


class NextGenTest(unittest.TestCase):
    def build(self, load, live_url=None, download=None):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            (out / "manifest.json").write_text(json.dumps({"files": {}}), encoding="utf-8")
            error = None
            try:
                ng.run(2026, out, live_url, load, download or fetch.download_json, NOW)
            except Exception as raised:
                error = raised
            path = out / ng.OUTPUT
            entry = json.loads((out / "manifest.json").read_text(encoding="utf-8"))["files"][ng.OUTPUT]
            return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None, entry, error

    def test_keeps_regular_season_totals_and_missing_values(self):
        data, entry, error = self.build(lambda stat: frame(stat, FRAMES[stat]))
        self.assertIsNone(error)
        self.assertEqual(entry, {"status": "fresh", "rows": 4, "sourceUTC": "2026-12-25T09:00:00Z"})
        self.assertEqual((data["season"], data["week"]), (2026, 16))
        self.assertEqual(data["receiving"], [{"gsis": "g1", "depth": 14.271, "xyac": 4.2, "yacx": 1.27}, {"gsis": "g2", "depth": 0.0, "xyac": None, "yacx": -0.5}])
        self.assertEqual(data["rushing"], [{"gsis": "g4", "ypc": 4.95, "ryoe": 1.07}])
        self.assertEqual(data["passing"], [{"gsis": "g5", "depth": 8.5, "cpoe": None, "ttt": 3.3}])

    def test_before_the_first_totals_the_file_is_empty(self):
        data, entry, error = self.build(lambda stat: frame(stat, []))
        self.assertIsNone(error)
        self.assertEqual((entry["status"], entry["rows"], data["week"], data["receiving"]), ("fresh", 0, None, []))

    def test_a_failed_download_keeps_the_published_file(self):
        def offline(stat):
            raise OSError("offline")
        old = {"version": 1, "season": 2026}
        published = {"files": {ng.OUTPUT: {"status": "fresh", "rows": 9, "sourceUTC": "2026-12-24T09:00:00Z"}}}
        data, entry, error = self.build(offline, "https://example.test", lambda url: published if url.endswith("manifest.json") else old)
        self.assertEqual((data, entry["status"], entry["sourceUTC"], error), (old, "carried over", "2026-12-24T09:00:00Z", None))
        self.assertEqual(self.build(offline)[:2], (None, {"status": "missing", "rows": 0, "sourceUTC": None}))

    def test_a_missing_column_is_an_error(self):
        data, entry, error = self.build(lambda stat: frame(stat, FRAMES[stat]).drop(ng.STATS[stat]["depth"] if "depth" in ng.STATS[stat] else ng.STATS[stat]["ypc"]))
        self.assertIsInstance(error, fetch.ShapeError)
        self.assertEqual((data, entry["status"]), (None, "missing"))


if __name__ == "__main__":
    unittest.main()
