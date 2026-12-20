import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { swapFinderFixture } from "./fixtures";
import type { Dataset } from "../src/domain/contracts";
import { pastDots, type PastPlayer, type PastWeek } from "../src/domain/map-weeks";
import { playerVerdicts, type CheckData } from "../src/domain/start-check";
import { evaluate, type Model } from "../src/domain/valuation";
import { mapDomain, mapScale, NO_ZOOM, placeDots } from "../src/domain/view/map-layout";
import {
  compareWith, helpedOn, helpText, isTossUp, mapFirstSchema, movesOn, movesText, NO_FIRST, recordFirst, teamLine, teamView, type MapFirst,
} from "../src/domain/view/map-team";
import { fundamentalsEdge, mapDots, playerMap, type MapDot, type MapPlayer } from "../src/domain/view/player-map";
import { weatherSchema } from "../src/storage/nflverse-data";
import { recordMapFirst } from "../src/storage/map-weeks";
import { remove } from "../src/storage/workspace";

const memory = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb", () => {
  const store = { get: async (k: string) => memory.get(k), put: async (v: unknown, k: string) => void memory.set(k, v), delete: async (k: unknown) => void (typeof k === "string" && memory.delete(k)) };
  return { openDB: async () => ({ get: async (_: string, k: string) => memory.get(k), transaction: () => ({ store, done: Promise.resolve() }) }) };
});

// The synthetic team: QB 21.6 (bench 12.0), RB 13.5 and 11.4 (bench 11.2, 3.2), WR 11.0 and 10.2 (bench 6.4, 4.1), TE 14.6, FLEX 9.3.
const NOW = Date.parse("2026-11-12T12:00:00Z"), LATER = NOW + 7 * 86_400_000, NONE: CheckData = { fundamentals: null, weather: null };
let source: Dataset;
beforeAll(async () => { source = await swapFinderFixture(20); });
const projected = (points: number) => ({ Current_Week_Projection: points, ESPN_Projected_PPG: points, ActualPoints: points * 9, Actual_PPG: points, Last3_PPG: points });
function model(change: Record<string, Record<string, unknown>> = {}): Model {
  const d = structuredClone(source);
  d.tables.ModelPlayers = d.tables.ModelPlayers.map((p) => {
    const next = { ...p, ...change[String(p.PlayerID)] } as typeof p, shift = Number(next.Actual_PPG) - Number(p.Actual_PPG);
    if (shift) for (const h of d.tables.ModelHistory) if (h.PlayerID === p.PlayerID) h.Points = Number(h.Points) + shift;
    return next;
  });
  return evaluate(d, d.settings);
}
const view = (m: Model, data = NONE, now = NOW) => teamView(m, data, "1", undefined, now, playerMap(m, data, "1", now).players)!;
const firstFree = (m: Model, pos: string) => m.players.filter((p) => p.pos === pos && p.owner === "0" && p.games >= 4)[0];
// Dots made by hand, for the texts.
const dot = (id: string, x: number, y = 0, more: Partial<MapPlayer> = {}): MapDot =>
  ({ player: { id, name: `Player ${id}`, short: id, pos: "RB", owner: "0", free: true, ranks: { average: 1 }, week: { mppg: x, played: null }, ...more } as unknown as MapPlayer, x, y, marked: false, arrow: 0 });

