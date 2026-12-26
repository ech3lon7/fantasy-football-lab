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
    "receiving": [("g1", 0, "REG", (90.0, 60.0, 12.0, 3.0, 1.0)), ("g1", 15, "REG", (9.0, 6.0, 14.2712, 2.5, 0.0)), ("g1", 14, "REG", (7.0, 0.0, 9.0, 3.1, None)), ("g3", 19, "POST", (5.0, 5.0, 5.0, 5.0, 5.0))],
    "rushing": [("g4", 12, "REG", (15.0, 1.07, 61.24))],
    "passing": [("g5", 0, "REG", (400.0, 2.0, 260.0, 6.0)), ("g5", 16, "REG", (31.0, float("nan"), 20.0, 5.5))],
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

    def test_keeps_regular_season_games_and_missing_values(self):
        data, entry, error = self.build(lambda stat: frame(stat, FRAMES[stat]))
        self.assertIsNone(error)
        self.assertEqual(entry, {"status": "fresh", "rows": 4, "sourceUTC": "2026-12-25T09:00:00Z"})
        self.assertEqual((data["season"], data["week"]), (2026, 16))
        self.assertEqual(data["version"], 2)
        self.assertEqual(data["receiving"], [{"gsis": "g1", "week": 14, "targets": 7.0, "catches": 0.0, "depth": 9.0, "sep": 3.1, "yacx": None}, {"gsis": "g1", "week": 15, "targets": 9.0, "catches": 6.0, "depth": 14.271, "sep": 2.5, "yacx": 0.0}])
        self.assertEqual(data["rushing"], [{"gsis": "g4", "week": 12, "att": 15.0, "ryoe": 1.07, "exp": 61.24}])
        self.assertEqual(data["passing"], [{"gsis": "g5", "week": 16, "att": 31.0, "cpoe": None, "comp": 20.0, "air": 5.5}])

    def test_before_the_first_game_the_file_is_empty(self):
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
        data, entry, error = self.build(lambda stat: frame(stat, FRAMES[stat]).drop(list(ng.STATS[stat].values())[0]))
        self.assertIsInstance(error, fetch.ShapeError)
        self.assertEqual((data, entry["status"]), (None, "missing"))


if __name__ == "__main__":
    unittest.main()
