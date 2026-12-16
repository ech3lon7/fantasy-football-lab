import { expect, it } from "vitest";
import type { Row } from "../src/domain/contracts";
import { leagueRecord, leagueSummary, leagueWeekLine, parseLeague, type LeagueTable } from "../src/domain/league";
import { contentHash, importWorkbook } from "../src/import/workbook";
import { fixture } from "./fixtures";
import { workbook } from "./workbook-label-parity.test";

const utc = "2026-12-15T12:00:00.000Z";
const game = (extra: Row = {}): Row => ({
  Week: 6, Stage: "Regular season", HomePoints: null, AwayPoints: null,
  DataStatus: "Scheduled", MatchupWeeks: "6", MatchupID: 60, HomeTeamID: 1,
  AwayTeamID: 2, HomeMatchupTotal: null, AwayMatchupTotal: null, SourceUTC: utc, ...extra,
});
const rules = (): Row[] => [
  ["Season", 2026], ["Number of teams", 2], ["Number of playoff teams", 2],
  ["Playoff weeks", "14–17"], ["Playoff round schedule", "14–15,16–17"],
  ["Regular-season matchups", 13], ["League ID", "private-synthetic-league-id"],
].map(([Setting, Value]) => ({ Category: "League", Setting, Value, ESPNField: "synthetic", DataStatus: "Reported", SourceUTC: utc }));
const table = (rows: Row[]): LeagueTable => ({ rows, utc });

it("imports both optional league sheets without changing source issues or saving the League ID", async () => {
  const plain = (await importWorkbook(await workbook(true))).dataset;
  const d = (await importWorkbook(await workbook(true, undefined, undefined, [
    { sheet: "Matchups", table: "LeagueMatchups", rows: [game()] },
    { sheet: "League_Settings", table: "LeagueSettings", rows: rules() },
  ]))).dataset;
  expect(d.league?.warnings.filter((x) => x.includes("not imported"))).toEqual([]);
  expect(d.league?.matchups?.[0]).toMatchObject({ homePoints: null, awayPoints: null, status: "scheduled" });
  expect(leagueWeekLine(d, "1", 6)).toBe("vs Test B · 0–0");
  expect(JSON.stringify(d)).not.toContain("private-synthetic-league-id");
  expect(d.issues).toEqual(plain.issues);
  expect(leagueSummary(d.league!)).toBe("League sheets: 1 matchups, weeks 6–6 · 6 settings");
});

const matchupCases: [string, () => LeagueTable, string][] = [
  ["missing column", () => ({ problem: "the AwayTeamID column is missing" }), "AwayTeamID column is missing"],
  ["Excel error", () => ({ problem: "the HomePoints column has an Excel error" }), "Excel error"],
  ["missing table", () => ({ problem: "the LeagueMatchups table is missing" }), "table is missing"],
  ["empty table", () => table([]), "no rows"],
  ["unknown team", () => table([game({ AwayTeamID: 999 })]), "unknown team ID"],
  ["duplicate team in week", () => table([game(), game({ MatchupID: 61 })]), "appears twice"],
  ["unknown status", () => table([game({ DataStatus: "Unknown" })]), "unknown status"],
  ["recorded points missing", () => table([game({ DataStatus: "Recorded week" })]), "recorded game without points"],
  ["incorrect round total", () => table([game({ DataStatus: "Recorded week", HomePoints: 10, AwayPoints: 9, HomeMatchupTotal: 11 })]), "points do not add up"],
  ["row limit", () => table(Array.from({ length: 1001 }, () => game())), "more than 1000 rows"],
  ["week outside range", () => table([game({ Week: 19 })]), "week number is not valid"],
  ["invalid matchup weeks", () => table([game({ MatchupWeeks: "5" })]), "invalid matchup weeks"],
  ["game without two teams", () => table([game({ AwayTeamID: null })]), "without two teams"],
  ["bye with two teams", () => table([game({ DataStatus: "Bye" })]), "invalid bye"],
  ["bye without a team", () => table([game({ DataStatus: "Bye", HomeTeamID: null, AwayTeamID: null })]), "invalid bye"],
  ["missing matchup ID", () => table([game({ MatchupID: null })]), "without an ID"],
  ["changing teams", () => table([game({ AwayTeamID: null, DataStatus: "Bye", MatchupWeeks: "6,7" }), game({ Week: 7, HomeTeamID: 2, AwayTeamID: null, DataStatus: "Bye", MatchupWeeks: "6,7" })]), "changes teams"],
  ["text too long", () => table([game({ Stage: "x".repeat(101) })]), "a value is not valid"],
  ["score unavailable", () => table([game({ DataStatus: "Score unavailable" })]), "recorded game without points"],
];
it.each(matchupCases)("skips Matchups for %s and keeps settings", async (_name, bad, reason) => {
  const d = await fixture();
  const league = parseLeague(bad(), table(rules()), d.tables, utc)!;
  expect(league.matchups).toBeNull();
  expect(league.settings).toHaveLength(6);
  expect(league.warnings).toHaveLength(1);
  expect(league.warnings[0]).toContain(reason);
});

