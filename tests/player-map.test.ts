import { beforeAll, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { fundamentalsSchema } from "../src/storage/nflverse-data";
import type { CheckData, FormLine } from "../src/domain/start-check";
import { awayText, isFaded, isShown, LIST_FIRST, LIST_MOST, listTitle, mapDots, mapList, mapSuggestions, matchOrder, notFoundText, mapLines, mapNotice, mapReason, mapTitle, ordinal, playerMap, readMapChoice } from "../src/domain/view/player-map";
import { clampZoom, mapDomain, mapScale, nearestDot, NO_ZOOM, niceTicks, placeDots, placeNames, zoomAt, type PlacedDot } from "../src/domain/view/map-layout";

const size = { width: 1000, height: 500 };
const NOW = Date.parse("2026-11-13T12:00:00Z");
const NONE: CheckData = { fundamentals: null, weather: null };
let base: Model;
beforeAll(async () => { const d = await swapFinderFixture(20); base = evaluate(d, d.settings); });

interface Row { id: number; pos?: string; owner?: string; average: number; games?: number; recent?: number; expected?: number; forecast?: number; out?: boolean }
// A league of exactly these players. Expected PPG and the last 3 follow the average unless a case says otherwise.
function league(rows: Row[], week = 11): Model {
  const template = base.players.find((p) => p.pos === "WR" && p.owner === "0")!;
  const players = rows.map((r): Player => ({
    ...template, id: String(r.id), name: `Test Player${r.id}`, pos: (r.pos ?? "WR") as Player["pos"], owner: r.owner ?? "0", games: r.games ?? 10, bye: 5,
    actual: r.average, recent: r.recent ?? r.average, blendedExpected: r.expected ?? r.average,
  }));
  const contrib = { history: 0, usage: 0, lines: 0, qb: 0, other: 0 };
  const entries = Object.fromEntries(rows.filter((r) => r.forecast !== undefined).map((r) => [String(r.id), { model: r.forecast!, contrib, depthMove: "none", depthMultiplier: 1, qbUnconfirmed: false }]));
  const injured = Object.fromEntries(rows.filter((r) => r.out).map((r) => [String(r.id), { report: "Out", dnp: false, reserve: false, team: null }]));
  return {
    ...base, current: week, players, byId: new Map(players.map((p) => [p.id, p])),
    availability: { version: 1, season: 2026, week, entries: injured, injuriesUTC: null, rostersUTC: null, forecast: { week, runUTC: "2026-11-12T09:00:00Z", entries } } as unknown as Model["availability"],
  };
}
// Forty receivers on teams, averaging 60 down to 21 with a forecast to match.
const field = (change: Record<number, Partial<Row>> = {}): Row[] =>
  Array.from({ length: 40 }, (_, i) => ({ id: i + 1, owner: "2", average: 60 - i, forecast: 60 - i, ...change[i + 1] }));
const get = (m: Model, id: number, data = NONE) => playerMap(m, data, "1", NOW).players.find((p) => p.id === String(id))!;
function stats(m: Model, rows: { id: number; pos?: string; starter?: number; form?: FormLine[] }[]): CheckData {
  const qb = [{ key: "is_starter", group: "Role", label: "Expected starter", format: "num1", ranked: false, helps: true }];
  return { weather: null, fundamentals: fundamentalsSchema.parse({
    version: 1, season: 2026, week: m.current, runUTC: "2026-11-12T09:00:00Z", credit: "test", trainingRows: 1, base: {}, stats: { QB: qb, RB: [], WR: [], TE: [] }, playRates: {},
    rows: rows.map((r) => ({
      gsis: `g${r.id}`, espn: String(r.id), name: "Test", pos: r.pos ?? "WR", team: "DEN", opp: "LV", total: 10,
      groups: { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 },
      stats: r.pos === "QB" ? [[r.starter ?? null, null, 0]] : [], plays: { text: "Active", rate: null }, situations: [], since: null, signs: [], form: r.form ?? [], stash: null,
    })),
  }) };
}

it("marks a breakout at 8 places better than his season rank, not at 7, and never inside the startable ranks", () => {
  // Player 35 averages 35th best (26 points). A forecast of 34.5 ranks him 27th, 33.5 ranks him 28th.
  const eight = get(league(field({ 35: { forecast: 34.5 } })), 35);
  expect(eight.forecastPool).toEqual({ average: 35, forecast: 27 });
  expect(eight.marks.breakout).toBe(true);
  expect(mapReason(eight, "breakout")).toBe("Among WRs expected to play, he ranks 35th for the season. The forecast has him 27th.");
  expect(get(league(field({ 35: { forecast: 33.5 } })), 35).marks.breakout).toBe(false);
  // Thirtieth is a startable receiver however high the forecast; 31st is not.
  expect(get(league(field({ 30: { forecast: 99 } })), 30).marks.breakout).toBe(false);
  expect(get(league(field({ 31: { forecast: 99 } })), 31).marks.breakout).toBe(true);
});

it("leaves injured players out of the forecast and of the breakout ranks", () => {
  const m = league(field({ 35: { forecast: 34.5 }, 3: { out: true } })), hurt = get(m, 3);
  expect(hurt).toMatchObject({ out: true, forecast: null, forecastPool: null });
  expect(hurt.marks.breakout).toBe(false);
  expect(get(m, 35).forecastPool).toEqual({ average: 34, forecast: 26 });
  expect(mapDots(playerMap(m, NONE, "1", NOW), "breakout", "WR").some((d) => d.player.id === "3")).toBe(false);
  expect(mapDots(playerMap(m, NONE, "1", NOW), "best", "WR").some((d) => d.player.id === "3")).toBe(true);
});

it("uses a quarterback's forecast only when he is expected to start", () => {
  const m = league([{ id: 1, pos: "QB", average: 20, forecast: 18 }, { id: 2, pos: "QB", average: 10, forecast: 12 }]);
  const data = stats(m, [{ id: 1, pos: "QB", starter: 1 }, { id: 2, pos: "QB", starter: 0 }]);
  expect(get(m, 1, data).forecast).toBe(18);
  expect(get(m, 2, data).forecast).toBeNull();
  expect(get(m, 1).forecast).toBeNull();
});

it("marks free agents who beat at least a quarter of the players on teams", () => {
  const owned = [10, 11, 12, 13].map((average, i) => ({ id: i + 1, owner: "2", average }));
  const m = league([...owned, { id: 5, average: 10.5 }, { id: 6, average: 9 }, { id: 7, owner: "1", average: 20 }]);
  // Five players are on teams, so one is under a quarter and two are enough.
  expect(get(m, 5)).toMatchObject({ beats: 1, owned: 5, free: true });
  expect(get(m, 5).marks.best).toBe(false);
  const better = get(league([...owned, { id: 5, average: 11.5 }, { id: 7, owner: "1", average: 20 }]), 5);
  expect(better.marks.best).toBe(true);
  expect(mapReason(better, "best")).toBe("Expected to outscore 2 of the 5 WRs on teams.");
  expect(get(m, 7)).toMatchObject({ mine: true, free: false });
  expect(get(m, 7).marks.best).toBe(false);
  expect(playerMap(m, NONE, "1", NOW).typical).toEqual({ QB: null, RB: null, WR: 12, TE: null });
  expect(get(league([{ id: 1, average: 10 }]), 1).marks.best).toBe(false);
});

it("marks who should climb or slip 8 places, and starters who missed 3 games after the bye is counted", () => {
  const climb = get(league(field({ 20: { expected: 50.5 } })), 20), slip = get(league(field({ 5: { expected: 40.5 } })), 5);
  expect([climb.marks.ranks, climb.arrows.ranks, mapReason(climb, "ranks")]).toEqual([true, 1, "Should climb from 20th to 11th."]);
  expect([slip.marks.ranks, slip.arrows.ranks]).toEqual([true, -1]);
  // Week 11 with the bye in Week 5: 9 games so far. Six games is 3 missed, seven is 2.
  const missed = get(league(field({ 8: { games: 6 } })), 8);
  expect(missed.marks.points).toBe(true);
  expect(mapReason(missed, "points")).toBe(`Only 6 games: 8th in points a game, ${ordinal(missed.ranks.total)} in total.`);
  expect(get(league(field({ 8: { games: 7 } })), 8).marks.points).toBe(false);
});

it("shows the form lines from his player card", () => {
  const m = league(field()), slump: FormLine = { key: "long_slump", tone: "bad", title: "Scoring is down since Week 7", detail: "x" };
  expect(mapLines(m, stats(m, [{ id: 2, form: [slump] }]), "2")).toEqual([{ title: "Scoring is down since Week 7", good: false }]);
});

it("needs 4 games, keeps a missing number missing, and says what isn't loaded", () => {
  const m = league([{ id: 1, owner: "2", average: 12, games: 3 }, { id: 2, owner: "2", average: 0, games: 4 }]), map = playerMap(m, NONE, "1", NOW);
  expect(map.players.map((p) => p.id)).toEqual(["2"]);
  expect(map.players[0]).toMatchObject({ average: 0, forecast: null });
  expect(mapDots(map, "breakout", "WR")).toEqual([]);
  expect(mapDots(map, "best", "WR")).toHaveLength(1);
  expect(mapNotice(map, "breakout")).toBeNull();
  expect(mapNotice(map, "week")).toContain("needs this week's fundamentals");
  expect(mapNotice(playerMap({ ...m, availability: null }, NONE, "1", NOW), "breakout")).toContain("needs this week's forecast");
  expect(mapNotice(playerMap(league([]), NONE, "1", NOW), "best")).toBe("The map needs players with at least 4 games.");
});

it("writes the titles and restores only a valid choice", () => {
  const map = playerMap(league(field({ 35: { forecast: 34.5, owner: "0" } })), NONE, "1", NOW);
  expect(mapTitle(mapDots(map, "breakout", "WR"), "breakout", "WR")).toBe("Rising players: WRs · 1 to look at, 1 of them a free agent");
  expect(mapTitle(mapDots(map, "best", "All"), "best", "All")).toBe("Best available: all positions · 0 free agents to look at");
  expect(readMapChoice({}, ["1", "2"])).toEqual({ by: "week", position: "RB", show: "all", cooling: false });
  expect(readMapChoice({ scoutingMapBy: "ranks", scoutingMapPosition: "All", scoutingMapShow: "2" }, ["1", "2"])).toEqual({ by: "ranks", position: "All", show: "2", cooling: false });
  expect(readMapChoice({ scoutingMapBy: "form", scoutingMapCooling: "on" }, ["1"])).toMatchObject({ by: "trend", cooling: true });
  expect(readMapChoice({ scoutingMapBy: "bigGame", scoutingMapPosition: "QB" }, ["1"]).position).toBe("WR");
  expect(readMapChoice({ scoutingMapBy: "x", scoutingMapPosition: "K", scoutingMapShow: "9" }, ["1", "2"])).toEqual({ by: "week", position: "RB", show: "all", cooling: false });
  expect(map.players.filter((p) => isShown(p, "free")).map((p) => p.id)).toEqual(["35"]);
  expect([1, 2, 3, 4, 11, 12, 13, 21, 112].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "112th"]);
});

