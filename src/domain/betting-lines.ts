import { z } from "zod";

export const LINES_URL =
  "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv";
export const LINES_MAX_AGE_MS = 60 * 60 * 1000;
export const LINES_WEIGHT = 0.5;
export const LINES_CREDIT = "Betting lines and schedules: nflverse (CC-BY 4.0)";
export interface LineGame {
  week: number;
  home: string;
  away: string;
  spread: number | null;
  total: number | null;
  kickoffET: string | null;
}
export interface LinesSnapshot {
  version: 1;
  season: number;
  fetchedUTC: string;
  games: LineGame[];
}
export const linesSnapshotSchema = z.object({
  version: z.literal(1),
  season: z.number(),
  fetchedUTC: z.string(),
  games: z.array(
    z.object({
      week: z.number(),
      home: z.string(),
      away: z.string(),
      spread: z.number().nullable(),
      total: z.number().nullable(),
      kickoffET: z.string().nullable(),
    }),
  ),
});

export function parseLinesCsv(
  csv: string,
  season: number,
  fetchedUTC: string,
): LinesSnapshot {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      if (quoted && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && ch === ",") {
      row.push(field);
      field = "";
    } else if (!quoted && (ch === "\n" || ch === "\r")) {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && csv[i + 1] === "\n") i++;
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift() ?? [];
  const required = [
    "season",
    "game_type",
    "week",
    "gameday",
    "gametime",
    "away_team",
    "home_team",
    "spread_line",
    "total_line",
  ];
  for (const column of required)
    if (!header.includes(column))
      throw Error(`Betting lines file is missing ${column}.`);
  const number = (value: string) =>
    value.trim() !== "" && Number.isFinite(Number(value))
      ? Number(value)
      : null;
  const games: LineGame[] = [];
  for (const cells of rows) {
    const get = (column: string) => cells[header.indexOf(column)] ?? "";
    if (Number(get("season")) !== season || get("game_type") !== "REG")
      continue;
    games.push({
      week: Number(get("week")),
      home: get("home_team"),
      away: get("away_team"),
      spread: number(get("spread_line")),
      total: number(get("total_line")),
      kickoffET:
        get("gameday") && get("gametime")
          ? `${get("gameday")} ${get("gametime")}`
          : null,
    });
  }
  return { version: 1, season, fetchedUTC, games };
}

export function shouldRefreshLines(
  snapshot: LinesSnapshot | null,
  season: number,
  nowMs: number,
): boolean {
  return (
    snapshot === null ||
    snapshot.season !== season ||
    nowMs - Date.parse(snapshot.fetchedUTC) > LINES_MAX_AGE_MS
  );
}

export function lineMatchup(
  lines: LinesSnapshot | null,
  week: number,
  nflTeam: string,
  pos: string,
): { pct: number; team: string; implied: number; average: number } | null {
  const code = nflTeam === "LAR" ? "LA" : nflTeam === "WSH" ? "WAS" : nflTeam;
  const games = lines?.games.filter((g) => g.week === week) ?? [];
  const game = games.find((g) => g.home === code || g.away === code);
  if (!game || game.spread === null || game.total === null) return null;
  const usable = games.filter((g) => g.spread !== null && g.total !== null);
  const average =
    usable.reduce((sum, g) => sum + g.total!, 0) / (usable.length * 2);
  const team =
    pos === "D/ST" ? (game.home === code ? game.away : game.home) : code;
  const implied =
    (game.total + (team === game.home ? game.spread : -game.spread)) / 2;
  return {
    pct: (implied / average - 1) * (pos === "D/ST" ? -1 : 1),
    team,
    implied,
    average,
  };
}

export function formatLinesTime(fetchedUTC: string): string {
  return new Date(fetchedUTC).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}