const settingsCases: [string, () => LeagueTable, string][] = [
  ["missing column", () => ({ problem: "the Value column is missing" }), "Value column is missing"],
  ["Excel error", () => ({ problem: "the Value column has an Excel error" }), "Excel error"],
  ["wrong season", () => table(rules().map((r) => r.Setting === "Season" ? { ...r, Value: 2025 } : r)), "season is not 2026"],
  ["wrong team count", () => table(rules().map((r) => r.Setting === "Number of teams" ? { ...r, Value: 3 } : r)), "number of teams is not 2"],
  ...["Number of playoff teams", "Playoff weeks", "Playoff round schedule", "Regular-season matchups"].map((setting): [string, () => LeagueTable, string] => [
    `missing ${setting}`, () => table(rules().filter((r) => r.Setting !== setting)), `"${setting}" is missing`,
  ]),
  ["row limit", () => table(Array.from({ length: 201 }, () => rules()[0])), "more than 200 rows"],
];
it.each(settingsCases)("skips League_Settings for %s and keeps matchups", async (_name, bad, reason) => {
  const d = await fixture();
  const league = parseLeague(table([game()]), bad(), d.tables, utc)!;
  expect(league.settings).toBeNull();
  expect(league.matchups).toHaveLength(1);
  expect(league.warnings).toHaveLength(1);
  expect(league.warnings[0]).toContain(reason);
});

it("imports a provisional round without adding up its live total and blanks its points", async () => {
  const d = await fixture();
  const league = parseLeague(table([game({ DataStatus: "Provisional", HomePoints: 0, AwayPoints: 0, HomeMatchupTotal: 30, AwayMatchupTotal: 20 })]), table(rules()), d.tables, utc)!;
  expect(league.warnings).toEqual([]);
  expect(league.matchups?.[0]).toMatchObject({ status: "provisional", homePoints: null, awayPoints: null });
});

it("imports a sheet more than 24 hours apart and names both source times", async () => {
  const d = await fixture();
  const league = parseLeague(table([game()]), null, d.tables, "2026-12-13T12:00:00.000Z")!;
  expect(league.matchups).toHaveLength(1);
  expect(league.warnings).toEqual(["Matchups was refreshed 2026-12-15 12:00 UTC, but the player data 2026-12-13 12:00 UTC."]);
});

it("counts regular recorded games and ties, excluding byes, playoffs and unfinished games", async () => {
  const d = await fixture();
  const rows = [
    game({ Week: 1, MatchupWeeks: "1", MatchupID: 1, DataStatus: "Recorded week", HomePoints: 10, AwayPoints: 9 }),
    game({ Week: 2, MatchupWeeks: "2", MatchupID: 2, DataStatus: "Recorded week", HomePoints: 0, AwayPoints: 0 }),
    game({ Week: 3, MatchupWeeks: "3", MatchupID: 3, DataStatus: "Bye", AwayTeamID: null, HomePoints: 10 }),
    game({ Week: 4, MatchupWeeks: "4", MatchupID: 4, Stage: "Playoffs", DataStatus: "Recorded week", HomePoints: 9, AwayPoints: 10 }),
    game(),
  ];
  d.league = parseLeague(table(rows), null, d.tables, utc);
  expect(leagueRecord(d.league!.matchups!, "1")).toEqual({ wins: 1, losses: 0, ties: 1 });
  expect(leagueWeekLine(d, "1", 6)).toBe("vs Test B · 1–0–1");
});

it("formats regular weeks, byes, round totals and undecided pairings; absent sheets hide the line", async () => {
  const d = await fixture();
  expect(leagueWeekLine(d, "1", 6)).toBeNull();
  expect(parseLeague(null, null, d.tables, utc)).toBeUndefined();
  d.league = parseLeague(table([game()]), null, d.tables, utc);
  expect(leagueWeekLine(d, "1", 6)).toBe("vs Test B · 0–0");
  d.league = parseLeague(table([game({ DataStatus: "Bye", AwayTeamID: null })]), null, d.tables, utc);
  expect(leagueWeekLine(d, "1", 6)).toBe("Bye this week · 0–0");
  d.league = parseLeague(table([
    game({ Week: 5, MatchupWeeks: "5,6", Stage: "Playoffs", DataStatus: "Recorded week", HomePoints: 10, AwayPoints: 11, HomeMatchupTotal: 10, AwayMatchupTotal: 11 }),
    game({ MatchupWeeks: "5,6", Stage: "Playoffs", HomeMatchupTotal: 10, AwayMatchupTotal: 11 }),
  ]), null, d.tables, utc);
  expect(leagueWeekLine(d, "1", 6)).toBe("vs Test B · Playoffs, weeks 5–6 · Behind 10.0–11.0 after week 5 · 0–0");
  d.league = parseLeague(table([game({ DataStatus: "Awaiting ESPN pairing", HomeTeamID: null, AwayTeamID: null, MatchupID: null })]), null, d.tables, utc);
  expect(leagueWeekLine(d, "1", 6)).toBe("Opponent not decided yet · 0–0");
});

it("preserves the old fingerprint without league data and includes stored league points", async () => {
  const d = await fixture();
  expect(await contentHash(d.tables, d.settings)).toBe(await contentHash(d.tables, d.settings, undefined));
  const league = parseLeague(table([game({ DataStatus: "Recorded week", HomePoints: 10, AwayPoints: 9 })]), null, d.tables, utc)!;
  const before = await contentHash(d.tables, d.settings, league);
  league.matchups![0].homePoints = 11;
  expect(await contentHash(d.tables, d.settings, league)).not.toBe(before);
});