it("names marked players, everyone you chose to show, and everyone else once you zoom in", () => {
  const dots = mapDots(playerMap(league(field({ 35: { forecast: 34.5, owner: "0" }, 2: { owner: "1" } })), NONE, "1", NOW), "breakout", "WR");
  const at = (k: number, show = "all", selected: string | null = null) => placeDots(dots, mapScale(mapDomain(dots, false), { k, tx: 0, ty: 0 }, size, false), { k, tx: 0, ty: 0 }, show, selected);
  const named = (list: PlacedDot[]) => list.filter((d) => d.named).map((d) => d.id).sort();
  expect(named(at(1))).toEqual(["35"]);
  expect(at(1).at(-1)).toMatchObject({ id: "35", marked: true, text: "▲ Player35" });
  expect(named(at(1, "all", "7"))).toEqual(["35", "7"]);
  expect(named(at(1.3))).toEqual(["2", "35"]);
  expect(named(at(1.6))).toHaveLength(dots.length);
  const mine = at(1, "1");
  expect(named(mine)).toEqual(["2"]);
  expect(mine.filter((d) => d.shown)).toHaveLength(1);
  expect(mine).toHaveLength(dots.length);
});


it("zooms around the pointer, stops at 1 and 10 times, and never drags past the edge", () => {
  const domain = { x: [0, 10] as [number, number], y: [0, 10] as [number, number] }, at = (z: typeof NO_ZOOM) => mapScale(domain, z, size, false);
  const before = at(NO_ZOOM), zoomed = zoomAt(NO_ZOOM, 2, before.x(4), before.y(6), size);
  expect(zoomed.k).toBe(2);
  expect(at(zoomed).x(4)).toBeCloseTo(before.x(4));
  expect(at(zoomed).y(6)).toBeCloseTo(before.y(6));
  expect(zoomAt(zoomed, 100, 500, 250, size).k).toBe(10);
  expect(zoomAt(zoomed, 0.01, 500, 250, size)).toEqual(NO_ZOOM);
  expect(clampZoom({ k: 2, tx: 500, ty: -9999 }, size)).toEqual({ k: 2, tx: 0, ty: -440 });
});

