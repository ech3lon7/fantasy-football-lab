"""Build the season's Next Gen Stats for the player card's one-line brief. Display only: no forecast reads this file."""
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
    "receiving": {"depth": "avg_intended_air_yards", "xyac": "avg_expected_yac", "yacx": "avg_yac_above_expectation"},
    "rushing": {"ypc": "avg_rush_yards", "ryoe": "rush_yards_over_expected_per_att"},
    "passing": {"depth": "avg_intended_air_yards", "cpoe": "completion_percentage_above_expectation", "ttt": "avg_time_to_throw"},
}
KEYS = ["season", "season_type", "week", "player_gsis_id"]


def season_rows(frame, stat, season):
    """Each player's regular-season totals (week 0), and the last week they include. A missing value stays null."""
    for column in KEYS + list(STATS[stat].values()):
        if column not in frame.columns:
            raise fetch.ShapeError(f"Next Gen Stats {stat} is missing required column {column}.")
    frame = frame.filter((pl.col("season") == season) & (pl.col("season_type") == "REG"))
    totals = frame.filter((pl.col("week") == 0) & pl.col("player_gsis_id").is_not_null()).unique("player_gsis_id", keep="first").sort("player_gsis_id")
    rows = []
    for r in totals.iter_rows(named=True):
        values = {key: fetch.number(r[column]) for key, column in STATS[stat].items()}
        rows.append({"gsis": r["player_gsis_id"], **{key: None if value is None else round(value, 3) for key, value in values.items()}})
    return rows, frame["week"].max() or None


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
            data[stat], week = season_rows(frame, stat, season)
            weeks.append(week or 0)
        payload = {"version": 1, "season": season, "week": max(weeks) or None, "runUTC": fetch.iso(now), "credit": CREDIT, **data}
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
