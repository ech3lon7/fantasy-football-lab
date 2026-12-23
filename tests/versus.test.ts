import { expect, it } from "vitest";
import { fixture, swapFinderFixture } from "./fixtures";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { calculateMppg } from "../src/domain/mppg";
import { headToHead, type FundamentalsData, type FundamentalsRow } from "../src/domain/fundamentals";
import { outscoreProbability } from "../src/domain/view/odds";
import { fundamentalsSchema } from "../src/storage/nflverse-data";
import { addToVersus, replaceInVersus, swapStart, swapStrip, versusBoard, versusIds, versusPresent, versusSuggestions, versusWaiting } from "../src/domain/view/versus";

const defs = [
  { key: "tshare", group: "Role", label: "Target share, season", format: "pct", ranked: true },
  { key: "implied", group: "Game", label: "Team's implied points", format: "num1", ranked: true },
  { key: "vac_tgt", group: "Depends on", label: "Target share of pass-catchers out", format: "pct", ranked: false },
] as const;

async function model(): Promise<Model> {
  const d = await swapFinderFixture(20);
  return evaluate(d, d.settings);
}
function row(p: Player, total: number | null, role: number, implied: number | null, extra: Partial<FundamentalsRow> = {}): FundamentalsRow {
  return {
    gsis: `g${p.id}`, espn: p.id, name: p.name, pos: p.pos as FundamentalsRow["pos"], team: `T${p.id}`, opp: "OPP", total,
    groups: { Role: role, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 },
    stats: [[0.2, 5, role], [implied, 1, 0], [0, null, 0]], plays: { text: "Active", rate: null }, situations: [], since: null, ...extra,
  };
}
const file = (m: Model, rows: FundamentalsRow[], base: Record<string, number> = {}): FundamentalsData => fundamentalsSchema.parse({
  version: 1, season: 2026, week: m.current, runUTC: "2026-12-17T09:00:00Z", credit: "test", trainingRows: 1, base,
  stats: Object.fromEntries(["QB", "RB", "WR", "TE"].map((pos) => [pos, defs])), playRates: {}, rows,
});
// Players at one position with different MPPGs, highest first.
function byMppg(m: Model, pos: string, n: number): Player[] {
  const seen = new Set<number>();
  const list = m.players.filter((p) => p.pos === pos).map((p) => ({ p, v: calculateMppg(m, p).value }))
    .filter((x) => x.v !== null && !seen.has(x.v) && seen.add(x.v)).sort((a, b) => b.v! - a.v!).slice(0, n).map((x) => x.p);
  expect(list).toHaveLength(n);
  return list;
}

it("keeps players in the order added, and asks who leaves instead of dropping one", () => {
  expect(addToVersus([], "1")).toEqual({ ids: ["1"], full: false });
  expect(addToVersus(["1", "2", "3"], "4")).toEqual({ ids: ["1", "2", "3", "4"], full: false });
  expect(addToVersus(["1", "2", "3", "4"], "5")).toEqual({ ids: ["1", "2", "3", "4"], full: true });
  expect(addToVersus(["1", "2", "3", "4"], "2")).toEqual({ ids: ["1", "2", "3", "4"], full: false });
  expect(replaceInVersus(["1", "2", "3", "4"], "2", "5")).toEqual(["1", "5", "3", "4"]);
  expect(replaceInVersus(["1", "2"], "1", "2")).toEqual(["1", "2"]);
  expect(versusIds("1,,1,2")).toEqual(["1", "2"]);
});

it("doesn't let a saved player who is no longer in the snapshot take a place", async () => {
  const m = await model(), [a, b, c] = byMppg(m, "WR", 3);
  const ids = versusPresent(m, `gone,${a.id},${b.id},${c.id}`);
  expect(ids).toEqual([a.id, b.id, c.id]);
  expect(addToVersus(ids, "new").full).toBe(false);
  expect(versusPresent(m, "")).toEqual([]);
});

