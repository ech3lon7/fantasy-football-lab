"""Build the public, current-season nflverse data files without changing forecasts."""

import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re
import sys
from urllib.request import urlopen

import nflreadpy as nfl
import polars as pl


POSITIONS = {"QB", "RB", "WR", "TE", "K"}
FILES = ("players.json", "injuries.json", "rosters.json", "usage.json", "depth.json")
# A full season is about 2.25 MB.
MAX_BYTES = 3_000_000
REQUIRED = {
    "player IDs": ("gsis_id", "espn_id", "pfr_id", "name", "position", "team"),
    "injuries": ("season", "game_type", "team", "week", "gsis_id", "position", "full_name", "report_primary_injury", "report_status", "practice_status"),
    "weekly rosters": ("season", "week", "game_type", "team", "position", "status", "gsis_id", "espn_id", "full_name"),
    "player stats": ("player_id", "position", "season", "week", "season_type", "team", "opponent_team", "targets", "carries", "receptions", "attempts"),
    "snap counts": ("season", "game_type", "week", "pfr_player_id", "position", "team", "opponent", "offense_snaps", "offense_pct"),
    "depth charts": ("dt", "team", "player_name", "espn_id", "gsis_id", "pos_abb", "pos_rank"),
}


class ShapeError(ValueError):
    pass


class SourceError(Exception):
    pass


def require_columns(frame, dataset):
    for column in REQUIRED[dataset]:
        if column not in frame.columns:
            raise ShapeError(f"{dataset} is missing required column {column}.")


def text(value):
    if value is None or (isinstance(value, float) and not math.isfinite(value)):
        return None
    value = str(value).strip()
    return value if value and value not in {"NA", "NaN", "nan"} else None


def identifier(value):
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return str(int(value))
    return text(value)


def number(value):
    return None if value is None or not math.isfinite(float(value)) else value


def instant(value):
    if isinstance(value, str):
        if not re.match(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}", value):
            return None
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def iso(value):
    return value.isoformat().replace("+00:00", "Z")


def source_time(frame, run_utc):
    timestamps = []
    for column, dtype in frame.schema.items():
        if isinstance(dtype, pl.Datetime):
            series = frame[column]
            if dtype.time_zone:
                series = series.dt.convert_time_zone("UTC").dt.replace_time_zone(None)
            value = instant(series.max())
            if value is not None:
                timestamps.append(value)
        elif dtype == pl.String:
            for value in frame[column].drop_nulls().unique():
                parsed = instant(value)
                if parsed is not None:
                    timestamps.append(parsed)
    return iso(max(timestamps)) if timestamps else run_utc


def regular(frame, season, kind="game_type"):
    return frame.filter((pl.col("season") == season) & (pl.col(kind) == "REG") & pl.col("position").is_in(sorted(POSITIONS)))


def transform_players(frame):
    require_columns(frame, "player IDs")
    return [
        {"espn": identifier(r["espn_id"]), "gsis": identifier(r["gsis_id"]) or "", "pfr": identifier(r["pfr_id"]), "name": r["name"], "pos": "K" if r["position"] == "PK" else r["position"], "team": text(r["team"])}
        for r in frame.filter(pl.col("position").is_in(sorted(POSITIONS | {"PK"}))).select(REQUIRED["player IDs"]).iter_rows(named=True)
        if identifier(r["espn_id"])
    ]


def transform_injuries(frame, season):
    require_columns(frame, "injuries")
    return [
        {"gsis": identifier(r["gsis_id"]), "week": int(r["week"]), "team": r["team"], "report": text(r["report_status"]), "practice": text(r["practice_status"]), "injury": text(r["report_primary_injury"]) or text(r.get("practice_primary_injury"))}
        for r in regular(frame, season).select(["gsis_id", "week", "team", "report_status", "practice_status", "report_primary_injury"] + (["practice_primary_injury"] if "practice_primary_injury" in frame.columns else [])).iter_rows(named=True)
    ]


def transform_rosters(frame, season):
    require_columns(frame, "weekly rosters")
    return [
        {"gsis": identifier(r["gsis_id"]), "week": int(r["week"]), "team": r["team"], "status": r["status"]}
        for r in regular(frame, season).select("gsis_id", "week", "team", "status").iter_rows(named=True)
    ]


def transform_usage(stats, snaps, players, season):
    require_columns(stats, "player stats")
    require_columns(snaps, "snap counts")
    gsis_by_pfr = {p["pfr"]: p["gsis"] for p in players or [] if p["pfr"] and p["gsis"]}
    snap_pct = {
        (gsis_by_pfr[identifier(r["pfr_player_id"])], int(r["week"])): number(r["offense_pct"])
        for r in regular(snaps, season).select("pfr_player_id", "week", "offense_pct").iter_rows(named=True)
        if identifier(r["pfr_player_id"]) in gsis_by_pfr
    }
    return [
        {"gsis": identifier(r["player_id"]), "week": int(r["week"]), "team": r["team"], "opp": r["opponent_team"], "targets": number(r["targets"]), "carries": number(r["carries"]), "receptions": number(r["receptions"]), "snapPct": snap_pct.get((identifier(r["player_id"]), int(r["week"]))),
         # Only QBs carry pass attempts, to keep the file small.
         **({"attempts": number(r["attempts"])} if r["position"] == "QB" else {})}
        for r in regular(stats, season, "season_type").select("player_id", "position", "week", "team", "opponent_team", "targets", "carries", "receptions", "attempts").iter_rows(named=True)
    ]


