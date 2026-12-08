import { describe, expect, it } from "vitest";
import {
  formatLinesTime,
  lineMatchup,
  parseLinesCsv,
  shouldRefreshLines,
} from "../src/domain/betting-lines";

const csv = `season,game_type,week,gameday,gametime,away_team,home_team,spread_line,total_line,ignored
2026,REG,11,2026-11-19,20:15,CLE,CIN,7,48,"quoted, field"
2026,REG,11,2026-11-22,13:00,SEA,LA,0,44,"escaped ""quote"""
2026,REG,11,2026-11-22,16:25,DAL,WAS,-4,40,
2026,REG,11,2026-11-22,13:00,CHI,GB,,42,
2026,REG,12,2026-11-26,13:00,MIN,DET,2,46,
2026,REG,12,,,BUF,NYJ,NaN,Infinity,
2026,POST,11,2026-11-22,13:00,KC,DEN,3,50,
2025,REG,11,2025-11-20,13:00,KC,DEN,3,50,
`;
const fetchedUTC = "2026-12-08T20:05:00.000Z";
const snapshot = () => parseLinesCsv(csv, 2026, fetchedUTC);

describe("betting lines", () => {
  it("parses quoted CSV, keeps only this season's regular games, and preserves missing versus zero", () => {
    const s = snapshot();
    expect(s).toMatchObject({ version: 1, season: 2026, fetchedUTC });
    expect(s.games).toHaveLength(6);
    expect(s.games[0]).toEqual({
      week: 11,
      home: "CIN",
      away: "CLE",
      spread: 7,
      total: 48,
      kickoffET: "2026-11-19 20:15",
    });
    expect(s.games[1].spread).toBe(0);
    expect(s.games[3].spread).toBeNull();
    expect(s.games[5]).toMatchObject({
      spread: null,
      total: null,
      kickoffET: null,
    });
    const requiredOnly = csv
      .split("\n")
      .map((row) => row.split(",").slice(0, 9).join(","))
      .join("\n");
    expect(parseLinesCsv(requiredOnly, 2026, fetchedUTC)).toEqual(s);
  });
  it.each([
    "season",
    "game_type",
    "week",
    "gameday",
    "gametime",
    "away_team",
    "home_team",
    "spread_line",
    "total_line",
  ])("rejects a missing %s column", (column) => {
    expect(() =>
      parseLinesCsv(csv.replace(column, "optional"), 2026, fetchedUTC),
    ).toThrow(`Betting lines file is missing ${column}.`);
  });
  it("refreshes null, another season and 61-minute snapshots, but keeps a 59-minute snapshot", () => {
    const now = Date.parse(fetchedUTC);
    expect(shouldRefreshLines(null, 2026, now)).toBe(true);
    expect(shouldRefreshLines(snapshot(), 2027, now)).toBe(true);
    expect(shouldRefreshLines(snapshot(), 2026, now + 59 * 60000)).toBe(false);
    expect(shouldRefreshLines(snapshot(), 2026, now + 61 * 60000)).toBe(true);
  });
  it("uses home and away implied points against the week average of complete lines", () => {
    expect(lineMatchup(snapshot(), 11, "CIN", "QB")).toEqual({
      team: "CIN",
      implied: 27.5,
      average: 22,
      pct: 0.25,
    });
    expect(lineMatchup(snapshot(), 11, "CLE", "WR")).toEqual({
      team: "CLE",
      implied: 20.5,
      average: 22,
      pct: 20.5 / 22 - 1,
    });
  });
  it("maps LAR and WSH and inverts the opponent's implied points for D/ST", () => {
    expect(lineMatchup(snapshot(), 11, "LAR", "K")).toMatchObject({
      team: "LA",
      implied: 22,
    });
    expect(lineMatchup(snapshot(), 11, "WSH", "XX")).toMatchObject({
      team: "WAS",
      implied: 18,
    });
    expect(lineMatchup(snapshot(), 11, "CIN", "D/ST")).toEqual({
      team: "CLE",
      implied: 20.5,
      average: 22,
      pct: -(20.5 / 22 - 1),
    });
  });
  it("returns null for a missing snapshot, game, team or line", () => {
    expect(lineMatchup(null, 11, "CIN", "QB")).toBeNull();
    expect(lineMatchup(snapshot(), 10, "CIN", "QB")).toBeNull();
    expect(lineMatchup(snapshot(), 11, "UNKNOWN", "QB")).toBeNull();
    expect(lineMatchup(snapshot(), 11, "GB", "QB")).toBeNull();
    expect(lineMatchup(snapshot(), 12, "BUF", "QB")).toBeNull();
  });
  it("formats a local hour and minute with AM or PM", () => {
    expect(formatLinesTime(fetchedUTC)).toMatch(/^\d{1,2}:\d{2} (AM|PM)$/);
  });
});