it("offers the owner's players at a position, then the five best free agents there", async () => {
  const m = await model(), value = (p: Player) => calculateMppg(m, p).value;
  for (const p of m.players.filter((x) => x.owner === "2")) p.owner = "0";
  const out = m.players.find((p) => p.owner === "1" && p.pos === "WR")!;
  out.out = true;
  const gone = m.players.filter((p) => p.owner === "0" && p.pos === "WR").sort((a, b) => (value(b) ?? -1) - (value(a) ?? -1))[0];
  gone.out = true;
  for (const p of m.players) p.mppg = value(p);
  for (const position of ["WR", "FLEX", "K"] as const) {
    const fits = (p: Player) => (position === "FLEX" ? ["RB", "WR", "TE"].includes(p.pos) : p.pos === position);
    const strip = swapStrip(m, "1", position);
    expect(strip.mine.map((p) => p.id).sort()).toEqual(m.players.filter((p) => p.owner === "1" && fits(p)).map((p) => p.id).sort());
    const best = m.players.filter((p) => p.owner === "0" && fits(p)).map(value).filter((v) => v !== null).sort((a, b) => b! - a!).slice(0, 5);
    expect(best.length).toBeGreaterThan(0);
    expect(strip.free.map((p) => p.mppg)).toEqual(best);
    for (const p of [...strip.mine, ...strip.free]) expect(p.mppg).toBe(value(m.byId.get(p.id)!));
  }
  // Someone who isn't playing stays on the strip, last, with the reason; a free agent who isn't playing is left out.
  const { mine, free } = swapStrip(m, "1", "WR");
  expect(mine[mine.length - 1]).toMatchObject({ id: out.id, mppg: null, noMppg: "Out", short: "Out" });
  expect(mine[0]).toMatchObject({ noMppg: null, short: null });
  expect(free.map((p) => p.id)).not.toContain(gone.id);
  // Without a team of your own, only the free agents.
  expect(swapStrip(m, "", "WR").mine).toEqual([]);
});

it("opens the strip on the leader's position, and shows whoever is waiting", async () => {
  const m = await model(), [wr] = byMppg(m, "WR", 1), [rb] = byMppg(m, "RB", 1);
  expect(swapStart(m, [])).toBe("FLEX");
  expect(swapStart(m, [wr.id])).toBe("WR");
  const lead = versusBoard(m, null, [wr.id, rb.id])!.players[0];
  expect(swapStart(m, [wr.id, rb.id])).toBe(lead.pos);
  expect(versusWaiting(m, [wr.id])).toMatchObject([{ id: wr.id, name: wr.name, pos: "WR" }]);
  m.byId.get(wr.id)!.bye = m.current;
  expect(versusWaiting(m, [wr.id])[0]).toMatchObject({ mppg: null, noMppg: "Bye week", short: "Bye" });
});

it("orders by MPPG, measures everyone against the player to beat, and matches the head-to-head", async () => {
  const m = await model(), [a, b, c] = byMppg(m, "WR", 3);
  const data = file(m, [row(a, 14, 2, 24), row(b, 12, 5, 28), row(c, 10, 1, 20)]);
  const board = versusBoard(m, data, [c.id, a.id, b.id])!;
  expect(board.players.map((p) => p.id)).toEqual([a.id, b.id, c.id]);
  expect(board.beat).toBe(a.id);
  expect(board.players[0].chance).toBeNull();
  expect(board.players[1].mppgGap).toMatch(/behind$/);
  const role = board.groups.find((g) => g.name === "Role")!;
  expect(role.lanes.map((l) => [l.id, l.edge, l.toward, l.share])).toEqual([[b.id, 3, "other", 1], [c.id, 1, "beat", 1 / 3]]);
  // Another player to beat keeps the order and turns the bars round; each edge is the one the head-to-head gives.
  const again = versusBoard(m, data, [a.id, b.id, c.id], b.id)!;
  expect(again.players.map((p) => p.id)).toEqual([a.id, b.id, c.id]);
  const lane = again.groups.find((g) => g.name === "Role")!.lanes[0];
  expect(lane).toMatchObject({ id: a.id, toward: "beat" });
  expect(lane.edge).toBeCloseTo(Math.abs(headToHead(m, data, a.id, b.id)!.groups[0].edge), 9);
  // Role and team points: ranks, and the best of each marked once.
  expect(board.players.map((p) => p.role!.rank)).toEqual([2, 1, 3]);
  expect(board.players.map((p) => p.role!.best)).toEqual([false, true, false]);
  expect(board.players.map((p) => [p.team!.points, p.team!.rank, p.team!.best])).toEqual([[24, "2nd", false], [28, "1st", true], [20, "3rd", false]]);
});

it("gives each player's chance to outscore the player to beat", async () => {
  const d = await fixture([12, 18, 24]), m = evaluate(d, d.settings);
  const [a, b] = m.players.filter((p) => calculateMppg(m, p).spread !== null);
  const board = versusBoard(m, null, [a.id, b.id])!, other = board.players.find((p) => !p.beat)!;
  const of = (id: string) => { const q = calculateMppg(m, m.byId.get(id)!); return { mean: q.value, spread: q.spread }; };
  expect(other.chance).not.toBeNull();
  expect(other.chance).toBeCloseTo(outscoreProbability(of(other.id), of(board.beat))!, 9);
  expect(versusBoard(m, null, [a.id, b.id], other.id)!.players.find((p) => !p.beat)!.chance).toBeCloseTo(1 - other.chance!, 9);
  // With two players both chances show, and as shown they add up to 100%; with three there is no single opponent.
  expect(Math.round(board.beatChance! * 100) + Math.round(other.chance! * 100)).toBe(100);
  const third = m.players.find((p) => p.id !== a.id && p.id !== b.id)!;
  expect(versusBoard(m, null, [a.id, b.id, third.id])!.beatChance).toBeNull();
});