def transform_depth(frame):
    require_columns(frame, "depth charts")
    rows = frame.filter((pl.col("dt") == pl.col("dt").max()) & pl.col("pos_abb").is_in(sorted(POSITIONS)))
    return {"asOf": source_time(frame.select("dt"), None), "rows": [
        {"team": r["team"], "pos": r["pos_abb"], "rank": int(r["pos_rank"]), "espn": identifier(r["espn_id"]), "gsis": identifier(r["gsis_id"]), "name": r["player_name"]}
        for r in rows.select("team", "pos_abb", "pos_rank", "espn_id", "gsis_id", "player_name").iter_rows(named=True)
    ]}


def download_json(url):
    with urlopen(url) as response:
        return json.load(response)


def carry_over(name, live_url, download):
    if live_url:
        try:
            root = live_url.rstrip("/") + "/nflverse/"
            manifest = download(root + "manifest.json")
            entry = manifest["files"][name]
            if entry["status"] != "missing":
                data = download(root + name)
                return data, {"status": "carried over", "rows": entry["rows"], "sourceUTC": entry["sourceUTC"]}
        except Exception:
            pass
    return None, {"status": "missing", "rows": 0, "sourceUTC": None}


def write_outputs(out, data, manifest):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    sizes = {}
    for name in FILES + ("manifest.json",):
        payload = manifest if name == "manifest.json" else data[name]
        path = out / name
        if payload is None:
            path.unlink(missing_ok=True)
            sizes[name] = 0
        else:
            encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
            path.write_bytes(encoded)
            sizes[name] = len(encoded)
        entry = {"status": "fresh", "rows": len(FILES)} if name == "manifest.json" else manifest["files"][name]
        print(f"{name}: {entry['status']}, {entry['rows']} rows, {sizes[name] / 1000:.2f} KB")
    total = sum(sizes.values())
    print(f"Total: {total} bytes ({total / 1000:.2f} KB)")
    if total > MAX_BYTES:
        raise ValueError(f"nflverse files exceed {MAX_BYTES} bytes ({total} bytes).")


def build(season, out, live_url=None, loaders=None, download=download_json, run_utc=None):
    run_utc = run_utc or iso(datetime.now(timezone.utc))
    loaders = loaders or {
        "player IDs": nfl.load_ff_playerids,
        "injuries": lambda: nfl.load_injuries([season]),
        "weekly rosters": lambda: nfl.load_rosters_weekly([season]),
        "player stats": lambda: nfl.load_player_stats([season], summary_level="week"),
        "snap counts": lambda: nfl.load_snap_counts([season]),
        "depth charts": lambda: nfl.load_depth_charts([season]),
    }

    def load(dataset):
        try:
            frame = loaders[dataset]()
        except Exception as error:
            raise SourceError(str(error)) from error
        if frame.is_empty():
            raise SourceError(f"{dataset} is empty.")
        require_columns(frame, dataset)
        return frame

    data = {}
    manifest = {"version": 1, "season": season, "runUTC": run_utc, "nflreadpy": "0.1.5", "files": {}}
    for name, dataset in zip(FILES, ("player IDs", "injuries", "weekly rosters", "player stats", "depth charts")):
        try:
            frame = load(dataset)
            source = source_time(frame, run_utc)
            if name == "players.json":
                result = transform_players(frame)
            elif name == "injuries.json":
                result = transform_injuries(frame, season)
            elif name == "rosters.json":
                result = transform_rosters(frame, season)
            elif name == "usage.json":
                snaps = load("snap counts")
                source = max(source, source_time(snaps, run_utc), key=lambda value: instant(value))
                result = transform_usage(frame, snaps, data["players.json"], season)
            else:
                result = transform_depth(frame)
                source = result["asOf"]
            count = len(result["rows"]) if name == "depth.json" else len(result)
            if count == 0:
                raise SourceError(f"{name} has no retained rows.")
            data[name] = result
            manifest["files"][name] = {"status": "fresh", "rows": count, "sourceUTC": source}
        except SourceError:
            data[name], manifest["files"][name] = carry_over(name, live_url, download)
    write_outputs(out, data, manifest)
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, required=True)
    parser.add_argument("--out", default="public/nflverse")
    parser.add_argument("--live-url")
    args = parser.parse_args(argv)
    try:
        build(args.season, args.out, args.live_url)
    except (ShapeError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
