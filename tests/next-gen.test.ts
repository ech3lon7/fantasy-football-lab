import { expect, it } from "vitest";
import { nextGenLine, nextGenStats, usualCatches, type NextGenStats, type PassingGame, type ReceivingGame, type RushingGame } from "../src/domain/view/next-gen";
import type { Model, Player } from "../src/domain/valuation";
import type { NflverseData } from "../src/storage/nflverse-data";

// A player who has played weeks 1 to `weeks`, and what the card says about him. The workbook's current week is 17.
function line(pos: string, form: "hot" | "cold" | "steady", stats: NextGenStats | null, weeks = 10) {
  const p = { id: "1", pos, owner: "1", recent: { hot: 20, cold: 10, steady: 15 }[form], blendedExpected: 15 } as unknown as Player;
  const ModelHistory = Array.from({ length: weeks }, (_, i) => ({ PlayerID: "1", HistoryStatus: "Valid", Games: 1, Season: 2026, Week: i + 1, Points: 10 }));
  const m = { dataset: { tables: { ModelContext: [{ Season: 2026, CurrentWeek: 17 }], ModelHistory } } } as unknown as Model;
  return nextGenLine(m, p, stats && new Map([["1", stats]]));
}
// Weeks 1 to 10: the same number until his last three games.
const games = <T,>(make: (value: number, week: number) => T, before: number, last: number) => Array.from({ length: 10 }, (_, i) => make(i < 7 ? before : last, i + 1));
const run = (ryoe: number, week: number): RushingGame => ({ week, att: 15, ryoe, exp: 60 });
const load = (exp: number, week: number): RushingGame => ({ week, att: 15, ryoe: 0, exp });
const pass = (cpoe: number, week: number): PassingGame => ({ week, att: 30, cpoe, comp: 20, air: 6 });
const air = (yards: number, week: number): PassingGame => ({ week, att: 30, cpoe: 0, comp: 20, air: yards });
// Ten targets, all numbers usual except the one that is named.
const target = (over: Partial<ReceivingGame>, week: number): ReceivingGame => ({ week, targets: 10, catches: usualCatches(10, 3) / 10, depth: 10, sep: 3, yacx: 0, ...over });
const words = (result: ReturnType<typeof line>) => result?.rows.map((r) => `${r.name}: ${r.text}, ${r.change}`);

it("reads each player's games and needs the workbook's season", () => {
  const nextGen = { version: 2, season: 2026, week: 16, runUTC: "", credit: "", receiving: [], rushing: [{ gsis: "a", ...run(1, 1) }, { gsis: "a", ...run(2, 2) }, { gsis: "x", ...run(1, 1) }], passing: [] };
  const data = { nextGen, players: [{ espn: "1", gsis: "a" }] } as unknown as NflverseData;
  expect([...nextGenStats(data, 2026)!]).toEqual([["1", { rushing: [run(1, 1), run(2, 2)] }]]);
  expect(nextGenStats(data, 2025)).toBeNull();
  expect(nextGenStats({ ...data, nextGen: undefined }, 2026)).toBeNull();
  expect(nextGenStats(null, 2026)).toBeNull();
});

it("names each reason, his last three games and his season", () => {
  expect(words(line("RB", "hot", { rushing: games(run, -1, 2) }))).toEqual(["Running: 2.0 yards a carry over expected, up from 0.1 under"]);
  expect(words(line("RB", "cold", { rushing: games(run, 2, -1) }))).toEqual(["Running: 1.0 yards a carry under expected, down from 1.1 over"]);
  expect(words(line("RB", "cold", { rushing: games(load, 60, 30) }))).toEqual(["Workload: 30 expected rushing yards a game, down from 51"]);
  expect(words(line("QB", "hot", { passing: games(pass, -4, 6) }))).toEqual(["Accuracy: 6.0 more completions per 100 passes than expected, up from 1.0 fewer"]);
  expect(words(line("QB", "cold", { passing: games(pass, 10, 0) }))).toEqual(["Accuracy: as many completions per 100 passes as expected, down from 7.0 more"]);
  expect(words(line("QB", "hot", { passing: games(air, 5, 8) }))).toEqual(["Depth: completions travel 8.0 yards in the air, up from 5.9"]);
  expect(words(line("WR", "hot", { receiving: games((depth, week) => target({ depth, catches: usualCatches(depth, 3) / 10 }, week), 6, 13) }))).toEqual(["Downfield: 130 air yards a game, up from 81"]);
  const after = (total: number, week: number) => target({ yacx: total / (usualCatches(10, 3) / 10) }, week);
  expect(words(line("WR", "hot", { receiving: games(after, -10, 20) }))).toEqual(["After the catch: 20 extra yards a game, up from 1 under"]);
  expect(words(line("TE", "cold", { receiving: games(after, 5, -10) }))).toEqual(["After the catch: 10 yards a game under expected, down from 1 extra"]);
});

