"""Build this week's kickoff weather for outdoor games (approved start-check proposal, section 6). Public data only: stadium coordinates are the only thing sent."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys

import nflreadpy as nfl
import polars as pl

from scripts.nflverse import fetch
from scripts.nflverse import forecast as fc

OUTPUT = "weather.json"
CREDIT = "Weather: Open-Meteo.com (CC-BY 4.0)"
API = "https://api.open-meteo.com/v1/forecast"
MAX_DAYS = 15  # Open-Meteo's forecast horizon
COLUMNS = ["season", "week", "game_type", "gameday", "gametime", "home_team", "away_team", "home_score", "away_score", "location", "roof"]
RETRACTABLE = {"ARI", "ATL", "DAL", "HOU", "IND"}
STADIUMS = {
    "ARI": (33.53, -112.26), "ATL": (33.76, -84.40), "BAL": (39.28, -76.62), "BUF": (42.77, -78.79), "CAR": (35.23, -80.85), "CHI": (41.86, -87.62),
    "CIN": (39.10, -84.52), "CLE": (41.51, -81.70), "DAL": (32.75, -97.09), "DEN": (39.74, -105.02), "GB": (44.50, -88.06), "HOU": (29.68, -95.41),
    "IND": (39.76, -86.16), "JAX": (30.32, -81.64), "KC": (39.05, -94.48), "MIA": (25.96, -80.24), "NE": (42.09, -71.26), "NYG": (40.81, -74.07),
    "NYJ": (40.81, -74.07), "PHI": (39.90, -75.17), "PIT": (40.45, -80.02), "SEA": (47.60, -122.33), "SF": (37.40, -121.97), "TB": (27.98, -82.50),
    "TEN": (36.17, -86.77), "WAS": (38.91, -76.86),
}


def roof_of(row):
    """outdoors, retractable (may be open) or indoors. nflverse leaves a retractable roof blank until game day."""
    roof = fetch.text(row["roof"])
    if roof == "outdoors":
        return "outdoors"
    if row["home_team"] in RETRACTABLE and row["location"] != "Neutral":
        return "indoors" if roof == "closed" else "outdoors" if roof == "open" else "retractable"
    return "outdoors" if roof == "open" else "indoors"


def utc(day, time):
    """An Eastern kickoff in UTC. Polars carries its own time zones, so no tzdata package is needed."""
    local = pl.Series([f"{day} {time}"]).str.to_datetime("%Y-%m-%d %H:%M").dt.replace_time_zone("America/New_York")
    return local.dt.convert_time_zone("UTC").dt.replace_time_zone(None)[0].replace(tzinfo=timezone.utc)


def week_games(schedules, season, run):
    """The open week and its games, with kickoff in UTC and no weather yet."""
    frame = schedules.filter((pl.col("season") == season) & (pl.col("game_type") == "REG"))
    week = fc.target_week(frame, season)
    if week is None:
        return None, []
    games = []
    for r in frame.filter(pl.col("week") == week).sort("gameday", "gametime", "home_team").iter_rows(named=True):
        kickoff = utc(r["gameday"], r["gametime"]) if r["gameday"] and r["gametime"] else None
        place = STADIUMS.get(r["home_team"]) if r["location"] != "Neutral" else None
        games.append({"home": r["home_team"], "away": r["away_team"], "kickoffUTC": fetch.iso(kickoff) if kickoff else None, "roof": roof_of(r),
                      "temp": None, "wind": None, "gust": None, "snow": None, "rain": None,
                      "place": place if kickoff and run - timedelta(hours=6) < kickoff < run + timedelta(days=MAX_DAYS) else None})
    return week, games


def add_weather(games, download):
    """Fill in the hour nearest kickoff. One request covers every outdoor or retractable stadium."""
    asked = [g for g in games if g["place"] and g["roof"] != "indoors"]
    if asked:
        days = sorted(g["kickoffUTC"][:10] for g in asked)
        last = (datetime.fromisoformat(days[-1]) + timedelta(days=1)).date().isoformat()
        places = [",".join(str(g["place"][i]) for g in asked) for i in (0, 1)]
        answer = download(f"{API}?latitude={places[0]}&longitude={places[1]}&hourly=temperature_2m,wind_speed_10m,wind_gusts_10m,snowfall,rain"
                          f"&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT&start_date={days[0]}&end_date={last}")
        answer = answer if isinstance(answer, list) else [answer]
        if len(answer) != len(asked):
            raise fetch.SourceError("Open-Meteo returned a different number of stadiums.")
        for g, place in zip(asked, answer):
            hourly = place["hourly"]
            kickoff = datetime.fromisoformat(g["kickoffUTC"].replace("Z", "+00:00"))
            hour = (kickoff + timedelta(minutes=30)).strftime("%Y-%m-%dT%H:00")
            if hour not in hourly["time"]:
                continue
            i = hourly["time"].index(hour)
            for key, name, digits in (("temp", "temperature_2m", 0), ("wind", "wind_speed_10m", 0), ("gust", "wind_gusts_10m", 0), ("snow", "snowfall", 2), ("rain", "rain", 2)):
                value = fetch.number(hourly[name][i])
                g[key] = None if value is None else round(value, digits) if digits else round(value)
    return [{k: v for k, v in g.items() if k != "place"} for g in games]


def run(season, out, live_url=None, schedules=None, download=fetch.download_json, now=None):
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
        try:
            frame = (schedules or (lambda: nfl.load_schedules([season])))().select(COLUMNS)
            week, games = week_games(frame.with_columns(pl.col("gameday", "gametime").cast(pl.Utf8)), season, now)
            games = add_weather(games, download)
        except (OSError, KeyError, ValueError, pl.exceptions.PolarsError) as error:
            raise fetch.SourceError(str(error)) from error
        payload = {"version": 1, "season": season, "week": week, "runUTC": fetch.iso(now), "credit": CREDIT, "games": games}
        entry = {"status": "fresh", "rows": len(games), "sourceUTC": fetch.iso(now)}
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