it("puts rank 1 at the top right and draws only whole ranks", () => {
  const domain = mapDomain([{ x: 1, y: 1 }, { x: 40, y: 30 }], true), scale = mapScale(domain, { k: 10, tx: 0, ty: 0 }, size, true), full = mapScale(domain, NO_ZOOM, size, true);
  expect(full.x(1)).toBeGreaterThan(full.x(40));
  expect(full.y(1)).toBeLessThan(full.y(40));
  expect([...scale.ticksX, ...scale.ticksY, ...full.ticksX].every((t) => t >= 1 && Number.isInteger(t))).toBe(true);
  expect(niceTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
  expect(niceTicks(3, 3, 5)).toEqual([]);
  expect(mapDomain([{ x: 5, y: 5 }], false).x[1]).toBeGreaterThan(5);
});

it("never lets two names overlap, gives a crowded marked player a line, and finds the nearest dot within 24 pixels", () => {
  const dot = (i: number, marked: boolean): PlacedDot => ({ id: `${i}`, x: 400 + (i % 4) * 12, y: 250 + Math.floor(i / 4) * 12, marked, shown: true, started: false, named: true, selected: false, priority: marked ? 20 - i / 100 : 0, text: "Longname" });
  const names = placeNames(Array.from({ length: 12 }, (_, i) => dot(i, i < 8)), 1, size);
  expect(names.filter((n) => Number(n.id) < 8)).toHaveLength(8);
  expect(names.some((n) => n.leader)).toBe(true);
  const boxes = names.map((n) => { const w = 8 * 6.7; const x = n.anchor === "end" ? n.x - w : n.anchor === "middle" ? n.x - w / 2 : n.x; return [x, n.y - 11, x + w, n.y + 3]; });
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]).toBe(false);
  expect(nearestDot([{ x: 10, y: 10 }, { x: 20, y: 10 }], 17, 10)).toEqual({ x: 20, y: 10 });
  expect(nearestDot([{ x: 10, y: 10 }], 40, 10)).toBeNull();
});