it("shows the strongest reason first, and only the ones that match his scoring", () => {
  // Better at catching and after the catch, but fewer yards in the air.
  const mixed = { receiving: games((good, week) => target({ catches: usualCatches(good ? 6 : 12, 3) / 10 + good, depth: good ? 6 : 12, yacx: good }, week), 0, 2) };
  expect(line("WR", "hot", mixed)!.rows.map((r) => r.reason)).toEqual(["catching", "after"]);
  expect(line("WR", "cold", mixed)!.rows.map((r) => r.reason)).toEqual(["downfield"]);
  const all = { receiving: games((good, week) => target({ catches: usualCatches(good ? 14 : 8, 3) / 10 + good, depth: good ? 14 : 8, yacx: good }, week), 0, 2) };
  expect(line("WR", "hot", all)!.rows).toHaveLength(3);
  expect(line("WR", "cold", all)).toBeNull();
});

it("needs a notable change, and describes a Steady player only when he is far from expected both lately and all season", () => {
  expect(line("RB", "hot", { rushing: games(run, 0, 0.8) })).toBeNull();
  expect(line("RB", "hot", { rushing: games(run, 0, 0.9) })).not.toBeNull();
  expect(words(line("RB", "steady", { rushing: games(run, 1, 1.6) }))).toEqual(["Running: 1.6 yards a carry over expected, 1.2 over all season"]);
  expect(line("RB", "steady", { rushing: games(run, 0.5, 1.5) })).not.toBeNull();
  expect(line("RB", "steady", { rushing: games(run, 0.4, 1.5) })).toBeNull();
  expect(line("RB", "steady", { rushing: games(load, 60, 30) })).toBeNull();
});

it("counts only his own played games and never treats a missing number as zero", () => {
  const rushing = games(run, 0, 2);
  expect(line("RB", "hot", { rushing })!.games).toBe("Last 3 games");
  expect(line("RB", "hot", { rushing: rushing.filter((g) => g.week !== 9) })!.games).toBe("2 of last 3 games");
  expect(line("RB", "hot", { rushing: rushing.map((g) => (g.week === 9 ? { ...g, ryoe: null } : g)) })!.games).toBe("2 of last 3 games");
  expect(line("RB", "hot", { rushing: rushing.filter((g) => g.week < 9) })).toBeNull();
  expect(line("RB", "hot", { rushing: rushing.filter((g) => g.week > 7) })).toBeNull();
  // A game after the workbook's own weeks is left out.
  expect(line("RB", "hot", { rushing: [...rushing, run(-30, 16)] })).toEqual(line("RB", "hot", { rushing }));
  expect(line("RB", "hot", { rushing }, 2)).toBeNull();
  expect(line("K", "hot", { rushing })).toBeNull();
  expect(line("RB", "hot", null)).toBeNull();
});

it("places every shape in the box", () => {
  const over = line("RB", "hot", { rushing: games(run, -1, 0.09) })!.rows[0].play, under = line("RB", "cold", { rushing: games(run, 5, -5) })!.rows[0].play;
  expect(over).toEqual({ kind: "run", passer: false, lineX: 6, markX: 50, nearX: 50, endX: 60.04, dots: [], path: null, ring: false, tip: { x: 50, width: 10.04, from: "left" } });
  expect(under).toMatchObject({ nearX: 22, endX: 22, tip: { x: 22, width: 28, from: "right" } });
  expect(line("QB", "hot", { passing: games(pass, -20, 20) })!.rows[0].play).toMatchObject({ kind: "throw", passer: true, lineX: 20, ring: true, endX: 78, path: "M6 21Q42 -9 78 21" });
  const after = line("WR", "cold", { receiving: games((yacx, week) => target({ yacx }, week), 1, -5) })!.rows[0].play;
  expect(after).toMatchObject({ kind: "after", endX: 22, dots: [] });
  expect(line("WR", "hot", { receiving: games((yacx, week) => target({ yacx }, week), 0, 5) })!.rows[0].play.dots).toEqual([27.5, 31.5, 35.5, 39.5, 43.5, 47.5]);
});
