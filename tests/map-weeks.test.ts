import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { swapFinderFixture } from "./fixtures";
import { gradeText, mapWeeksSchema, NO_WEEKS, pastDots, pastList, pastReason, pastTitle, pastWeek, pastWeeks, pastNotFoundText, pastSuggestions, recordWeek, resultText, totalText, type MapWeeks } from "../src/domain/map-weeks";
import type { CheckData } from "../src/domain/start-check";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { mapDomain, mapScale, NO_ZOOM, placePast } from "../src/domain/view/map-layout";
import { fundamentalsSchema } from "../src/storage/nflverse-data";
import { readMapWeeks, recordMapWeek } from "../src/storage/map-weeks";
import { remove } from "../src/storage/workspace";

const memory = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb", () => {
  const store = { get: async (k: string) => memory.get(k), put: async (v: unknown, k: string) => void memory.set(k, v), delete: async (k: unknown) => void (typeof k === "string" && memory.delete(k)) };
  return { openDB: async () => ({ get: async (_: string, k: string) => memory.get(k), transaction: () => ({ store, done: Promise.resolve() }) }) };
});

const THU = "2026-11-13T01:15:00Z", SUN = "2026-11-15T18:00:00Z", at = (text: string) => Date.parse(text);
const WED = at("2026-11-11T12:00:00Z"), FRI = at("2026-11-13T12:00:00Z"), MON = at("2026-11-16T12:00:00Z");
let base: Model;
beforeAll(async () => { const d = await swapFinderFixture(20); base = evaluate(d, d.settings); });

interface Row { id: number; pos?: "QB" | "WR" | "TE"; team?: "DEN" | "KC" | "NYJ"; owner?: string; espn?: number; total?: number; report?: string; name?: string }
// Week 11 unless told otherwise. DEN plays on Thursday, KC on Sunday, and NYJ has no known kickoff.
function league(rows: Row[], week = 11, history: { id: number; points: number; week?: number; season?: number; games?: number }[] = [], facts = true): { m: Model; data: CheckData } {
  const template = base.players.find((p) => p.pos === "WR" && p.owner === "0")!;
  const players = rows.map((r): Player => ({
    ...template, id: String(r.id), name: r.name ?? `Test Player${r.id}`, pos: r.pos ?? "WR", nfl: r.team ?? "KC", owner: r.owner ?? "0", games: 9, bye: 5, out: false, injury: "",
    weekly: r.espn ?? 10, actual: 10, recent: 10, blendedExpected: 10,
  }));
  const contrib = { history: 0, usage: 0, lines: 0, qb: 0, other: 0 };
  const forecast = Object.fromEntries(rows.map((r) => [String(r.id), { model: r.espn ?? 10, contrib, depthMove: "none", depthMultiplier: 1, qbUnconfirmed: false }]));
  const entries = Object.fromEntries(rows.filter((r) => r.report).map((r) => [String(r.id), { report: r.report!, dnp: false, reserve: false, team: null }]));
  const m = {
    ...base, current: week, players, byId: new Map(players.map((p) => [p.id, p])),
    dataset: { ...base.dataset, hash: "h", tables: {
      ...base.dataset.tables, ModelContext: [{ ...base.dataset.tables.ModelContext[0], Season: 2026 }],
      ModelHistory: history.map((h) => ({ PlayerID: h.id, Season: h.season ?? 2026, Week: h.week ?? 11, Games: h.games ?? 1, Points: h.points })),
    } },
    availability: { version: 1, season: 2026, week, entries, injuriesUTC: null, rostersUTC: null, forecast: { week, runUTC: "2026-11-11T09:00:00Z", entries: forecast } },
  } as unknown as Model;
  const fundamentals = fundamentalsSchema.parse({
    version: 1, season: 2026, week, runUTC: "2026-11-11T09:00:00Z", credit: "test", trainingRows: 1, base: {}, stats: { QB: [], RB: [], WR: [], TE: [] }, playRates: {},
    rows: rows.map((r) => ({
      gsis: `g${r.id}`, espn: String(r.id), name: "x", pos: r.pos ?? "WR", team: r.team ?? "KC", opp: "LV", total: r.total ?? r.espn ?? 10,
      groups: { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 }, stats: [], plays: { text: "Active", rate: null }, situations: [], since: null,
      ...(facts ? { breakout: { games: 9, share: 0.05, lastWeek: 10, snaps: 0.6, seasonSnaps: 0.6, targets: 4, targetShare: 0.12 } } : {}),
    })),
  });
  const game = (home: string, kickoffUTC: string | null) => ({ home, away: `${home}2`, kickoffUTC, roof: "indoors" as const, temp: null, wind: null, gust: null, snow: null, rain: null });
  return { m, data: { fundamentals, weather: { version: 1, season: 2026, week, runUTC: "2026-11-11T09:00:00Z", credit: "test", games: [game("DEN", THU), game("KC", SUN), game("NYJ", null)] } } };
}
const record = (saved: MapWeeks, rows: Row[], now: number, week = 11) => { const { m, data } = league(rows, week); return recordWeek(saved, m, data, now); };