describe("your team on the map", () => {
  it("draws the line at the player every verdict compares with", () => {
    const m = model(), v = view(m), free = m.players.filter((p) => p.owner === "0");
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const { start, keep } = v.bars[pos];
      expect([start!.owner, keep!.owner]).toEqual(["1", "1"]);
      for (const p of free.filter((x) => x.pos === pos)) {
        const said = playerVerdicts(m, NONE, "1", undefined, p.id, NOW)!;
        if (said.start.text.includes("gives you") || said.start.text.includes("ahead of")) expect(said.start.text).toContain(start!.name);
        if (said.roster.word === "Yes, for depth") expect(said.roster.text).toContain(keep!.name);
      }
      expect(teamLine(m, v, "week", pos)).toMatchObject({ axis: "x", text: `Beats ${start!.name} →` });
      expect(teamLine(m, v, "best", pos)).toEqual({ axis: "y", value: keep!.blendedExpected, text: `Beats ${keep!.name} ↑` });
    }
    expect(teamLine(m, v, "bigGame", "WR")!.value).toBe(teamLine(m, v, "week", "WR")!.value);
    expect([teamLine(m, v, "week", "All"), teamLine(m, v, "trend", "WR"), teamLine(m, null, "week", "WR")]).toEqual([null, null, null]);
  });
  it("rings exactly the free agents the verdicts say yes to", () => {
    const id = firstFree(model(), "WR").id, m = model({ [id]: projected(25) }), v = view(m);
    for (const p of playerMap(m, NONE, "1", NOW).players) {
      const said = p.free ? playerVerdicts(m, NONE, "1", undefined, p.id, NOW)! : null;
      expect([v.starts.has(p.id), v.pickups.has(p.id)]).toEqual([said?.start.tone === "good", said?.roster.tone === "good"]);
    }
    expect([v.starts.has(id), v.pickups.has(id)]).toEqual([true, true]);
    expect([helpedOn(v, "week"), helpedOn(v, "bigGame"), helpedOn(v, "best"), helpedOn(v, "ranks").size, helpedOn(null, "week").size]).toEqual([v.starts, v.starts, v.pickups, 0, 0]);
    expect(teamView(m, NONE, "", undefined, NOW, [])).toBeNull();
  });
  it("names them best first, five at most", () => {
    const v = { ...view(model()), starts: new Set(["a", "b"]), pickups: new Set(["a", "b", "c", "d", "e", "f", "g"]) };
    expect(helpText([dot("a", 12), dot("b", 14), dot("c", 20)], v, "week")).toBe("2 free agents would start for you: Player b, Player a.");
    expect(helpText([dot("a", 12)], v, "bigGame")).toBe("1 free agent would start for you: Player a.");
    expect(helpText([dot("a", 12, 0, { name: "Test Player Jr." })], v, "week")).toBe("1 free agent would start for you: Test Player Jr.");
    expect(helpText([dot("z", 12)], v, "week")).toBe("No free agent here would start for you.");
    expect(helpText([dot("z", 12)], v, "best")).toBe("No free agent here is worth picking up.");
    expect(helpText("abcdefg".split("").map((id, i) => dot(id, 0, i)), v, "best")).toBe("7 free agents worth picking up: Player g, Player f, Player e, Player d, Player c and 2 more.");
    expect([helpText([], v, "week"), helpText([dot("a", 12)], v, "trend"), helpText([dot("a", 12)], null, "week")]).toEqual(["", "", ""]);
  });
  it("always names the ringed players", () => {
    const dots = [dot("a", 12), dot("b", 14, 1)], place = (phone: boolean, helped?: ReadonlySet<string>) =>
      placeDots(dots, mapScale(mapDomain(dots, false, "week"), NO_ZOOM, { width: 375, height: 460 }, false), NO_ZOOM, "all", null, "week", phone, helped).filter((d) => d.named).map((d) => d.id);
    expect([place(false), place(false, new Set(["a"])), place(true, new Set(["a"]))]).toEqual([[], ["a"], ["a"]]);
  });
  it("offers your weakest starter to compare, and calls close ones a toss-up", () => {
    const m = model({ 3: projected(15) }), v = view(m), bar = v.bars.WR.start!, player = (id: string) => dot(id, 10, 0, { pos: "WR" }).player;
    expect(compareWith(v, player("x"))).toEqual({ id: bar.id, name: bar.name });
    expect([compareWith(v, player(bar.id)), compareWith(null, player("x"))]).toEqual([null, null]);
    expect([isTossUp(m, "3", "3"), isTossUp(m, "3", "nobody")]).toEqual([true, false]);
    const [a, b] = m.players.filter((p) => p.pos === "QB" && p.owner === "1");
    expect(isTossUp(m, a.id, b.id)).toBe(isTossUp(m, b.id, a.id));
    const far = model({ [a.id]: projected(40), [b.id]: projected(2) });
    expect(isTossUp(far, a.id, b.id)).toBe(false);
  });
});

describe("fundamentals edge", () => {
  it("is the distance from what is usual for his position and MPPG", () => {
    const line = [5, 10, 15].map((mppg) => ({ pos: "WR" as const, mppg, fundamentals: 2 + mppg / 2 })), edge = fundamentalsEdge(line);
    expect(edge(line[2])).toBeCloseTo(0);
    expect(edge({ pos: "WR", mppg: 20, fundamentals: 15 })).toBeCloseTo(3);
    // Other positions have their own line; one player alone is usual for himself.
    expect(fundamentalsEdge([...line, { pos: "TE", mppg: 8, fundamentals: 3 }])({ pos: "TE", mppg: 8, fundamentals: 3 })).toBe(0);
    // Nobody at the top is pushed down for being good: over everyone, the edge doesn't follow MPPG.
    const all = [[3, 6], [6, 6], [9, 10], [14, 11], [20, 17]].map(([mppg, fundamentals]) => ({ pos: "RB" as const, mppg, fundamentals })), e = fundamentalsEdge(all);
    expect(all.reduce((sum, p) => sum + e(p), 0)).toBeCloseTo(0);
    expect(all.reduce((sum, p) => sum + e(p) * p.mppg, 0)).toBeCloseTo(0);
  });
  it("is the height of Best of the week, now and in saved weeks", () => {
    const rows = [[8, 9], [12, 11], [16, 17]].map(([mppg, fundamentals], i) => ({ id: String(i), pos: "WR" as const, mppg, fundamentals })), edge = fundamentalsEdge(rows);
    const map = { players: rows.map((r) => ({ ...r, week: { mppg: r.mppg, fundamentals: r.fundamentals, ranks: { mppg: 1, fundamentals: 1 } }, marks: {}, arrows: {} })) } as unknown as Parameters<typeof mapDots>[0];
    expect(mapDots(map, "week", "WR").map((d) => [d.x, d.y])).toEqual(rows.map((r) => [r.mppg, edge(r)]));
    const past: PastWeek = { week: 14, ready: false, players: rows as unknown as PastPlayer[], cutoffs: { QB: null, RB: null, WR: null, TE: null } };
    expect(pastDots(past, "week", "WR").map((d) => [d.x, d.y])).toEqual(rows.map((r) => [r.mppg, edge(r)]));
    const { y } = mapDomain([{ x: 1, y: 0.1 }, { x: 2, y: 0.2 }], false, "week");
    expect([y[0] < 0, y[1] > 0]).toEqual([true, true]);
  });
});

