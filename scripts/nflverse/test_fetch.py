import contextlib
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import polars as pl

from scripts.nflverse import fetch


RUN = "2026-12-08T20:00:00Z"


class TimedTestCase(unittest.TestCase):
    """Each test has a 10-second limit and must retain 50% local headroom."""

    def setUp(self):
        self.started = time.perf_counter()

    def tearDown(self):
        elapsed = time.perf_counter() - self.started
        print(f"{self.id()}: {elapsed:.6f} s", file=sys.stderr)
        self.assertLessEqual(elapsed, 10.0 if os.environ.get("CI") else 5.0,
                             "Test exceeds its 10-second limit." if os.environ.get("CI") else "Test exceeds 50% of its 10-second limit.")


def fixtures():
    return {
        "player IDs": pl.DataFrame([
            {"gsis_id": "g1", "espn_id": "101", "pfr_id": "p1", "name": "First Player", "position": "WR", "team": "CIN"},
            {"gsis_id": "g2", "espn_id": "102", "pfr_id": None, "name": "Second Player", "position": "RB", "team": None},
            {"gsis_id": "g3", "espn_id": "", "pfr_id": "p3", "name": "No ESPN", "position": "QB", "team": "CIN"},
            {"gsis_id": "g4", "espn_id": "104", "pfr_id": "p4", "name": "Defender", "position": "CB", "team": "CIN"},
        ]),
        "injuries": pl.DataFrame([
            {"season": 2026, "game_type": "REG", "team": "CIN", "week": 11, "gsis_id": "g1", "position": "WR", "full_name": "First Player", "report_primary_injury": None, "practice_primary_injury": "Ankle", "report_status": "Questionable", "practice_status": "Limited"},
            {"season": 2026, "game_type": "POST", "team": "CIN", "week": 20, "gsis_id": "g1", "position": "WR", "full_name": "First Player", "report_primary_injury": "Knee", "practice_primary_injury": None, "report_status": None, "practice_status": None},
            {"season": 2025, "game_type": "REG", "team": "CIN", "week": 11, "gsis_id": "g1", "position": "WR", "full_name": "First Player", "report_primary_injury": None, "practice_primary_injury": None, "report_status": None, "practice_status": None},
            {"season": 2026, "game_type": "REG", "team": "CIN", "week": 11, "gsis_id": "g4", "position": "CB", "full_name": "Defender", "report_primary_injury": None, "practice_primary_injury": None, "report_status": None, "practice_status": None},
        ]),
        "weekly rosters": pl.DataFrame([
            {"season": 2026, "week": 11, "game_type": "REG", "team": "CIN", "position": "WR", "status": "ACT", "gsis_id": "g1", "espn_id": "101", "full_name": "First Player"},
            {"season": 2026, "week": 11, "game_type": "REG", "team": "CIN", "position": "CB", "status": "RES", "gsis_id": "g4", "espn_id": "104", "full_name": "Defender"},
            {"season": 2026, "week": 20, "game_type": "POST", "team": "CIN", "position": "WR", "status": "ACT", "gsis_id": "g1", "espn_id": "101", "full_name": "First Player"},
        ]),
        "player stats": pl.DataFrame([
            {"player_id": "g1", "position": "WR", "season": 2026, "week": 11, "season_type": "REG", "team": "CIN", "opponent_team": "CLE", "targets": 7, "carries": 0, "receptions": 5, "attempts": 0},
            {"player_id": "g2", "position": "RB", "season": 2026, "week": 11, "season_type": "REG", "team": "CIN", "opponent_team": "CLE", "targets": 0, "carries": 12, "receptions": 0, "attempts": 0},
            {"player_id": "g1", "position": "WR", "season": 2026, "week": 20, "season_type": "POST", "team": "CIN", "opponent_team": "CLE", "targets": 8, "carries": 0, "receptions": 5, "attempts": 0},
            {"player_id": "g4", "position": "CB", "season": 2026, "week": 11, "season_type": "REG", "team": "CIN", "opponent_team": "CLE", "targets": 0, "carries": 0, "receptions": 0, "attempts": 0},
            {"player_id": "g3", "position": "QB", "season": 2026, "week": 11, "season_type": "REG", "team": "CIN", "opponent_team": "CLE", "targets": 0, "carries": 4, "receptions": 0, "attempts": 31},
        ]),
        "snap counts": pl.DataFrame([
            {"season": 2026, "game_type": "REG", "week": 11, "pfr_player_id": "p1", "position": "WR", "team": "CIN", "opponent": "CLE", "offense_snaps": 40, "offense_pct": 0.8},
            {"season": 2026, "game_type": "REG", "week": 10, "pfr_player_id": "p1", "position": "WR", "team": "CIN", "opponent": "CLE", "offense_snaps": 10, "offense_pct": 0.2},
            {"season": 2026, "game_type": "POST", "week": 11, "pfr_player_id": "p1", "position": "WR", "team": "CIN", "opponent": "CLE", "offense_snaps": 1, "offense_pct": 0.1},
        ]),
        "depth charts": pl.DataFrame([
            {"dt": "2026-12-07T07:00:00Z", "team": "CIN", "player_name": "Old Player", "espn_id": "105", "gsis_id": "g5", "pos_abb": "WR", "pos_rank": 2},
            {"dt": "2026-12-08T07:00:00Z", "team": "CIN", "player_name": "First Player", "espn_id": "101", "gsis_id": "g1", "pos_abb": "WR", "pos_rank": 1},
            {"dt": "2026-12-08T07:00:00Z", "team": "CIN", "player_name": "Defender", "espn_id": None, "gsis_id": "g4", "pos_abb": "CB", "pos_rank": 1},
        ]),
    }


