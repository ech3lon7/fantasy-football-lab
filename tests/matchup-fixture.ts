import type { League, LeagueMatchup } from "../src/domain/contracts";
import type { NflverseData } from "../src/storage/nflverse-data";
import { fromTables } from "../src/import/workbook";
import { formationFixture } from "./fixtures";

export const matchup = (edit: Partial<LeagueMatchup> = {}): LeagueMatchup => ({
  week: 10, stage: "Regular season", matchupId: 1, weeks: [10], homeId: "1", awayId: "2", homePoints: null, awayPoints: null, status: "scheduled", ...edit,
});
export const leagueOf = (matchups: LeagueMatchup[]): League => ({ matchups, matchupsUTC: null, settings: null, settingsUTC: null, warnings: [] });

// The formation league in Week 10, Test A against Test B, with enough free-agent games at every position for score ratios.
export async function matchupFixture(matchups: LeagueMatchup[] = [matchup()]) {
  const d = await formationFixture();
  const { ModelPlayers: players, ModelHistory: history } = d.tables;
  ["QB", "RB", "WR", "TE", "K", "D/ST"].forEach((pos, i) => {
    const source = players.find((p) => p.Position === pos)!;
    for (let j = 0; j < 6; j++) {
      const PlayerID = 2000 + i * 10 + j;
      players.push({ ...source, PlayerID, Player: `Free ${pos} ${j}`, OnTeamID: 0 });
      for (let week = 1; week <= 9; week++)
        history.push({ ...history[0], PlayerID, Week: week, Points: 10 + ((week * 7 + j * 3) % 9) - 4 });
    }
  });
  return fromTables(d.tables, d.settings, leagueOf(matchups));
}

const contrib = { base: 10, history: 3, usage: 1.2, lines: -0.6, qb: 0.4, other: 0.1 };
// A nightly forecast of `model` points for each listed player, on one team whose quarterback is unconfirmed.
export function forecastData(ids: string[], model: number, week = 10, runUTC = new Date().toISOString()): NflverseData {
  const fresh = { status: "fresh" as const, rows: 1, sourceUTC: runUTC };
  return {
    manifest: { version: 1, season: 2026, runUTC, nflreadpy: "0.1.5", files: {
      "players.json": fresh, "injuries.json": fresh, "rosters.json": fresh, "usage.json": fresh, "depth.json": fresh, "forecast.json": fresh } },
    players: [], injuries: [], rosters: [], usage: [], depth: { asOf: runUTC, rows: [] },
    forecast: {
      version: 1, season: 2026, week, runUTC, lightgbm: "4.7.0", trainingRows: 1, calibration: {}, depthMultipliers: {}, credit: "Synthetic",
      teams: [{ team: "MNE", expectedQB: null, previousQB: null, qbStatus: "unconfirmed" }],
      rows: ids.map((espn) => ({
        gsis: `g${espn}`, espn, name: null, pos: espn === "1" ? "QB" as const : "RB" as const, team: "MNE", opp: "SOFT", report: null, raw: model,
        calibration: 1, depthMove: "promoted to starter" as const, depthMultiplier: 1.07, model, contrib,
      })),
    },
  };
}