it("says Start only when MPPG and the fundamentals share a leader", async () => {
  const m = await model(), [a, b] = byMppg(m, "WR", 2), ids = [a.id, b.id];
  const banner = (rows: FundamentalsRow[]) => versusBoard(m, file(m, rows), ids)!.banner;
  expect(banner([row(a, 14, 1, 24), row(b, 12, 1, 24)])).toMatchObject({ kind: "start", title: expect.stringMatching(/^Start /), why: expect.stringContaining("fundamentals by 2.0") });
  expect(banner([row(a, 12, 1, 24), row(b, 14, 1, 24)])).toMatchObject({ kind: "close", why: expect.stringContaining("Lineups keep using MPPG.") });
  expect(banner([row(a, 12, 1, 24), row(b, 12.01, 1, 24)])).toMatchObject({ kind: "start", why: expect.stringContaining("Fundamentals are even.") });
  // One player without fundamentals: MPPG alone decides, and he is named.
  const alone = banner([row(b, 14, 1, 24)]);
  expect(alone.kind).toBe("start");
  expect(alone.why).toMatch(/No fundamentals for .+\.$/);
  expect(banner([row(a, 14, 1, 24, { plays: { text: "Questionable, limited practice", rate: null } }), row(b, 12, 1, 24)]).why).toContain("Questionable, limited practice.");
});

it("never makes a player without an MPPG the player to beat, and gives no pick when only one plays", async () => {
  const m = await model(), [a, b, c] = byMppg(m, "WR", 3);
  m.byId.get(a.id)!.out = true;
  const data = file(m, [row(a, 20, 5, 24), row(b, 12, 1, 24), row(c, 11, 1, 24)]);
  const board = versusBoard(m, data, [a.id, b.id, c.id], a.id)!;
  expect(board.beat).toBe(b.id);
  expect(board.players[2]).toMatchObject({ id: a.id, mppg: null, at: null, strip: null, chance: null, mppgGap: null, noMppg: "Out", canBeat: false });
  // His fundamentals are still shown but never decide the banner.
  expect(board.players[2].fundamentals!.total).toBe(20);
  expect(board.banner.kind).toBe("start");
  expect(versusBoard(m, data, [a.id, b.id])!.banner).toMatchObject({ kind: "none", title: "No pick", why: expect.stringContaining("Out") });
});

it("keeps missing apart from zero", async () => {
  const m = await model(), [a, b] = byMppg(m, "WR", 2);
  m.byId.get(b.id)!.recent = null;
  const none = versusBoard(m, null, [a.id, b.id])!;
  expect(none.groups).toEqual([]);
  expect(none.players[0]).toMatchObject({ role: null, fundamentals: null });
  expect(none.numbers.find((r) => r.label === "Recent PPG")!.cells[1]).toEqual({ text: null, best: false });
  // The player to beat has no fundamentals: the stats stay, with no edges.
  const part = versusBoard(m, file(m, [row(b, 12, 3, null)]), [a.id, b.id])!;
  expect(part.groups[0].lanes).toEqual([{ id: b.id, edge: null, toward: null, share: 0 }]);
  expect(part.groups[0].stats[0].cells[0]).toBeNull();
  expect(part.groups[0].stats[0].cells[1]).not.toBeNull();
  expect(versusBoard(m, null, [a.id, "nope"])).toBeNull();
});

it("adds the position average for players at different positions, and ranks each role within its position", async () => {
  const m = await model(), [wr] = byMppg(m, "WR", 1), [rb] = byMppg(m, "RB", 1);
  const board = versusBoard(m, file(m, [row(wr, 12, 1, 24), row(rb, 11, 9, 24)], { WR: 8, RB: 9 }), [wr.id, rb.id])!;
  expect(board.groups[board.groups.length - 1]).toMatchObject({ name: "Position average", lanes: [{ edge: 1 }] });
  expect(board.players.map((p) => [p.role!.rank, p.role!.best])).toEqual([[1, false], [1, false]]);
});

it("suggests players who aren't already compared", async () => {
  const m = await model(), [a] = byMppg(m, "WR", 1);
  expect(versusSuggestions(m, [], a.name).map((p) => p.id)).toContain(a.id);
  expect(versusSuggestions(m, [a.id], a.name).map((p) => p.id)).not.toContain(a.id);
  expect(versusSuggestions(m, [], "a")).toEqual([]);
});
