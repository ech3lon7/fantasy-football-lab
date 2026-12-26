"""Build the season's Next Gen Stats by game, for the reasons on the player card. Display only: no forecast reads this file."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

import nflreadpy as nfl
import polars as pl

from scripts.nflverse import fetch

OUTPUT = "nextgen.json"
CREDIT = "NFL Next Gen Stats, from nflverse"
STATS = {
    "receiving": {"targets": "targets", "catches": "receptions", "depth": "avg_intended_air_yards", "sep": "avg_separation", "yacx": "avg_yac_above_expectation"},
    "rushing": {"att": "rush_attempts", "ryoe": "rush_yards_over_expected_per_att", "exp": "expected_rush_yards"},
    "passing": {"att": "attempts", "cpoe": "completion_percentage_above_expectation", "comp": "completions", "air": "avg_completed_air_yards"},
}
KEYS = ["season", "season_type", "week", "player_gsis_id"]


def game_rows(frame, stat, season):
    """Each player's tracked regular-season games, and the last week. Week 0 holds season totals and is left out. A missing value stays null."""
    for column in KEYS + list(STATS[stat].values()):
        if column not in frame.columns:
            raise fetch.ShapeError(f"Next Gen Stats {stat} is missing required column {column}.")
    keep = (pl.col("season") == season) & (pl.col("season_type") == "REG") & (pl.col("week") > 0) & pl.col("player_gsis_id").is_not_null()
    games = frame.filter(keep).unique(["player_gsis_id", "week"], keep="first").sort("player_gsis_id", "week")
    rows = []
    for r in games.iter_rows(named=True):
        values = {key: fetch.number(r[column]) for key, column in STATS[stat].items()}
        rows.append({"gsis": r["player_gsis_id"], "week": r["week"], **{key: None if value is None else round(value, 3) for key, value in values.items()}})
    return rows, games["week"].max()


def run(season, out, live_url=None, load=None, download=fetch.download_json, now=None):
    now = now or datetime.now(timezone.utc)
    out = Path(out)
    manifest_path = out / "manifest.json"
    if not manifest_path.exists():
        raise fetch.ShapeError("Run fetch.py first: manifest.json is missing.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    options = dict(ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    path = out / OUTPUT
    failure = None
    try:
        data, weeks = {}, []
        for stat in STATS:
            try:
                frame = (load or (lambda kind: nfl.load_nextgen_stats([season], stat_type=kind)))(stat)
            except Exception as error:
                raise fetch.SourceError(str(error)) from error
            data[stat], week = game_rows(frame, stat, season)
            weeks.append(week or 0)
        payload = {"version": 2, "season": season, "week": max(weeks) or None, "runUTC": fetch.iso(now), "credit": CREDIT, **data}
        entry = {"status": "fresh", "rows": sum(len(rows) for rows in data.values()), "sourceUTC": fetch.iso(now)}
    except Exception as error:
        failure = error
        payload, entry = fetch.carry_over(OUTPUT, live_url, download)
    if payload is None:
        path.unlink(missing_ok=True)
    else:
        path.write_text(json.dumps(payload, **options), encoding="utf-8")
    manifest["files"][OUTPUT] = entry
    manifest_path.write_text(json.dumps(manifest, **options), encoding="utf-8")
    print(f"{OUTPUT}: {entry['status']}, {entry['rows']} rows" + (f" ({failure})" if failure else ""))
    if failure is not None and not isinstance(failure, fetch.SourceError):
        raise failure


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, required=True)
    parser.add_argument("--out", default="public/nflverse")
    parser.add_argument("--live-url")
    args = parser.parse_args(argv)
    try:
        run(args.season, args.out, args.live_url)
    except fetch.ShapeError as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