it("suggests only players on this map, position and Show choice, best match first, and says why a name isn't there", () => {
  const m = league([{ id: 11, average: 9 }, { id: 12, average: 12 }, { id: 13, pos: "TE", average: 20, forecast: 20 }, { id: 14, owner: "2", average: 15 }, { id: 15, average: 30, games: 2 }, { id: 16, pos: "K", average: 8 }]);
  const map = playerMap(m, NONE, "1", NOW), ids = (list: { id: string }[]) => list.map((p) => p.id);
  expect(ids(mapSuggestions(map, "best", "WR", "all", "player1"))).toEqual(["14", "12", "11"]);
  expect(ids(mapSuggestions(map, "best", "WR", "free", " PLAYER1 "))).toEqual(["12", "11"]);
  expect(ids(mapSuggestions(map, "best", "All", "all", "player13"))).toEqual(["13"]);
  expect(mapSuggestions(map, "best", "WR", "all", "p")).toEqual([]);
  const names = (list: string[]) => list.map((name) => ({ name }));
  expect(matchOrder(names(["Amon-Ra St. Brown", "Brown Jr.", "Marquise Brown"]), "brow").map((x) => x.name)).toEqual(["Brown Jr.", "Amon-Ra St. Brown", "Marquise Brown"]);
  expect(matchOrder(names(Array.from({ length: 12 }, (_, i) => `Name ${i}`)), "name")).toHaveLength(8);
  expect(notFoundText(m, map, "best", "WR", "all", "player13")).toBe("Test Player13 is a TE. Choose TE or All to find him.");
  expect(notFoundText(m, map, "best", "WR", "free", "player14")).toBe("Show is hiding Test Player14. Choose Everyone to find him.");
  expect(notFoundText(m, map, "best", "WR", "all", "player15")).toBe("Test Player15 has played 2 games. The map needs 4.");
  expect(notFoundText(m, map, "breakout", "WR", "all", "player11")).toBe("Test Player11 has no forecast this week.");
  expect(notFoundText(m, map, "best", "All", "all", "player16")).toBe("Test Player16 is a K. The map has QBs, RBs, WRs and TEs.");
  expect(notFoundText(m, map, "best", "WR", "all", "zz")).toBe('No one here matches "zz".');
});

