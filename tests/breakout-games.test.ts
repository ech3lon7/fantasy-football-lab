import { beforeAll, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import type { LinesSnapshot } from "../src/domain/betting-lines";
import { absenceWeight, BELOW_MAX, belowChance, bigGameChance, bigGameText, chanceText, shownChance, usualChance, weekRatings } from "../src/domain/breakout-games";
import type { CheckData } from "../src/domain/start-check";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { bigGameList, mapDots, mapList, mapNotice, mapReason, mapTitle, mayHaveToSit, playedText, playerMap, sittingText, teamPointsTag, teamPointsText } from "../src/domain/view/player-map";
import { mapDomain, mapScale, NO_ZOOM, placeDots } from "../src/domain/view/map-layout";
import { fundamentalsSchema } from "../src/storage/nflverse-data";

const NOW = Date.parse("2026-11-13T12:00:00Z"), WEEK = 11;
let base: Model;
beforeAll(async () => { const d = await swapFinderFixture(20); base = evaluate(d, d.settings); });

type Facts = { games: number; share: number | null; lastWeek: number | null; snaps: number | null; seasonSnaps: number | null; targets: number | null; targetShare: number | null };
interface Row {
  id: number; pos?: "QB" | "RB" | "WR" | "TE"; team?: string; owner?: string; espn?: number; forecast?: number; total?: number | null; report?: string;
  facts?: Partial<Facts> | null; score?: number; average?: number; recent?: number; games?: number; last?: number; inWorkbook?: boolean;
}
const FACTS: Facts = { games: 9, share: 0.05, lastWeek: 10, snaps: 0.6, seasonSnaps: 0.6, targets: 4, targetShare: 0.12 };
// A league of exactly these players. ESPN, the forecast and fundamentals agree unless a case says otherwise.
function league(rows: Row[], kickoff?: string, refreshed = "2026-11-13T11:00:00Z"): { m: Model; data: CheckData } {
  const template = base.players.find((p) => p.pos === "WR" && p.owner === "0")!, known = rows.filter((r) => r.inWorkbook !== false);
  const players = known.map((r): Player => ({
    ...template, id: String(r.id), name: `Test Player${r.id}`, pos: r.pos ?? "WR", nfl: r.team ?? "DEN", owner: r.owner ?? "0", games: r.games ?? 9, bye: 5, out: false, injury: "",
    raw: { ...template.raw, ActualPoints: 90.1, Season_Actual_Points: r.score === undefined ? 90.1 : 90.1 + r.score, Current_Actual_Games: r.score === undefined ? 0 : 1 },
    weekly: r.espn ?? 10, actual: r.average ?? 10, recent: r.recent ?? r.average ?? 10, blendedExpected: r.average ?? 10,
  }));
  const contrib = { history: 0, usage: 0, lines: 0, qb: 0, other: 0 };
  const forecast = Object.fromEntries(known.filter((r) => r.forecast !== undefined).map((r) => [String(r.id), { model: r.forecast!, contrib, depthMove: "none", depthMultiplier: 1, qbUnconfirmed: false }]));
  const entries = Object.fromEntries(rows.filter((r) => r.report).map((r) => [String(r.id), { report: r.report!, dnp: false, reserve: false, team: null }]));
  const m = {
    ...base, current: WEEK, players, byId: new Map(players.map((p) => [p.id, p])),
    dataset: { ...base.dataset, tables: { ...base.dataset.tables, ModelContext: [{ ...base.dataset.tables.ModelContext[0], RefreshUTC: refreshed }], ModelHistory: known.map((r) => ({ PlayerID: String(r.id), Week: r.last ?? 10, Games: 1, Points: 10 })) } },
    availability: { version: 1, season: 2026, week: WEEK, entries, injuriesUTC: null, rostersUTC: null, forecast: { week: WEEK, runUTC: "2026-11-12T09:00:00Z", entries: forecast } },
  } as unknown as Model;
  const fundamentals = fundamentalsSchema.parse({
    version: 1, season: 2026, week: WEEK, runUTC: "2026-11-12T09:00:00Z", credit: "test", trainingRows: 1, base: {}, stats: { QB: [], RB: [], WR: [], TE: [] }, playRates: {},
    rows: rows.map((r) => ({
      gsis: `g${r.id}`, espn: r.inWorkbook === false ? null : String(r.id), name: `Test Player${r.id}`, pos: r.pos ?? "WR", team: r.team ?? "DEN", opp: "LV", total: r.total === undefined ? 10 : r.total,
      groups: { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 }, stats: [], plays: { text: "Active", rate: null }, situations: [], since: null,
      ...(r.facts === null ? {} : { breakout: { ...FACTS, ...r.facts } }),
    })),
  });
  const game = { home: "DEN", away: "LV", kickoffUTC: kickoff ?? null, roof: "indoors" as const, temp: null, wind: null, gust: null, snow: null, rain: null };
  return { m, data: { fundamentals, weather: { version: 1, season: 2026, week: WEEK, runUTC: "2026-11-12T09:00:00Z", credit: "test", games: [game] } } };
}
const rate = (rows: Row[], sitting: string[] = [], kickoff?: string) => { const { m, data } = league(rows, kickoff); return weekRatings(m, data, NOW, new Set(sitting)); };
const signs = (rows: Row[], sitting: string[] = []) => rate(rows, sitting).players.get("1")!.bigGame!.signs.map((s) => s.key);

it("reproduces the tested chances", () => {
  expect(bigGameChance("TE", { forecast: 0, fundamentals: 0, teammateOut: false, teamPoints: null, snapsJumped: false })).toBeCloseTo(1 / (1 + Math.exp(3.59674)), 6);
  expect(bigGameChance("WR", { forecast: 10, fundamentals: 12, teammateOut: true, teamPoints: 18, snapsJumped: true })).toBeCloseTo(1 / (1 + Math.exp(3.2597 - 0.250181 + 0.269537 - 1.661124 - 0.227815 / 2 - 0.0945006)), 6);
  expect(usualChance("RB", 10)).toBeCloseTo(1 / (1 + Math.exp(3.03449 - 1.28683 + 0.20079)), 6);
  expect([0.1249, 0.2449, 0.25, 0.4].map(chanceText)).toEqual(["12%", "24%", "25%+", "25%+"]);
});

// One game with DEN expected to score this much, and the average team 22.
const withLine = (rows: Row[], team: number) => {
  const { m, data } = league(rows), game = (home: string, away: string, homePoints: number, awayPoints: number) => ({ week: WEEK, home, away, spread: homePoints - awayPoints, total: homePoints + awayPoints });
  return { m: { ...m, lines: { season: 2026, fetchedUTC: "2026-11-12T09:00:00Z", games: [game("DEN", "LV", team, 22), game("LA", "KC", 44 - team, 22)] } as unknown as LinesSnapshot }, data };
};
it("counts a teammate's absence by how much his team is expected to score", () => {
  expect([10, 14, 18, 22, 26, 30, 32, 40, null].map(absenceWeight)).toEqual([0, 0, 0.5, 1, 1.5, 2, 2.25, 2.25, 1]);
  const me: Row = { id: 1, forecast: 8 }, out: Row = { id: 2, total: null, facts: { share: 0.2 } };
  const chance = (rows: Row[], team: number) => { const { m, data } = withLine(rows, team); return weekRatings(m, data, NOW).players.get("1")!.bigGame!; };
  expect(chance([me, out], 14).chance).toBe(chance([me], 14).chance);
  expect([18, 22, 30].map((team) => chance([me, out], team).chance > chance([me, out], team - 2).chance)).toEqual([true, true, true]);
  // Without a teammate out, the line changes nothing; without a line, the absence counts fully.
  expect(chance([me], 14).chance).toBe(chance([me], 30).chance);
  expect(chance([me, out], 22).chance).toBe(rate([me, out]).players.get("1")!.bigGame!.chance);
  expect([17.75, 18].map((team) => chance([me, out], team).signs.map((s) => s.key))).toEqual([[], ["next_man_up"]]);
  // Only Next man up depends on the line.
  expect(chance([{ ...me, facts: { targets: 9 } }, out], 14).signs.map((s) => s.key)).toEqual(["heavy_workload"]);
});

it("shows what his team is expected to score", () => {
  const { m, data } = withLine([{ id: 1, forecast: 8 }, { id: 2, forecast: 8, team: "LAR" }, { id: 3, forecast: 8, team: "SEA" }], 18.5), map = playerMap(m, data, "1", NOW);
  const get = (id: string) => map.players.find((p) => p.id === id)!;
  expect(["1", "2", "3"].map((id) => teamPointsTag(get(id)))).toEqual([" · team 18.5", " · team 25.5", ""]);
  expect(["1", "2", "3"].map((id) => teamPointsText(get(id)))).toEqual([
    "Denver is expected to score 18.5. The average team this week: 22.0.", "The Rams are expected to score 25.5. The average team this week: 22.0.", "",
  ]);
});

it("needs a regular out and half the snaps for Next man up, but counts the absence either way", () => {
  const me: Row = { id: 1, forecast: 8 }, out: Row = { id: 2, total: null, facts: { share: 0.1 } };
  expect(signs([me, out])).toEqual(["next_man_up"]);
  expect(signs([me, { ...out, facts: { share: 0.099 } }])).toEqual([]);
  expect(signs([me, { ...out, facts: { share: 0.3, lastWeek: 7 } }])).toEqual(["next_man_up"]);
  expect(signs([me, { ...out, facts: { share: 0.3, lastWeek: 6 } }])).toEqual([]);
  expect(signs([me, { ...out, facts: { share: 0.5, games: 2 } }])).toEqual([]);
  expect(signs([me, { ...out, facts: { share: 0.5, games: 3 } }])).toEqual(["next_man_up"]);
  expect(signs([me, { ...out, team: "KC" }])).toEqual([]);
  expect(signs([me, { ...out, pos: "TE" }])).toEqual([]);
  // A regular who isn't in the workbook counts too.
  expect(signs([me, { ...out, inWorkbook: false }])).toEqual(["next_man_up"]);
  const bench: Row = { ...me, facts: { snaps: 0.49, seasonSnaps: 0.49 } };
  expect(signs([bench, out])).toEqual([]);
  expect(rate([bench, out]).players.get("1")!.bigGame!.chance).toBeGreaterThan(rate([bench]).players.get("1")!.bigGame!.chance);
  // A running back's regulars need a quarter of the work.
  expect(signs([{ ...me, pos: "RB" }, { ...out, pos: "RB", facts: { share: 0.24 } }])).toEqual([]);
  expect(signs([{ ...me, pos: "RB" }, { ...out, pos: "RB", facts: { share: 0.25 } }])).toEqual(["next_man_up"]);
});

it("marks heavy workload for receivers only, and a snap jump from 15 points", () => {
  expect(signs([{ id: 1, forecast: 8, facts: { targets: 9 } }])).toEqual(["heavy_workload"]);
  expect(signs([{ id: 1, forecast: 8, facts: { targets: 8.9, targetShare: 0.28 } }])).toEqual(["heavy_workload"]);
  expect(signs([{ id: 1, forecast: 8, facts: { targets: 8.9, targetShare: 0.279 } }])).toEqual([]);
  expect(signs([{ id: 1, pos: "RB", forecast: 8, facts: { targets: 12, targetShare: 0.4 } }])).toEqual([]);
  expect(signs([{ id: 1, forecast: 8, facts: { snaps: 0.75, seasonSnaps: 0.6 } }])).toEqual(["snaps_jumped"]);
  expect(signs([{ id: 1, forecast: 8, facts: { snaps: 0.74, seasonSnaps: 0.6 } }])).toEqual([]);
  expect(signs([{ id: 1, forecast: 8, facts: { snaps: null, seasonSnaps: 0.1 } }])).toEqual([]);
});

it("lets you mark a questionable regular as sitting, for the chances only", () => {
  const rows: Row[] = [{ id: 1, forecast: 8 }, { id: 2, forecast: 9, report: "Questionable", facts: { share: 0.2 } }];
  const before = rate(rows), after = rate(rows, ["2"]);
  expect(before.questionable).toEqual([{ id: "2", name: "Test Player2", pos: "WR" }]);
  expect(after.questionable).toEqual(before.questionable);
  expect(before.players.get("1")!.bigGame!.signs).toEqual([]);
  expect(after.players.get("1")!.bigGame!.signs[0].detail).toBe("Test Player2 out. He played 60% of snaps last game.");
  expect(after.players.get("1")!.bigGame!.chance).toBeGreaterThan(before.players.get("1")!.bigGame!.chance);
  expect(after.players.get("2")!.bigGame).toBeNull();
  const same = ({ bigGame, ...rest }: NonNullable<ReturnType<typeof after.players.get>>) => (void bigGame, rest);
  for (const id of ["1", "2"]) expect(same(after.players.get(id)!)).toEqual(same(before.players.get(id)!));
  expect(sittingText(["A"])).toBe("If A sits. This is your guess, and only this chart uses it.");
  expect(sittingText(["A", "B", "C"])).toBe("If A, B and C sit. This is your guess, and only this chart uses it.");
});

it("leaves out quarterbacks' chances, MPPG 0, injured players and files without the facts", () => {
  const r = rate([{ id: 1, pos: "QB", forecast: 18, espn: 18 }, { id: 2, espn: 0, forecast: 5 }, { id: 3, forecast: 9, report: "Out" }, { id: 4, forecast: 9 }, { id: 5 }]);
  expect(r.players.get("1")).toMatchObject({ bigGame: null, ranks: { mppg: 1 } });
  expect([r.players.has("2"), r.players.has("3"), r.players.has("4")]).toEqual([false, false, true]);
  // Without a forecast he still has MPPG and fundamentals, but no chance.
  expect(r.players.get("5")!.bigGame).toBeNull();
  const old = rate([{ id: 4, forecast: 9, facts: null }]);
  expect([old.hasFacts, old.players.get("4")!.bigGame]).toEqual([false, null]);
});

it("marks players startable by both and puts the lines between the last startable player and the next", () => {
  const rows = Array.from({ length: 14 }, (_, i): Row => ({ id: i + 1, pos: "TE", team: i % 2 ? "KC" : "DEN", espn: 30 - i, forecast: 30 - i, total: i === 0 ? 1 : 30 - i }));
  const { m, data } = league(rows), map = playerMap(m, data, "1", NOW), get = (id: string) => map.players.find((p) => p.id === id)!;
  expect(map.week.cutoffs.TE).toEqual({ mppg: 18.5, fundamentals: 17.5 });
  expect(map.week.cutoffs.WR).toBeNull();
  expect([get("1").marks.week, get("12").marks.week, get("13").marks.week]).toEqual([false, true, false]);
  expect(mapReason(get("1"), "week")).toBe("Startable by MPPG only.");
  expect(mapReason(get("12"), "week")).toBe("Startable by both: TE 12 in MPPG, TE 11 in fundamentals.");
  expect(mapReason(get("13"), "week")).toBe("Startable by fundamentals only.");
  expect(mapTitle(mapDots(map, "week", "TE"), "week", "TE")).toBe("Best of the week: TEs · 11 startable by both, 11 of them free");
});

it("orders the breakout list by chance and explains it", () => {
  const { m, data } = league([
    { id: 1, forecast: 8, owner: "1", facts: { targets: 10 } }, { id: 2, forecast: 8, total: 16, team: "KC" }, { id: 3, forecast: 8, total: 40, team: "KC" }, { id: 4, total: null, facts: { share: 0.2 } },
  ]), map = playerMap(m, data, "1", NOW), list = bigGameList(map, "WR", "all");
  expect(list.map((x) => [x.player.id, x.why])).toEqual([["3", "Strong fundamentals"], ["2", "Strong fundamentals"], ["1", "Next man up · Heavy workload"]]);
  expect(list[0].chance).toBe("25%+");
  expect(bigGameList(map, "WR", "1").map((x) => x.player.id)).toEqual(["1"]);
  expect(mapDots(map, "bigGame", "WR").find((d) => d.player.id === "3")!.y).toBe(0.25);
  expect(mapDomain(mapDots(map, "bigGame", "WR"), false, "bigGame").y).toEqual([0, 0.27]);
  expect(mapReason(list[0].player, "bigGame")).toBe(`25%+ chance of a big game. Usually ${list[0].usual} with his forecast.`);
  expect(mayHaveToSit(map, "WR")).toEqual([]);
});

it("shows who is trending, and who is cooling off behind the switch", () => {
  // Twelve steady tight ends, so places 13 to 18 need a jump of 4.
  const steady = Array.from({ length: 12 }, (_, i): Row => ({ id: i + 1, pos: "TE", average: 20 - i / 2 }));
  // Nine games: season average 8, last 3 at 10.8 means 6.6 before (up 4.2); at 10.6, 6.7 before (up 3.9).
  const ids = (extra: Row[], cooling = false) => { const { m, data } = league([...steady, ...extra]); return mapDots(playerMap(m, data, "1", NOW), "trend", "TE", cooling).map((d) => d.player.id); };
  expect(ids([{ id: 20, pos: "TE", average: 8, recent: 10.8 }])).toContain("20");
  expect(ids([{ id: 20, pos: "TE", average: 8, recent: 10.6 }])).not.toContain("20");
  expect(ids([{ id: 20, pos: "TE", average: 8, recent: 10.8, games: 5 }])).not.toContain("20");
  // Week 11: his team's last 2 games are Weeks 10 and 9, so one missed game is allowed and two are not.
  expect(ids([{ id: 20, pos: "TE", average: 8, recent: 10.8, last: 8 }])).not.toContain("20");
  expect(ids([{ id: 20, pos: "TE", average: 8, recent: 10.8, last: 9 }])).toContain("20");
  const cold: Row = { id: 21, pos: "TE", average: 12, recent: 4 };
  expect(ids([cold])).not.toContain("21");
  expect(ids([cold], true)).toEqual(["21"]);
  const { m, data } = league([...steady, cold]), map = playerMap(m, data, "1", NOW), dots = mapDots(map, "trend", "TE", true);
  expect(mapReason(dots[0].player, "trend")).toBe("16.0 a game before, 4.0 over his last 3.");
  expect([dots[0].marked, dots[0].arrow]).toEqual([true, 0]);
  expect(mapTitle(dots, "trend", "TE", true)).toBe("Cooling off: TEs · 1 player, 1 of them free");
  expect(mapDomain(dots, false, "trend").y[1]).toBeGreaterThanOrEqual(0.8);
});

it("names everyone on Trending, and only 14 marked players on a phone's weekly charts until you zoom in", () => {
  const rows = Array.from({ length: 20 }, (_, i): Row => ({ id: i + 1, forecast: 10, total: 20 - i / 2, team: `T${i}`, facts: { targets: 10 } })), { m, data } = league(rows), map = playerMap(m, data, "1", NOW);
  const named = (by: "bigGame" | "trend", phone: boolean, k = 1) => { const dots = mapDots(map, by, "WR"), zoom = { ...NO_ZOOM, k }; return placeDots(dots, mapScale(mapDomain(dots, false, by), zoom, { width: 375, height: 460 }, false), zoom, "all", null, by, phone).filter((d) => d.named).length; };
  expect([named("bigGame", false), named("bigGame", true), named("bigGame", true, 1.6), named("trend", true)]).toEqual([20, 14, 20, 20]);
});

it("keeps a player after kickoff with the ratings he had, and ignores who sits for his game", () => {
  const rows: Row[] = [{ id: 1, forecast: 8, score: 21.3 }, { id: 2, forecast: 9, report: "Questionable", facts: { share: 0.2 } }];
  const before = rate(rows, [], "2026-11-13T12:00:01Z"), after = rate(rows, [], "2026-11-13T12:00:00Z"), sat = rate(rows, ["2"], "2026-11-13T12:00:00Z");
  expect([before.players.get("1")!.played, before.questionable.length]).toEqual([null, 1]);
  // Kicked off at noon; the workbook is from 11:00.
  expect(after.players.get("1")!.played).toEqual({ score: null, ready: false });
  expect(after.questionable).toEqual([]);
  for (const id of ["1", "2"]) expect({ ...after.players.get(id)!, played: null }).toEqual(before.players.get(id));
  expect(after.cutoffs).toEqual(before.cutoffs);
  expect(sat).toEqual(after);
});

it("shows a real score only from a workbook refreshed 4 hours after kickoff", () => {
  const rows: Row[] = [{ id: 1, forecast: 8, score: 21.3 }, { id: 2, forecast: 8 }, { id: 3, forecast: 8, score: 0 }, { id: 4, forecast: 8, team: "KC", score: 5 }];
  const at = (refreshed: string) => { const { m, data } = league(rows, "2026-11-13T01:15:00Z", refreshed); return playerMap(m, data, "1", NOW); };
  const get = (map: ReturnType<typeof at>, id: string) => map.players.find((p) => p.id === id)!;
  const early = at("2026-11-13T05:14:59Z"), late = at("2026-11-13T05:15:00Z");
  expect(playedText(get(early, "1"))).toBe("His game has started. Import a newer workbook after it ends to see his score.");
  expect([get(early, "1"), get(late, "1"), get(late, "3")].map((p) => p.week!.played!.score)).toEqual([null, 21.3, 0]);
  expect(playedText(get(late, "1"))).toBe(`He scored 21.3 this week. MPPG was ${get(late, "1").week!.mppg.toFixed(1)}.`);
  expect(playedText(get(late, "2"))).toBe("Your workbook has no score for him this week.");
  // His game has no kickoff time, so he counts as still to play.
  expect([get(late, "4").week!.played, playedText(get(late, "4"))]).toEqual([null, ""]);
  expect(bigGameList(late, "WR", "all").map((x) => x.player.id)).toEqual(["4"]);
  expect(bigGameList(late, "WR", "all", true).map((x) => x.score).sort()).toEqual(["0.0", "21.3", "—"]);
});

it("counts only players still to play in the title, and draws started games behind with their scores", () => {
  const rows = Array.from({ length: 6 }, (_, i): Row => ({ id: i + 1, forecast: 10, espn: 20 - i, total: 20 - i, team: i < 2 ? "DEN" : "KC", score: i === 0 ? 14.2 : undefined, facts: { targets: 10 } }));
  const { m, data } = league(rows, "2026-11-13T01:15:00Z"), map = playerMap(m, data, "1", NOW), size = { width: 900, height: 640 };
  const place = (by: "week" | "bigGame" | "best") => { const dots = mapDots(map, by, "WR"); return placeDots(dots, mapScale(mapDomain(dots, false, by), NO_ZOOM, size, false), NO_ZOOM, "all", null, by); };
  expect(mapTitle(mapDots(map, "week", "WR"), "week", "WR")).toBe("Best of the week: WRs · 4 startable by both, 4 of them free · 2 more already started");
  expect(mapTitle(mapDots(map, "bigGame", "WR"), "bigGame", "WR")).toBe("Breakout games: WRs · 4 with a sign, 4 of them free · 2 more already started");
  expect(place("week").slice(0, 2).map((d) => [d.id, d.started, d.named]).sort()).toEqual([["1", true, true], ["2", true, true]]);
  expect(place("week").find((d) => d.id === "1")!.text).toMatch(/ 14\.2$/);
  expect(place("best").some((d) => d.started)).toBe(false);
  const all = league(rows.slice(0, 2), "2026-11-13T01:15:00Z"), done = playerMap(all.m, all.data, "1", NOW);
  expect(mapTitle(mapDots(done, "week", "WR"), "week", "WR")).toBe("Best of the week: WRs · every game has started");
  expect(mapNotice(done, "week")).toBeNull();
});

it("gives players below the tested pool their own chance, capped at 6%, with no signs and no usual chance", () => {
  expect(belowChance("WR", { forecast: 4.04, fundamentals: 5.5 })).toBeCloseTo(1 / (1 + Math.exp(4.61497 - 0.07271 * 4.04 - 0.37954 * 5.5)), 6);
  expect(belowChance("TE", { forecast: 0, fundamentals: 0 })).toBeCloseTo(1 / (1 + Math.exp(5.23269)), 6);
  expect(belowChance("RB", { forecast: 30, fundamentals: 30 })).toBe(0.0145);
  // Thirty-one TEs: the pool is the top 36, so the forecast of every TE counts. Ninety-one WRs leave the last one below.
  const rows = Array.from({ length: 91 }, (_, i): Row => ({ id: i + 1, forecast: 100 - i, total: i === 90 ? 9 : 10, facts: i === 90 ? { snaps: 0.66, seasonSnaps: 0.25 } : {} }));
  const { m, data } = league([...rows, { id: 200, pos: "RB", forecast: 1 }, { id: 201, pos: "RB" }]);
  const r = weekRatings(m, data, NOW), low = r.players.get("91")!.bigGame!;
  expect(r.players.get("90")!.bigGame!.below).toBe(false);
  expect(low).toMatchObject({ below: true, signs: [] });
  expect(shownChance({ ...low, chance: 0.2 })).toBe(BELOW_MAX);
  expect(shownChance({ ...low, below: false, chance: 0.2 })).toBe(0.2);
  expect([bigGameText({ ...low, chance: 0.0549 }, "WR"), bigGameText({ ...low, chance: 0.06 }, "TE"), bigGameText({ ...low, chance: 0.0145 }, "RB")]).toEqual(["5%", "6%+", "about 1%"]);
  // An RB pool of 72 leaves no one below with one RB; an RB without a forecast gets no chance.
  expect(r.players.get("200")!.bigGame!.below).toBe(false);
  expect(r.players.get("201")!.bigGame).toBeNull();
  const map = playerMap(m, data, "1", NOW), list = bigGameList(map, "WR", "all");
  const last = list.find((x) => x.player.id === "91")!;
  expect(last).toMatchObject({ below: true, usual: "", why: "Below the top 90: tested separately" });
  expect(mapReason(last.player, "bigGame")).toBe(`${last.chance} chance of a big game. His forecast ranks below the top 90 WRs, so this chance was tested separately.`);
  expect(mapDots(map, "bigGame", "WR").find((d) => d.player.id === "91")).toMatchObject({ marked: false });
  // The list orders by the chance it shows, so a capped 6% never passes a tested 7%.
  const shown = list.map((x) => shownChance(x.player.week!.bigGame!));
  expect(shown).toEqual([...shown].sort((x, y) => y - x));
  const capped = { ...low, chance: 0.3 }, tested = { ...low, below: false, chance: 0.07 };
  expect(shownChance(capped) < shownChance(tested)).toBe(true);
});

it("lists the week's best plays by MPPG, the started ones apart, and who is trending or cooling", () => {
  const rows = Array.from({ length: 14 }, (_, i): Row => ({ id: i + 1, pos: "TE", espn: 30 - i, forecast: 30 - i, total: i === 0 ? 1 : 30 - i }));
  const before = league(rows, "2026-11-13T12:00:01Z"), map = playerMap(before.m, before.data, "1", NOW), week = mapList(map, "week", "TE", "all");
  expect(week.map((r) => r.player.id).slice(0, 3)).toEqual(["1", "2", "3"]);
  expect(week[0].detail).toBe("TE v LV · fundamentals 1.0");
  expect(week.find((r) => r.player.id === "12")!.detail).toBe("TE v LV · fundamentals 19.0 · Startable by both");
  expect(mapList(map, "week", "TE", "all", false, true)).toEqual([]);
  const after = league(rows, "2026-11-13T12:00:00Z"), started = playerMap(after.m, after.data, "1", NOW);
  expect([mapList(started, "week", "TE", "all").length, mapList(started, "week", "TE", "all", false, true).length]).toEqual([0, 14]);
  const steady = Array.from({ length: 12 }, (_, i): Row => ({ id: i + 1, pos: "TE", average: 20 - i / 2 }));
  const t = league([...steady, { id: 20, pos: "TE", average: 8, recent: 10.8 }, { id: 21, pos: "TE", average: 12, recent: 4 }]), trend = playerMap(t.m, t.data, "1", NOW);
  expect(mapList(trend, "trend", "TE", "all")[0]).toMatchObject({ value: "10.8", detail: "6.6 a game before · +4.2" });
  expect(mapList(trend, "trend", "TE", "all", true).map((r) => [r.player.id, r.value, r.detail])).toEqual([["21", "4.0", "16.0 a game before · −12.0"]]);
});

it("skips a bye when counting his team's last 2 games, and fades players who are out or have no team", () => {
  const steady = Array.from({ length: 12 }, (_, i): Row => ({ id: i + 1, pos: "TE", average: 20 - i / 2 }));
  // A bye in Week 10: his team's last 2 games are Weeks 9 and 8.
  const withBye = (last: number) => { const { m, data } = league([...steady, { id: 20, pos: "TE", average: 8, recent: 10.8, last }]); m.players.find((p) => p.id === "20")!.bye = 10; return mapDots(playerMap(m, data, "1", NOW), "trend", "TE").map((d) => d.player.id); };
  expect(withBye(8)).toContain("20");
  expect(withBye(7)).not.toContain("20");
  const { m, data } = league([...steady, { id: 20, pos: "TE", average: 8, recent: 10.8, report: "Out" }, { id: 21, pos: "TE", average: 8, recent: 10.9 }, { id: 22, pos: "TE", average: 8, recent: 11 }]);
  m.players.find((p) => p.id === "21")!.nfl = "FA";
  const map = playerMap(m, data, "1", NOW), dots = mapDots(map, "trend", "TE"), get = (id: string) => dots.find((d) => d.player.id === id)!;
  expect([get("20").player.out, get("21").player.noTeam, get("22").player.noTeam]).toEqual([true, true, false]);
  expect([get("20").marked, get("21").marked, get("22").marked]).toEqual([false, false, true]);
  expect(mapList(map, "trend", "TE", "all").map((r) => r.player.id)).not.toContain("20");
  expect(mapList(map, "trend", "TE", "all").map((r) => r.player.id)).not.toContain("21");
  expect(mapTitle(dots, "trend", "TE")).toBe(`Trending: TEs · ${dots.length - 2} players, ${dots.length - 2} of them free`);
  expect([mapReason(get("20").player, "trend"), mapReason(get("21").player, "trend")]).toEqual(["Out this week, so he isn't counted as trending.", "Not on an NFL team, so he isn't counted here."]);
  const zoom = NO_ZOOM, placed = placeDots(dots, mapScale(mapDomain(dots, false, "trend"), zoom, { width: 1000, height: 500 }, false), zoom, "all", null, "trend");
  const at = (id: string) => placed.find((d) => d.id === id)!;
  expect([at("20").started, at("21").started, at("22").started]).toEqual([true, true, false]);
  expect([at("20").text, at("21").text]).toEqual(["Player20 (out)", "Player21 (no team)"]);
});
