import { expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { calculateMppg } from "../src/domain/mppg";
import { weeklyLineup } from "../src/domain/lineups";
import { fundamentalsSchema } from "../src/storage/nflverse-data";
import {
  challengerBars, formatStat, fundamentalsNotice, groupStats, headToHead, shortName, situationChips, starterComparisons, usableFundamentals,
  type Comparison, type FundamentalsData, type FundamentalsRow,
} from "../src/domain/fundamentals";

const GROUPS = ["Role", "Scoring chances", "Efficiency", "Matchup", "Game", "Depends on"] as const;
const defs = [
  { key: "tshare", group: "Role", label: "Target share, season", format: "pct", ranked: true },
  { key: "tdshare", group: "Scoring chances", label: "Share of team touchdowns", format: "pct", ranked: true },
  { key: "epa_tgt", group: "Efficiency", label: "Expected points added per target", format: "snum2", ranked: true },
  { key: "def_resid", group: "Matchup", label: "Opponent's points allowed", format: "snum1", ranked: true },
  { key: "implied", group: "Game", label: "Team's implied points", format: "num1", ranked: true },
  { key: "qdnp", group: "Depends on", label: "Questionable and did not practice", format: "flag", ranked: false },
  { key: "vac_car", group: "Depends on", label: "Carry share of runners out", format: "pct", ranked: false },
  { key: "t_snap", group: "Depends on", label: "Snap share trend", format: "spct", ranked: false },
] as const;

async function model(): Promise<Model> {
  const d = await swapFinderFixture(20);
  return evaluate(d, d.settings);
}

function row(p: Player, total: number | null, extra: Partial<FundamentalsRow> = {}): FundamentalsRow {
  return {
    gsis: `g${p.id}`, espn: p.id, name: p.name, pos: p.pos as FundamentalsRow["pos"], team: "TST", opp: "OPP", total,
    groups: { Role: 1, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0.3 },
    stats: [[0.27, 6, 1], [0.1, 20, 0], [0.12, 3, 0], [-1, 40, 0], [24.5, 2, 0], [0, null, 0.1], [0.45, null, 0.4], [0.03, null, 0.02]],
    plays: { text: "Active", rate: null }, situations: [], since: null, ...extra,
  };
}

function data(m: Model, rows: FundamentalsRow[], week = m.current, base: Record<string, number> = {}): FundamentalsData {
  return fundamentalsSchema.parse({
    version: 1, season: 2026, week, runUTC: "2026-12-17T09:00:00Z", credit: "test", trainingRows: 1, base,
    stats: Object.fromEntries(["QB", "RB", "WR", "TE"].map((pos) => [pos, defs])), playRates: { Full: 92 }, rows,
  });
}

const fantasy = (m: Model, team: string) => m.players.filter((p) => p.owner === team && ["QB", "RB", "WR", "TE"].includes(p.pos));

it("uses only this workbook's week and explains another week's file", async () => {
  const m = await model();
  const p = fantasy(m, "1")[0];
  expect(usableFundamentals(data(m, [row(p, 10)]), m)).not.toBeNull();
  const other = data(m, [row(p, 10)], m.current + 1);
  expect(usableFundamentals(other, m)).toBeNull();
  expect(fundamentalsNotice(other, m)).toBe(`Fundamentals are for Week ${m.current + 1}; your workbook is Week ${m.current}.`);
  expect(fundamentalsNotice(null, m)).toBeNull();
  const fresh = data(m, [row(p, 10)]);
  expect(fundamentalsNotice(fresh, m, Date.parse("2026-12-18T20:00:00Z"))).toBeNull();
  expect(fundamentalsNotice(fresh, m, Date.parse("2026-12-18T22:00:00Z"))).toMatch(/^Fundamentals are from Dec 17 .+, more than 36 hours ago\.$/);
});

it("flags a close call only when MPPG and the fundamentals pick different players", async () => {
  const m = await model();
  const [a, b] = fantasy(m, "1").filter((p) => calculateMppg(m, p).value !== null);
  const mppgA = calculateMppg(m, a).value!, mppgB = calculateMppg(m, b).value!;
  const aLeadsMppg = mppgA > mppgB;
  const disagree = headToHead(m, data(m, [row(a, aLeadsMppg ? 8 : 12), row(b, aLeadsMppg ? 12 : 8)]), a.id, b.id)!;
  expect(disagree.closeCall).toBe(true);
  expect(disagree.fundamentals.text).toBe(`${shortName(aLeadsMppg ? b.name : a.name)} by 4.0`);
  expect(disagree.groups.slice(0, 6).map((g) => g.name)).toEqual([...GROUPS]);
  const agree = headToHead(m, data(m, [row(a, aLeadsMppg ? 12 : 8), row(b, aLeadsMppg ? 8 : 12)]), a.id, b.id)!;
  expect(agree.closeCall).toBe(false);
  const even = headToHead(m, data(m, [row(a, 10), row(b, 10.02)]), a.id, b.id)!;
  expect(even.fundamentals.text).toBe("Even");
  expect(even.closeCall).toBe(false);
  const missing = headToHead(m, data(m, [row(a, 10)]), a.id, b.id)!;
  expect(missing.groups).toEqual([]);
  expect(missing.missing).toBe(`No fundamentals for ${b.name} this week.`);
  expect(missing.closeCall).toBe(false);
});

it("formats stats, ranks and the parts of Depends on that apply", async () => {
  const m = await model();
  const p = fantasy(m, "1").find((x) => x.pos === "RB")!;
  const r = row(p, 10, { situations: [
    { key: "car_out", label: "Lead RB out", effect: 24, who: ["Lead Back (45% of carries)"], chip: true },
    { key: "ol_out", label: "2+ linemen out", effect: -3, who: ["Left Tackle", "Right Guard"], chip: false },
  ] });
  const d = data(m, [r]);
  expect(groupStats(d, r, "Role")).toEqual([{ key: "tshare", label: "Target share, season", value: "27%", rank: "RB #6", points: 1 }]);
  // The linemen line applies, so it is listed though worth under 0.05 points; the 3% snap trend is not.
  const withLinemen = data(m, [r]);
  withLinemen.stats.RB = [...defs, { key: "ol_out", group: "Depends on", label: "Regular linemen out", format: "num0", ranked: false }];
  const depends = groupStats(withLinemen, { ...r, stats: [...r.stats, [2, null, -0.02]] }, "Depends on");
  expect(depends.map((s) => [s.label, s.value])).toEqual([
    ["Carry share of runners out", "45% · Lead Back (45% of carries)"],
    ["Regular linemen out", "2 · Left Tackle, Right Guard"],
    ["Everything else, against the average player", ""],
  ]);
  expect(depends[2].points).toBeCloseTo(-0.08);
  expect([formatStat(-0.064, "spct"), formatStat(0.004, "spct"), formatStat(1, "flag"), formatStat(-2.25, "snum1"), formatStat(null, "pct")])
    .toEqual(["−6%", "0%", "Yes", "−2.3", "—"]);
  expect(situationChips(r)).toEqual([{ label: "Lead RB out +24%", title: "Lead Back (45% of carries). In 2016–2025, RB scoring changed +24% in this situation." }]);
  expect(situationChips({ ...r, situations: [{ ...r.situations[0], chip: false }] })).toEqual([]);
  expect(shortName("Travis Etienne Jr.")).toBe("Etienne");
});

it("compares each starter with eligible bench players, then the top three free agents", async () => {
  const m = await model();
  const lineup = weeklyLineup(m, "1");
  const starters = lineup.slots.filter((s) => s.player && ["QB", "RB", "WR", "TE", "FLEX"].includes(s.slot));
  const starterIds = new Set(lineup.slots.flatMap((s) => (s.playerId ? [s.playerId] : [])));
  const bench = fantasy(m, "1").filter((p) => !starterIds.has(p.id));
  const free = m.players.filter((p) => p.owner === "0" && p.pos === "QB");
  const rows = [...fantasy(m, "1").map((p) => row(p, 10)), ...free.map((p, i) => row(p, i === 0 ? null : 5 + i))];
  const result = starterComparisons(m, data(m, rows), "1");
  expect(result.map((r) => r.playerId)).toEqual(starters.map((s) => s.playerId));
  const qb = result.find((r) => r.slot === "QB")!;
  const benchQbs = bench.filter((p) => p.pos === "QB").map((p) => p.id);
  expect(qb.comparisons.filter((c) => c.source === "bench").map((c) => c.opponent.id).sort()).toEqual(benchQbs.sort());
  // The free agent without a total (out) is skipped; the three highest totals follow, highest first.
  expect(qb.comparisons.filter((c) => c.source === "free agent").map((c) => c.opponent.id))
    .toEqual(free.slice(1).reverse().slice(0, 3).map((p) => p.id));
  expect(result.every((r) => r.comparisons.every((c) => c.h2h.a.id === r.playerId))).toBe(true);
  expect(starterComparisons(m, null, "1")).toEqual([]);
});

it("shows each group's edge, a one-line reason and the challengers' lead bars", async () => {
  const m = await model();
  const [a, b] = fantasy(m, "1").filter((p) => p.pos === "RB");
  const zero = { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 };
  const bStats: FundamentalsRow["stats"] = [[0.1, 30, -0.5], [0.1, 20, 0], [0.12, 3, 0], [-1, 40, 0], [24.5, 2, 0], [0, null, 0], [0, null, 0], [0, null, 0]];
  const mostly = headToHead(m, data(m, [
    row(a, 12, { groups: { ...zero, Role: 3, "Scoring chances": 0.5 } }), row(b, 9.5, { groups: { ...zero, Role: 1 }, stats: bStats }),
  ]), a.id, b.id)!;
  expect(mostly.groups.map((g) => [g.name, g.edge, g.toward, g.share])).toEqual([
    ["Role", 2, "a", 1], ["Scoring chances", 0.5, "a", 0.25], ["Efficiency", 0, "even", 0], ["Matchup", 0, "even", 0], ["Game", 0, "even", 0], ["Depends on", 0, "even", 0],
  ]);
  expect(mostly.reason).toBe("Mostly Role: Target share, season 27% v 10%.");
  const spread = headToHead(m, data(m, [
    row(a, 13, { groups: { ...zero, Role: 1.2, Game: 1, "Scoring chances": 0.8 } }), row(b, 10, { groups: zero }),
  ]), a.id, b.id)!;
  expect(spread.reason).toBe("Spread across Role and Game.");
  const w = fantasy(m, "1").find((p) => p.pos === "WR")!;
  const flex = headToHead(m, data(m, [row(a, 9, { groups: zero }), row(w, 8, { groups: zero })], m.current, { RB: 9, WR: 8 }), a.id, w.id)!;
  expect(flex.groups.map((g) => g.name).at(-1)).toBe("Position average");
  expect(flex.reason).toBe("Mostly the position averages: RB average 9.0 v WR average 8.0.");
  const flexRole = headToHead(m, data(m, [row(a, 11, { groups: { ...zero, Role: 2 } }), row(w, 8, { groups: zero })], m.current, { RB: 8, WR: 8 }), a.id, w.id)!;
  expect(flexRole.reason).toBe("Mostly Role.");
  const duel = (f: [number, number], mp: [number | null, number]) => ({ h2h: { fundamentals: { a: f[0], b: f[1] }, mppg: { a: mp[0], b: mp[1] } } }) as unknown as Comparison;
  const mixed = challengerBars([duel([10, 8], [10, 12]), duel([10, 9], [null, 9])]);
  expect(mixed.zero).toBe(0.5);
  expect(mixed.rows[0]).toEqual({ fundamentals: { lead: 2, left: 0.5, width: 0.5, toward: "a" }, mppg: { lead: -2, left: 0, width: 0.5, toward: "b" } });
  expect(mixed.rows[1].mppg).toEqual({ lead: null, left: 0.5, width: 0, toward: null });
  expect(challengerBars([duel([10, 6], [10, 8])]).zero).toBe(0);
});