it("lists each season map's players in its own order", () => {
  const m = league([{ id: 11, average: 9 }, { id: 12, average: 12 }, { id: 14, owner: "2", average: 15 }]), map = playerMap(m, NONE, "1", NOW);
  // Best free agents ignores Show; Most points follows it.
  expect(mapList(map, "best", "WR", "2").map((r) => [r.player.id, r.value, r.detail])).toEqual([["12", "12.0", "Season 12.0 · beats 0 of 1 WRs on teams"], ["11", "9.0", "Season 9.0 · beats 0 of 1 WRs on teams"]]);
  expect(mapList(map, "points", "WR", "all").map((r) => [r.player.id, r.value, r.detail])).toEqual([["14", "150.0", "15.0 a game · 10 games"], ["12", "120.0", "12.0 a game · 10 games"], ["11", "90.0", "9.0 a game · 10 games"]]);
  expect(mapList(map, "points", "WR", "2").map((r) => r.player.id)).toEqual(["14"]);
  // Position ranks and Rising players list only big marks; in All, each line starts with the position.
  // Player 5 slipping below 20 lifts player 20 one more place.
  const ranks = playerMap(league(field({ 20: { expected: 50.5 }, 5: { expected: 40.5 } })), NONE, "1", NOW);
  expect(mapList(ranks, "ranks", "WR", "all").map((r) => [r.player.id, r.value, r.detail])).toEqual([["5", "▼ 15", "5th now, 20th from here"], ["20", "▲ 10", "20th now, 10th from here"]]);
  expect(mapList(ranks, "ranks", "All", "all")[0].detail).toBe("WR · 5th now, 20th from here");
  const rising = playerMap(league(field({ 35: { forecast: 34.5 } })), NONE, "1", NOW);
  expect(mapList(rising, "breakout", "WR", "all").map((r) => [r.player.id, r.value, r.detail])).toEqual([["35", "27th", "Season 35th, forecast 27th"]]);
  expect([listTitle("ranks"), listTitle("trend"), listTitle("trend", true), LIST_FIRST, LIST_MOST]).toEqual(["Biggest moves", "Hottest lately", "Cooling off fastest", 8, 25]);
});

it("fades only players without a team on Best available and Position ranks; injured free agents stay", () => {
  const m = league([...field({ 5: { expected: 40.5 } }), { id: 50, average: 30, expected: 45 }, { id: 51, average: 29, expected: 44, out: true }]);
  m.players.find((p) => p.id === "50")!.nfl = "FA";
  m.players.find((p) => p.id === "5")!.nfl = "FA";
  const map = playerMap(m, NONE, "1", NOW), get = (id: string) => map.players.find((p) => p.id === id)!;
  expect([get("50").marks.best, get("51").marks.best]).toEqual([false, true]);
  expect(mapList(map, "best", "WR", "all").map((r) => r.player.id)).toEqual(["51"]);
  expect([get("5").marks.ranks, get("5").arrows.ranks]).toEqual([false, 0]);
  expect(mapList(map, "ranks", "WR", "all").map((r) => r.player.id)).not.toContain("5");
  expect([isFaded(get("50"), "best"), isFaded(get("51"), "best"), isFaded(get("51"), "trend"), isFaded(get("50"), "points")]).toEqual([true, false, true, false]);
  expect([awayText(get("50")), awayText(get("51")), awayText(get("1"))]).toEqual([" (no team)", " (out)", ""]);
});