describe("saving", () => {
  it("locks each player at his kickoff and keeps updating the others", () => {
    const first = record(NO_WEEKS, [{ id: 1, team: "DEN", espn: 12 }, { id: 2, espn: 11 }, { id: 3, team: "NYJ" }], WED), week = first.weeks[0];
    expect([week.season, week.week, Object.keys(week.players)]).toEqual([2026, 11, ["1", "2"]]);
    expect(mapWeeksSchema.parse(JSON.parse(JSON.stringify(first)))).toEqual(first);
    const friday = record(first, [{ id: 1, team: "DEN", espn: 20 }, { id: 2, espn: 15 }], FRI);
    expect(friday.weeks[0].players["1"]).toEqual(week.players["1"]);
    expect(friday.weeks[0].players["2"].forecast).toBe(15);
    expect(friday.weeks[0].players["2"].mppg).toBeGreaterThan(week.players["2"].mppg);
    // Everyone has kicked off, so nothing can change any more.
    expect(record(friday, [{ id: 1, team: "DEN", espn: 1 }, { id: 2, espn: 1 }], MON)).toBe(friday);
  });
  it("never saves a Breakout games chance for a player below the tested pool", () => {
    // Ninety-one receivers: the pool is the top 90 by forecast, so the 91st has a chance on the live map but none saved.
    const rows = Array.from({ length: 91 }, (_, i): Row => ({ id: i + 1, espn: 100 - i })), saved = record(NO_WEEKS, rows, WED).weeks[0].players;
    expect(saved["90"].chance).not.toBeNull();
    expect(saved["91"]?.chance ?? null).toBeNull();
  });
  it("drops a player ruled out before his game, but keeps one ruled out after it", () => {
    const rows: Row[] = [{ id: 1, team: "DEN" }, { id: 2 }, { id: 3 }], first = record(NO_WEEKS, rows, WED);
    const after = record(first, rows.map((r) => r.id === 3 ? r : { ...r, report: "Out" }), FRI);
    expect(Object.keys(after.weeks[0].players)).toEqual(["1", "3"]);
  });
  it("never adds a player first seen after kickoff, and writes nothing without nightly numbers", () => {
    expect(Object.keys(record(NO_WEEKS, [{ id: 1, team: "DEN" }, { id: 2 }], FRI).weeks[0].players)).toEqual(["2"]);
    const { m, data } = league([{ id: 1 }], 11, [], false);
    expect(recordWeek(NO_WEEKS, m, data, WED)).toBe(NO_WEEKS);
    expect(recordWeek(NO_WEEKS, m, { ...data, fundamentals: null }, WED)).toBe(NO_WEEKS);
    expect(record(NO_WEEKS, [{ id: 1, team: "DEN" }], FRI)).toBe(NO_WEEKS);
    const once = record(NO_WEEKS, [{ id: 1 }], WED);
    expect(record(once, [{ id: 1 }], WED)).toBe(once);
  });
  it("keeps the newest 18 weeks and lists only finished weeks of this season", () => {
    const { weeks: [one] } = record(NO_WEEKS, [{ id: 1 }], WED), many: MapWeeks = { version: 1, weeks: [{ ...one, season: 2025, week: 17 }, ...Array.from({ length: 17 }, (_, i) => ({ ...one, week: i < 10 ? i + 1 : i + 2 }))] };
    const next = record(many, [{ id: 1 }], WED);
    expect([next.weeks.length, next.weeks[0].season, next.weeks.map((w) => w.week).includes(11)]).toEqual([18, 2026, true]);
    expect(pastWeeks(many, league([], 12).m).map((w) => w.week)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });
});

describe("looking back", () => {
  // 14 tight ends by MPPG; 13 and 14 aren't startable by both. Numbers 1 to 12 are picks on Best of the week.
  const ends = Array.from({ length: 14 }, (_, i): Row => ({ id: i + 1, pos: "TE", espn: 30 - i, owner: i === 0 ? "1" : "0" }));
  const scores = (points: number[]) => points.flatMap((p, i) => Number.isNaN(p) ? [] : [{ id: i + 1, points: p }]);
  const saved = () => record(NO_WEEKS, ends, WED);
  it("grades Best of the week against MPPG alone", () => {
    // 1 didn't play; 2 finished 13th; 13 and 14 finished startable.
    const { m } = league(ends, 12, scores([NaN, 1, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 25, 24])), past = pastWeek(saved().weeks[0], m, "1", "week"), get = (id: string) => past.players.find((p) => p.id === id)!;
    expect(pastTitle(past, "week", "TE")).toBe("Best of the week, Week 11: TEs");
    expect(gradeText(past, "week", "TE")).toBe("Startable by both: 10 of 12 finished startable (83%). The top 12 by MPPG alone: 10 of 12.");
    expect(gradeText(past, "week", "QB")).toBe("Nobody here was startable by both.");
    expect([resultText(get("1"), "week", true), resultText(get("2"), "week", true), resultText(get("13"), "week", true)]).toEqual(["He didn't play.", "Finished TE 13 with 1.0 points.", "Finished TE 1 with 25.0 points."]);
    const marks = Object.fromEntries(pastDots(past, "week", "TE").map((d) => [d.player.id, d.mark]));
    expect([marks["1"], marks["2"], marks["3"], marks["13"]]).toEqual(["miss", "miss", "hit", "hit"]);
    expect([get("1").mine, get("2").free, pastReason(get("3"), "week")]).toEqual([true, true, "Startable by both."]);
    expect(pastSuggestions(past, "TE", "all", "player13").map((p) => p.id)).toEqual(["13"]);
    expect(pastSuggestions(past, "TE", "free", "player1").map((p) => p.id)).not.toContain("1");
    expect(pastNotFoundText(past, "QB", "player13")).toBe("Test Player13 is a TE. Choose TE or All to find him.");
    expect(pastNotFoundText(past, "TE", "zz")).toBe('No one on this week\'s map matches "zz".');
    // Ties share the better place.
    const tied = pastWeek(saved().weeks[0], league(ends, 12, scores([9, 9, 8])).m, "1", "week");
    expect(tied.players.filter((p) => p.score !== null).map((p) => [p.id, p.finish]).sort()).toEqual([["1", 1], ["2", 1], ["3", 3]]);
  });
  it("grades Breakout games by its five highest chances", () => {
    const past0 = pastWeek(saved().weeks[0], league(ends, 12).m, "1", "bigGame"), top = past0.players.filter((p) => p.picked).map((p) => Number(p.id));
    expect(top).toHaveLength(5);
    // Every score equals the forecast, except one pick exactly 8 over and one player outside the picks 10 over.
    const other = 14, pick = top[0], points = ends.map((r) => r.espn! + (r.id === pick ? 8 : r.id === other ? 10 : 0));
    const { m } = league(ends, 12, scores(points)), past = pastWeek(saved().weeks[0], m, "1", "bigGame"), list = pastList(past, "TE", () => true);
    expect(top).not.toContain(other);
    expect(gradeText(past, "bigGame", "TE")).toBe("The 5 highest chances: 1 had a big game. 2 players on the map had one.");
    expect([list.picks.length, list.missed.map((p) => p.id)]).toEqual([5, ["14"]]);
    expect(resultText(list.missed[0], "bigGame", true)).toBe("Finished TE 4 with 27.0 points. A big game: 10.0 over his forecast.");
    expect(pastReason(list.picks[0], "bigGame")).toMatch(/^\d+%\+? chance of a big game\. Usually \d+%\+? with his forecast\.$/);
    // 7.9 over isn't a big game.
    const near = pastWeek(saved().weeks[0], league(ends, 12, scores(points.map((p, i) => i + 1 === pick ? p - 0.1 : p))).m, "1", "bigGame");
    expect(gradeText(near, "bigGame", "TE")).toBe("The 5 highest chances: 0 had a big game. 1 player on the map had one.");
  });
  it("waits for that week's scores, and leaves out players no longer in the workbook", () => {
    const week = saved().weeks[0];
    for (const m of [league(ends, 12).m, league(ends, 11, scores([20])).m, league(ends, 12, [{ id: 1, points: 5, week: 10 }, { id: 1, points: 5, season: 2025 }, { id: 1, points: 0, games: 0 }]).m]) {
      const past = pastWeek(week, m, "1", "week");
      expect([past.ready, gradeText(past, "week", "TE")]).toEqual([false, "Import a workbook from Week 12 or later to see the results."]);
      expect(pastDots(past, "week", "TE").every((d) => d.mark === "plain")).toBe(true);
    }
    const past = pastWeek(week, league(ends.slice(1), 12, [{ id: 2, points: 9 }]).m, "1", "week"), gone = past.players.find((p) => p.id === "1")!;
    expect(resultText(gone, "week", true)).toBe("He isn't in your workbook any more, so he isn't counted.");
    expect(gradeText(past, "week", "TE")).toContain("1 of 11 finished startable");
  });
  it("adds up the weeks that have scores, from two weeks on", () => {
    const one = saved(), week = one.weeks[0], two: MapWeeks = { version: 1, weeks: [{ ...week, week: 10 }, week, { ...week, week: 9 }] };
    const all = ends.map((r) => ({ id: r.id, points: 30 - r.id })), { m } = league(ends, 12, [...all, ...all.map((x) => ({ ...x, week: 10 }))]);
    expect(totalText(one, m, "week", "TE")).toBe("");
    expect(totalText(two, m, "week", "TE")).toBe("All 2 saved weeks: 24 of 24 (100%). By MPPG alone: 24 of 24 (100%).");
    expect(totalText(two, m, "bigGame", "All")).toBe("All 2 saved weeks: 0 of 10 top picks had a big game (0%).");
  });
  it("names the picks and the hits, with scores, and 14 of them on a phone", () => {
    const { m } = league(ends, 12, scores(ends.map((r) => 40 - r.id))), past = pastWeek(saved().weeks[0], m, "1", "week"), dots = pastDots(past, "week", "TE");
    const place = (show: string, phone: boolean) => placePast(dots, mapScale(mapDomain(dots, false, "week"), NO_ZOOM, { width: 375, height: 460 }, false), NO_ZOOM, show, null, phone);
    expect(place("all", false).find((d) => d.id === "3")).toMatchObject({ marked: true, named: true, text: "Player3 37.0" });
    expect([place("all", false).filter((d) => d.named).length, place("1", false).filter((d) => d.shown).map((d) => d.id)]).toEqual([12, ["1"]]);
    expect(place("all", true).filter((d) => d.named).length).toBeLessThanOrEqual(14);
  });
});

describe("storage", () => {
  beforeEach(() => { memory.clear(); });
  it("saves per account, survives sign-out, and is erased with the account", async () => {
    const { m, data } = league([{ id: 1 }]);
    memory.set("local", { dataset: { hash: "h" } });
    expect((await recordMapWeek("local", m, data, WED)).weeks).toHaveLength(1);
    expect((await readMapWeeks("local")).weeks).toHaveLength(1);
    expect(await readMapWeeks("other")).toEqual(NO_WEEKS);
    await remove("local", false);
    expect((await readMapWeeks("local")).weeks).toHaveLength(1);
    vi.stubGlobal("IDBKeyRange", { bound: () => ({}) });
    await remove("local");
    vi.unstubAllGlobals();
    expect(memory.has("map-weeks:local")).toBe(false);
  });
  it("writes nothing for a deleted account, and never overwrites an unreadable record", async () => {
    const { m, data } = league([{ id: 1 }]);
    await recordMapWeek("local", m, data, WED);
    expect(memory.has("map-weeks:local")).toBe(false);
    memory.set("local", { dataset: { hash: "h" } }); memory.set("map-weeks:local", { version: 2, weeks: "later" });
    expect(await recordMapWeek("local", m, data, WED)).toEqual(NO_WEEKS);
    expect(memory.get("map-weeks:local")).toEqual({ version: 2, weeks: "later" });
  });
});