describe("what moved this week", () => {
  const games = (m: Model, kickoffUTC: string): CheckData => ({ fundamentals: null, weather: weatherSchema.parse({ version: 1, season: 2026, week: m.current, runUTC: "2026-11-12T09:00:00Z", credit: "test",
    games: [{ home: "MNE", away: "RIV", kickoffUTC, roof: "indoors", temp: null, wind: null, gust: null, snow: null, rain: null }] }) });
  it("keeps each player's first number, and starts over each week", () => {
    const m = model(), first = recordFirst(NO_FIRST, m, NONE, NOW), count = Object.keys(first.players).length;
    expect(count).toBeGreaterThan(20);
    expect(mapFirstSchema.parse(JSON.parse(JSON.stringify(first)))).toEqual(first);
    const changed = model({ 3: projected(15) });
    expect(recordFirst(first, changed, NONE, LATER)).toBe(first);
    const { 3: gone, ...rest } = first.players;
    expect(gone).toBeDefined();
    expect(recordFirst({ ...first, players: rest }, changed, NONE, LATER).players["3"].at).toBe(LATER);
    const next = { ...m, current: m.current + 1 } as Model;
    expect(recordFirst(first, next, NONE, LATER)).toMatchObject({ week: m.current + 1 });
    // An older workbook, or a week whose games have all started, changes nothing.
    expect(recordFirst({ ...first, week: m.current + 1 }, m, NONE, LATER).week).toBe(m.current + 1);
    expect(recordFirst(NO_FIRST, m, games(m, "2026-11-12T10:00:00Z"), NOW).players["3"]).toBeUndefined();
  });
  it("lists moves of a point or more, biggest first", () => {
    const m = model(), first: MapFirst = { version: 1, season: 2026, week: m.current, players: Object.fromEntries([["a", 10], ["b", 10], ["c", 10], ["d", 10]].map(([id, mppg]) => [id, { mppg, at: NOW }])) as MapFirst["players"] };
    const dots = [dot("a", 11), dot("b", 3.04), dot("c", 10.9), dot("d", 20, 0, { week: { mppg: 20, played: { score: null, ready: false } } as unknown as MapPlayer["week"] }), dot("new", 9)];
    const moves = movesOn(dots, "week", first, m);
    expect(moves.map((x) => [x.id, x.from, x.to, x.change])).toEqual([["b", 10, 3, -7], ["a", 10, 11, 1]]);
    expect(moves[0].text).toMatch(/^MPPG moved from 10\.0 to 3\.0 since (Wednesday|Thursday|Friday)\.$/);
    expect(movesText(moves)).toBe("Moved this week: Player b −7.0, Player a +1.0.");
    expect([movesText([]), movesOn(dots, "best", first, m), movesOn(dots, "week", { ...first, week: 1 }, m), movesOn(dots, "bigGame", first, m).length]).toEqual(["", [], [], 2]);
  });
  beforeEach(() => { memory.clear(); });
  it("is saved per account, kept on sign-out and erased with the account", async () => {
    const m = model();
    expect(await recordMapFirst("local", m, NONE, NOW)).toEqual(NO_FIRST);
    memory.set("local", { dataset: {} });
    const first = await recordMapFirst("local", m, NONE, NOW);
    expect(memory.get("map-first:local")).toEqual(first);
    await remove("local", false);
    expect(memory.has("map-first:local")).toBe(true);
    vi.stubGlobal("IDBKeyRange", { bound: () => ({}) });
    await remove("local");
    vi.unstubAllGlobals();
    expect(memory.has("map-first:local")).toBe(false);
    memory.set("local", { dataset: {} }); memory.set("map-first:local", { version: 2 });
    expect(await recordMapFirst("local", m, NONE, NOW)).toEqual(NO_FIRST);
    expect(memory.get("map-first:local")).toEqual({ version: 2 });
  });
});