def loaders(frames):
    return {name: lambda frame=frame: frame for name, frame in frames.items()}


class FetchTests(TimedTestCase):
    def test_players_maps_pk_to_k_without_expanding_other_position_filters(self):
        frame = pl.DataFrame([{"gsis_id": "gk", "espn_id": "106", "pfr_id": "pk", "name": "Test Kicker", "position": "PK", "team": "CIN"}])
        self.assertEqual(fetch.transform_players(frame), [{"espn": "106", "gsis": "gk", "pfr": "pk", "name": "Test Kicker", "pos": "K", "team": "CIN"}])
        rosters = fixtures()["weekly rosters"].with_columns(pl.lit("PK").alias("position"))
        self.assertEqual(fetch.transform_rosters(rosters, 2026), [])

    def test_shapes_filters_and_nullable_values(self):
        frames = fixtures()
        players = fetch.transform_players(frames["player IDs"])
        self.assertEqual(players, [
            {"espn": "101", "gsis": "g1", "pfr": "p1", "name": "First Player", "pos": "WR", "team": "CIN"},
            {"espn": "102", "gsis": "g2", "pfr": None, "name": "Second Player", "pos": "RB", "team": None},
        ])
        self.assertEqual(fetch.transform_injuries(frames["injuries"], 2026), [{"gsis": "g1", "week": 11, "team": "CIN", "report": "Questionable", "practice": "Limited", "injury": "Ankle"}])
        self.assertEqual(fetch.transform_rosters(frames["weekly rosters"], 2026), [{"gsis": "g1", "week": 11, "team": "CIN", "status": "ACT"}])

    def test_usage_left_joins_snap_counts_through_pfr_and_week(self):
        frames = fixtures()
        result = fetch.transform_usage(frames["player stats"], frames["snap counts"], fetch.transform_players(frames["player IDs"]), 2026)
        self.assertEqual(result, [
            {"gsis": "g1", "week": 11, "team": "CIN", "opp": "CLE", "targets": 7, "carries": 0, "receptions": 5, "snapPct": 0.8},
            {"gsis": "g2", "week": 11, "team": "CIN", "opp": "CLE", "targets": 0, "carries": 12, "receptions": 0, "snapPct": None},
            {"gsis": "g3", "week": 11, "team": "CIN", "opp": "CLE", "targets": 0, "carries": 4, "receptions": 0, "snapPct": None, "attempts": 31},
        ])

    def test_depth_keeps_only_latest_snapshot_and_fantasy_positions(self):
        self.assertEqual(fetch.transform_depth(fixtures()["depth charts"]), {"asOf": "2026-12-08T07:00:00Z", "rows": [{"team": "CIN", "pos": "WR", "rank": 1, "espn": "101", "gsis": "g1", "name": "First Player"}]})

    def test_source_time_uses_newest_timestamp_or_run_time(self):
        self.assertEqual(fetch.source_time(fixtures()["depth charts"], RUN), "2026-12-08T07:00:00Z")
        self.assertEqual(fetch.source_time(fixtures()["player stats"], RUN), RUN)
        frame = pl.DataFrame({"updated": [datetime(2026, 12, 6, tzinfo=timezone.utc), datetime(2026, 12, 7, tzinfo=timezone.utc)]})
        self.assertEqual(fetch.source_time(frame, RUN), "2026-12-07T00:00:00Z")

    def test_build_writes_compact_six_files_and_five_manifest_entries(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()) as output:
            manifest = fetch.build(2026, directory, loaders=loaders(fixtures()), run_utc=RUN)
            self.assertEqual(set(manifest["files"]), set(fetch.FILES))
            self.assertEqual(manifest["files"]["players.json"], {"status": "fresh", "rows": 2, "sourceUTC": RUN})
            self.assertEqual(manifest["files"]["depth.json"]["sourceUTC"], "2026-12-08T07:00:00Z")
            self.assertEqual(len(list(Path(directory).iterdir())), 6)
            self.assertIn("manifest.json: fresh, 5 rows,", output.getvalue())
            raw = Path(directory, "players.json").read_text(encoding="utf-8")
            self.assertNotIn('", "', raw)
            self.assertNotIn('": ', raw)
            self.assertEqual(len(json.loads(raw)), 2)

    def test_missing_columns_exit_nonzero_and_name_dataset_and_column(self):
        frames = fixtures()
        frames["weekly rosters"] = frames["weekly rosters"].drop("status")
        patched = {
            "load_ff_playerids": lambda: frames["player IDs"],
            "load_injuries": lambda _: frames["injuries"],
            "load_rosters_weekly": lambda _: frames["weekly rosters"],
        }
        with tempfile.TemporaryDirectory() as directory, patch.multiple(fetch.nfl, **patched), contextlib.redirect_stderr(io.StringIO()) as error:
            self.assertEqual(fetch.main(["--season", "2026", "--out", directory]), 1)
            self.assertIn("weekly rosters", error.getvalue())
            self.assertIn("status", error.getvalue())

    def test_size_limit_exit_includes_manifest_and_prints_every_file_size(self):
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()) as output:
            data = {name: [] for name in fetch.FILES}
            data["players.json"] = ["x" * (fetch.MAX_BYTES - 100)]
            manifest = {"files": {name: {"status": "fresh", "rows": 0, "sourceUTC": RUN} for name in fetch.FILES}}
            with self.assertRaisesRegex(ValueError, "exceed 3000000 bytes"):
                fetch.write_outputs(directory, data, manifest)
            self.assertLess(Path(directory, "players.json").stat().st_size, fetch.MAX_BYTES)
            self.assertGreater(sum(p.stat().st_size for p in Path(directory).iterdir()), fetch.MAX_BYTES)
            for name in fetch.FILES + ("manifest.json",):
                self.assertIn(name + ":", output.getvalue())
        with patch.object(fetch, "build", side_effect=ValueError("nflverse files exceed 3000000 bytes")), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(fetch.main(["--season", "2026"]), 1)

    def test_download_failure_carries_live_copy_then_missing_when_fallback_fails(self):
        source_loaders = loaders(fixtures())
        source_loaders["injuries"] = lambda: (_ for _ in ()).throw(OSError("offline"))
        live = {"files": {"injuries.json": {"status": "fresh", "rows": 1, "sourceUTC": "2026-12-07T07:00:00Z"}}}
        payload = [{"gsis": "g1", "week": 11, "team": "CIN", "report": None, "practice": None, "injury": None}]
        def download(url):
            return live if url.endswith("manifest.json") else payload
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            manifest = fetch.build(2026, directory, "https://example.test/app/", source_loaders, download, RUN)
            self.assertEqual(manifest["files"]["injuries.json"], {"status": "carried over", "rows": 1, "sourceUTC": "2026-12-07T07:00:00Z"})
            self.assertEqual(json.loads(Path(directory, "injuries.json").read_text()), payload)
            def failed_download(_):
                raise OSError("also offline")
            manifest = fetch.build(2026, directory, "https://example.test/app/", source_loaders, failed_download, RUN)
            self.assertEqual(manifest["files"]["injuries.json"], {"status": "missing", "rows": 0, "sourceUTC": None})
            self.assertFalse(Path(directory, "injuries.json").exists())

    def test_empty_source_is_missing_without_a_live_url(self):
        frames = fixtures()
        frames["injuries"] = frames["injuries"].head(0)
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()):
            manifest = fetch.build(2026, directory, loaders=loaders(frames), run_utc=RUN)
            self.assertEqual(manifest["files"]["injuries.json"], {"status": "missing", "rows": 0, "sourceUTC": None})


if __name__ == "__main__":
    unittest.main()
