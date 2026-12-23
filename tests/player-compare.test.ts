import { beforeAll, expect, it } from "vitest";
import { fixture, swapFinderFixture } from "./fixtures";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { allNumbers, playerCompare } from "../src/domain/view/player-compare";

let base: Model;
beforeAll(async () => { const d = await swapFinderFixture(20); base = evaluate(d, d.settings); });

interface Row { id: number; pos?: string; owner?: string; games?: number; actual?: number; recent?: number; weekly?: number | null; bye?: number; value?: number | null; baseline?: number | null; rate?: number | null; prior?: number | null }
// A league of exactly these players in week 11.
function league(rows: Row[], week = 11): Model {
  const template = base.players.find((p) => p.pos === "WR" && p.owner === "0")!;
  const players = rows.map((r): Player => ({
    ...template, id: String(r.id), pos: (r.pos ?? "WR") as Player["pos"], owner: r.owner ?? "2", games: r.games ?? 10, bye: r.bye ?? 5,
    actual: r.actual ?? 10, recent: r.recent ?? r.actual ?? 10, weekly: r.weekly === undefined ? 10 : r.weekly,
    value: r.value === undefined ? 10 : r.value, baseline: r.baseline === undefined ? 8 : r.baseline,
    opportunity: { ...template.opportunity, recentRate: r.rate === undefined ? 6 : r.rate, priorRate: r.prior === undefined ? 5 : r.prior },
  }));
  return { ...base, current: week, players, byId: new Map(players.map((p) => [p.id, p])) };
}
const row = (m: Model, id: number, key: string) => playerCompare(m, String(id))!.rows.find((r) => r.key === key)!;

it("calls him Hot or Cold at a change of exactly 4, Steady just under it, and gives no word before 6 games", () => {
  // 10 games: seven before at 10, so the season average follows from his last 3.
  const at = (recent: number, games = 10) => ({ id: 1, games, recent, actual: (10 * (games - 3) + 3 * recent) / games });
  const say = (r: Row) => playerCompare(league([r, { id: 2 }]), "1")!;
  expect(say(at(14))).toMatchObject({ form: "Hot", headline: "Hot: 14.0 a game over his last 3", detail: "He averaged 10.0 in the games before that." });
  expect(say(at(6)).form).toBe("Cold");
  expect(say(at(13.9)).form).toBe("Steady");
  expect(say(at(14, 6)).form).toBe("Hot");
  expect(say({ id: 1, games: 5, actual: 10, recent: 20 })).toMatchObject({ form: null, headline: "Only 5 games so far", detail: "He averages 10.0 a game." });
  expect(say({ id: 1, games: 1, actual: 10 }).headline).toBe("Only 1 game so far");
});

it("says Cooling instead of Cold only while his last 3 still rank in the top third", () => {
  // Down 6 a game, among six players: 2nd is inside the top third, 3rd is not.
  const say = (better: number) => playerCompare(league([
    { id: 1, games: 10, actual: 20, recent: 15.8 }, ...Array.from({ length: 5 }, (_, i) => ({ id: i + 2, recent: i < better ? 25 : 5 })),
  ]), "1")!;
  expect(say(1)).toMatchObject({ form: "Cooling", headline: "Cooling: 15.8 a game over his last 3" });
  expect(say(2).form).toBe("Cold");
});

it("compares him with players on teams who have 4 games, always counts him, and shares the place on a tie", () => {
  const m = league([
    { id: 1, owner: "0", recent: 1 }, { id: 2, recent: 20 }, { id: 3, recent: 20 }, { id: 4, recent: 5 },
    { id: 5, recent: 30, games: 3 }, { id: 6, recent: 30, owner: "0" }, { id: 7, recent: 30, pos: "TE" },
  ]);
  expect(row(m, 1, "recent")).toMatchObject({ rank: "4th of 4", tone: "low" });
  expect(row(m, 2, "recent")).toMatchObject({ rank: "1st of 3", tone: "good" });
  expect(row(m, 3, "recent").rank).toBe("1st of 3");
  expect(row(m, 2, "recent").marks).toHaveLength(2);
});

it("puts him, the earlier number and the free-agent line on one scale", () => {
  const m = league([{ id: 1, recent: 15, actual: 5, value: 12, baseline: 8 }, { id: 2, recent: 25, value: 16 }, { id: 3, recent: 10, value: 10 }]);
  expect(row(m, 1, "recent")).toMatchObject({ dot: 0.5, before: 0, marks: [0.25, 1] });
  expect(row(m, 1, "value")).toMatchObject({ display: "+4.0", sub: "Free agents 8.0", dot: 0.5, line: 0, rank: "2nd of 3" });
});

it("keeps a missing number, a zero projection and a bye apart, and ranks none of them", () => {
  const m = league([{ id: 1, weekly: null }, { id: 2, weekly: 0 }, { id: 3, weekly: 9, bye: 11 }, { id: 4, weekly: 8 }, { id: 5, weekly: 7, value: null }]);
  expect(row(m, 1, "week")).toMatchObject({ display: null, rank: null, reason: "ESPN has no projection.", dot: null });
  expect(row(m, 2, "week")).toMatchObject({ display: "0.0", rank: null, reason: "ESPN doesn't expect him to score." });
  expect(row(m, 3, "week")).toMatchObject({ display: null, rank: null, reason: "On a bye this week." });
  expect(row(m, 4, "week").rank).toBe("1st of 2");
  expect(row(m, 5, "value")).toMatchObject({ display: null, rank: null, reason: "Not enough data to value him." });
});

it("names the workload for what it counts and leaves it out for kickers and defenses", () => {
  const label = (pos: string) => playerCompare(league([{ id: 1, pos }, { id: 2, pos }]), "1")!.rows.find((r) => r.key === "work")?.label;
  expect([label("QB"), label("RB"), label("WR"), label("TE"), label("K"), label("D/ST")])
    .toEqual(["Runs a game", "Carries and targets a game", "Targets a game", "Targets a game", undefined, undefined]);
});

it("shows a missed week as missing, never as zero, and marks only weeks above his average", async () => {
  const d = await fixture([12, 18, 24]), m = evaluate(d, d.settings);
  const c = playerCompare(m, "1")!;
  expect(c.weeks).toEqual([
    { week: 1, points: 12, above: false }, { week: 2, points: 18, above: false }, { week: 3, points: 24, above: true },
    { week: 4, points: null, above: false }, { week: 5, points: null, above: false },
  ]);
  expect(c.weeksSpoken).toContain("week 4, did not play");
});

it("lists every number once and gives each missing one a reason instead of a zero", async () => {
  const d = await fixture([]), m = evaluate(d, d.settings), empty = allNumbers(m, "1")!;
  const shown = empty.groups.flatMap((g) => g.items), labels = [...shown, ...empty.unavailable].map((x) => x.label);
  expect(new Set(labels).size).toBe(labels.length);
  expect(shown.every((x) => x.display !== null)).toBe(true);
  expect(empty.unavailable.every((x) => x.display === null && x.reason !== "")).toBe(true);
  // No games is a real zero; no average is missing.
  expect(shown.find((x) => x.label === "Games played")?.display).toBe("0");
  expect(empty.unavailable.some((x) => x.label === "Season PPG")).toBe(true);
  const full = await fixture([12, 18, 24]);
  expect(allNumbers(evaluate(full, full.settings), "1")!.groups[0].items[0]).toMatchObject({ label: "Season PPG", provenance: "fact", display: "18.00" });
});
