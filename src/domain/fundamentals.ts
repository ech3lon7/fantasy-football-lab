import type { NflverseData } from "../storage/nflverse-data";
import { FUNDAMENTAL_GROUPS } from "../storage/nflverse-data";
import { cmpId, num } from "./contracts";
import { irAssignments, roster, weeklyLineup } from "./lineups";
import { calculateMppg, type MppgResult } from "./mppg";
import type { Model, Player } from "./valuation";
import { outscoreProbability } from "./view/odds";
import { FORECAST_STALE_MS, when } from "./weekly-forecast";

// Start or sit: fundamentals counted in points (approved start-sit-fundamentals proposal). Display only:
// nothing here changes MPPG, a lineup or any other number.
export type FundamentalsData = NonNullable<NflverseData["fundamentals"]>;
export type FundamentalsRow = FundamentalsData["rows"][number];
export type FundamentalGroup = (typeof FUNDAMENTAL_GROUPS)[number];
type Side = "a" | "b" | "even";

export const FUNDAMENTAL_SLOTS = ["QB", "RB", "WR", "TE", "FLEX"];
export const FREE_AGENTS_PER_SLOT = 3;
const DEPENDS_MIN_POINTS = 0.05;
// Each key-teammate input and the situation that names its players.
const SITUATION_OF: Record<string, string> = {
  qb_out: "qb_out", qb_back: "qb_back", vac_tgt: "tgt_out", ret_tgt: "tgt_back", vac_car: "car_out", ret_car: "car_back", ol_out: "ol_out",
};

// This workbook's season and week; any other week's file is never used.
export function usableFundamentals(data: NflverseData["fundamentals"] | null | undefined, m: Model): FundamentalsData | null {
  const season = num(m.dataset.tables.ModelContext[0]?.Season);
  return data && data.season === season && data.week === m.current && data.rows.length ? data : null;
}

// One sentence when the file is for another week, or this week's file is more than 36 hours old (a failed nightly
// build keeps the previous file); null otherwise.
export function fundamentalsNotice(data: NflverseData["fundamentals"] | null | undefined, m: Model, now = Date.now()): string | null {
  if (!data) return null;
  if (usableFundamentals(data, m))
    return now - Date.parse(data.runUTC) > FORECAST_STALE_MS ? `Fundamentals are from ${when(data.runUTC)}, more than 36 hours ago.` : null;
  return data.week === null ? "No fundamentals this week." : `Fundamentals are for Week ${data.week}; your workbook is Week ${m.current}.`;
}

const indexes = new WeakMap<FundamentalsData, Map<string, FundamentalsRow>>();
export function fundamentalsFor(data: FundamentalsData, id: string): FundamentalsRow | null {
  let index = indexes.get(data);
  if (!index) {
    index = new Map(data.rows.flatMap((row) => (row.espn ? [[row.espn, row] as const] : [])));
    indexes.set(data, index);
  }
  return index.get(id) ?? null;
}

const suffix = /^(?:jr\.?|sr\.?|ii|iii|iv|v)$/i;
// Surname for short verdicts; generational suffixes are not surnames.
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1 && suffix.test(parts[parts.length - 1])) parts.pop();
  return parts[parts.length - 1] ?? name;
}

const minus = (x: string) => x.replace("-", "−");
const signedFixed = (x: number, digits: number) => {
  const text = Math.abs(x).toFixed(digits);
  return Number(text) === 0 ? text : `${x < 0 ? "−" : "+"}${text}`;
};
export function formatStat(value: number | null, format: FundamentalsData["stats"][string][number]["format"]): string {
  if (value === null) return "—";
  switch (format) {
    case "pct": return minus(`${Math.round(value * 100)}%`);
    case "spct": return `${signedFixed(value * 100, 0)}%`;
    case "num0": return minus(value.toFixed(0));
    case "num1": return minus(value.toFixed(1));
    case "num2": return minus(value.toFixed(2));
    case "snum1": return signedFixed(value, 1);
    case "snum2": return signedFixed(value, 2);
    case "flag": return value >= 0.5 ? "Yes" : "No";
  }
}
export const signedPoints = (x: number) => signedFixed(x, 1);

export interface FundamentalStat { key: string; label: string; value: string; rank: string | null; points: number }

// A player's stats in one group, in file order. Depends on lists, largest first, every key-teammate situation that
// applies and the other parts that apply this week (a non-zero value; the expected-starter line always) worth at least
// 0.05 points, then everything else as one line.
export function groupStats(data: FundamentalsData, row: FundamentalsRow, group: FundamentalGroup): FundamentalStat[] {
  const defs = data.stats[row.pos] ?? [];
  const lines = defs.flatMap((def, i) => {
    if (def.group !== group) return [];
    const [value, rank, points] = row.stats[i] ?? [null, null, 0];
    const situation = SITUATION_OF[def.key] ? row.situations.find((s) => s.key === SITUATION_OF[def.key]) : undefined;
    if (group === "Depends on" && !situation && (Math.abs(points) < DEPENDS_MIN_POINTS || (def.key !== "is_starter" && !value))) return [];
    const who = situation?.who.filter(Boolean).join(", ");
    return [{
      key: def.key, label: def.label, points,
      value: `${formatStat(value, def.format)}${who ? ` · ${who}` : ""}`,
      rank: def.ranked && rank !== null ? `${row.pos} #${rank}` : null,
    }];
  });
  if (group !== "Depends on") return lines;
  lines.sort((x, y) => Math.abs(y.points) - Math.abs(x.points) || cmpId(x.key, y.key));
  const rest = row.groups[group] - lines.reduce((sum, s) => sum + s.points, 0);
  if (Math.abs(rest) >= DEPENDS_MIN_POINTS) lines.push({ key: "rest", label: "Everything else, against the average player", value: "", rank: null, points: rest });
  return lines;
}

export interface Chip { label: string; title: string }
// Lineup-row chips: key-teammate situations that changed the position's scoring by at least 5%.
export function situationChips(row: FundamentalsRow | null): Chip[] {
  return (row?.situations ?? []).filter((s) => s.chip && s.effect !== null).map((s) => ({
    label: `${s.label} ${s.effect! > 0 ? "+" : "−"}${Math.abs(s.effect!)}%`,
    title: `${s.who.filter(Boolean).join(", ")}${s.who.some(Boolean) ? ". " : ""}In 2016–2025, ${row!.pos} scoring changed ${s.effect! > 0 ? "+" : "−"}${Math.abs(s.effect!)}% in this situation.`,
  }));
}

// One group's edge in points (a − b, positive = a's edge) and its bar length as a share of the largest edge in this
// head-to-head. Each player's own group points are not shown (owner, 2026-12-17).
export const POSITION_ROW = "Position average" as const;
export const positionAverage = (data: FundamentalsData, row: FundamentalsRow): FundamentalStat[] =>
  [{ key: "base", label: `${row.pos} average`, value: (data.base[row.pos] ?? 0).toFixed(1), rank: null, points: data.base[row.pos] ?? 0 }];
export interface GroupComparison { name: FundamentalGroup | typeof POSITION_ROW; edge: number; toward: Side; share: number; aStats: FundamentalStat[]; bStats: FundamentalStat[] }
export interface PickLine { a: number | null; b: number | null; better: Side | null; text: string | null }
export interface HeadToHead {
  a: { id: string; name: string };
  b: { id: string; name: string };
  // Empty when either player has no fundamentals this week.
  groups: GroupComparison[];
  fundamentals: PickLine;
  mppg: PickLine & { odds: string | null };
  plays: { a: string | null; b: string | null };
  since: { a: string | null; b: string | null };
  // One plain sentence on where the fundamentals margin comes from; null when they don't pick a player.
  reason: string | null;
  // True only when MPPG and the fundamentals pick different players.
  closeCall: boolean;
  missing: string | null;
}

const better = (a: number, b: number): Side => (Math.round(a * 10) === Math.round(b * 10) ? "even" : a > b ? "a" : "b");
function pick(a: number | null, b: number | null, aName: string, bName: string): PickLine {
  if (a === null || b === null) return { a, b, better: null, text: null };
  const side = better(a, b);
  return { a, b, better: side, text: side === "even" ? "Even" : `${shortName(side === "a" ? aName : bName)} by ${Math.abs(a - b).toFixed(1)}` };
}

export function headToHead(
  m: Model, data: FundamentalsData | null, aId: string, bId: string, mppgOf: (p: Player) => MppgResult = (p) => calculateMppg(m, p),
): HeadToHead | null {
  const pa = m.byId.get(aId), pb = m.byId.get(bId);
  if (!pa || !pb) return null;
  const ra = data ? fundamentalsFor(data, aId) : null, rb = data ? fundamentalsFor(data, bId) : null;
  const ma = mppgOf(pa), mb = mppgOf(pb);
  const mppg = pick(ma.value, mb.value, pa.name, pb.name);
  const p = outscoreProbability({ mean: ma.value, spread: ma.spread }, { mean: mb.value, spread: mb.spread });
  const odds = p === null || mppg.better === null || mppg.better === "even" ? null
    : mppg.better === "a" ? `${Math.round(p * 100)}% chance ${shortName(pa.name)} outscores ${shortName(pb.name)}`
      : `${Math.round((1 - p) * 100)}% chance ${shortName(pb.name)} outscores ${shortName(pa.name)}`;
  const fundamentals = pick(ra?.total ?? null, rb?.total ?? null, pa.name, pb.name);
  // Players at different positions (FLEX) also differ by their positions' averages, shown as a seventh row so the
  // bars add up to the margin.
  const rows: Omit<GroupComparison, "toward" | "share">[] = data && ra && rb ? [
    ...FUNDAMENTAL_GROUPS.map((name) => ({ name, edge: ra.groups[name] - rb.groups[name], aStats: groupStats(data, ra, name), bStats: groupStats(data, rb, name) })),
    ...(ra.pos === rb.pos ? [] : [{ name: POSITION_ROW, edge: (data.base[ra.pos] ?? 0) - (data.base[rb.pos] ?? 0), aStats: positionAverage(data, ra), bStats: positionAverage(data, rb) }]),
  ] : [];
  const largest = Math.max(0, ...rows.map((g) => Math.abs(g.edge)));
  const groups = rows.map((g) => ({ ...g, toward: better(g.edge, 0), share: largest > 0 ? Math.abs(g.edge) / largest : 0 }));
  const missing = !data ? null : !ra && !rb ? "No fundamentals for either player this week."
    : !ra ? `No fundamentals for ${pa.name} this week.` : !rb ? `No fundamentals for ${pb.name} this week.` : null;
  const decided = (x: Side | null): x is "a" | "b" => x === "a" || x === "b";
  return {
    a: { id: pa.id, name: pa.name }, b: { id: pb.id, name: pb.name }, groups, fundamentals, mppg: { ...mppg, odds },
    plays: { a: ra?.plays.text ?? null, b: rb?.plays.text ?? null },
    since: { a: ra?.since?.text ?? null, b: rb?.since?.text ?? null },
    reason: reasonFor(groups, fundamentals.better),
    closeCall: decided(mppg.better) && decided(fundamentals.better) && mppg.better !== fundamentals.better,
    missing,
  };
}

// Where the margin comes from. If one group gives at least half the fundamentals margin: "Mostly {group}: " and, of the
// stats both players have in that group, the one with the biggest points gap toward the winner, as "{label} {a} v {b}."
// (players at different positions: "Mostly {group}." alone).
// Otherwise: "Spread across {largest} and {second}." (the two largest edges toward the winner). When the position
// averages give the most: "Mostly the position averages: {pos} average {a} v {pos} average {b}.". Never names a team.
export const REASON_SHARE = 0.5;
export function reasonFor(groups: GroupComparison[], winner: Side | null): string | null {
  if (winner !== "a" && winner !== "b" || !groups.length) return null;
  const sign = winner === "a" ? 1 : -1;
  const margin = groups.reduce((sum, g) => sum + g.edge, 0) * sign;
  const order = (g: GroupComparison) => (g.name === POSITION_ROW ? FUNDAMENTAL_GROUPS.length : FUNDAMENTAL_GROUPS.indexOf(g.name));
  const toward = groups.filter((g) => g.edge * sign > 0).sort((x, y) => y.edge * sign - x.edge * sign || order(x) - order(y));
  const top = toward[0];
  if (!top) return null;
  if (top.edge * sign < REASON_SHARE * margin) return toward[1] ? `Spread across ${top.name} and ${toward[1].name}.` : `Mostly ${top.name}.`;
  if (top.name === POSITION_ROW) {
    const [sa, sb] = [top.aStats[0], top.bStats[0]];
    return `Mostly the position averages: ${sa.label} ${sa.value} v ${sb.label} ${sb.value}.`;
  }
  // Stats are weighed per position, so players at different positions get no stat named.
  if (groups.some((g) => g.name === POSITION_ROW)) return `Mostly ${top.name}.`;
  const b = new Map(top.bStats.map((s) => [s.key, s]));
  const best = top.aStats.flatMap((sa) => {
    const sb = b.get(sa.key);
    return sb && sa.key !== "rest" && (sa.points - sb.points) * sign > 0 ? [{ sa, sb, gap: (sa.points - sb.points) * sign }] : [];
  }).sort((x, y) => y.gap - x.gap || cmpId(x.sa.key, y.sa.key))[0];
  return best ? `Mostly ${top.name}: ${best.sa.label} ${best.sa.value} v ${best.sb.value}.` : `Mostly ${top.name}.`;
}

// The challenger list's bars: the starter's lead (starter − challenger) by each number, on one scale for the panel.
// zero is where 0 sits on the track (0 when no challenger is ahead); left and width are shares of the track.
export interface LeadBar { lead: number | null; left: number; width: number; toward: Side | null }
export interface ChallengerScale { zero: number; rows: { fundamentals: LeadBar; mppg: LeadBar }[] }
export function challengerBars(comparisons: Comparison[]): ChallengerScale {
  const leads = comparisons.map((c) => [c.h2h.fundamentals, c.h2h.mppg].map((x) => (x.a === null || x.b === null ? null : x.a - x.b)));
  const all = leads.flat().filter((x): x is number => x !== null);
  const up = Math.max(0, ...all), down = Math.max(0, ...all.map((x) => -x));
  const span = up + down;
  const zero = span > 0 ? down / span : 0;
  const bar = (lead: number | null): LeadBar => {
    if (lead === null || span === 0) return { lead, left: zero, width: 0, toward: lead === null ? null : better(lead, 0) };
    const width = Math.abs(lead) / span;
    return { lead, left: lead >= 0 ? zero : zero - width, width, toward: better(lead, 0) };
  };
  return { zero, rows: leads.map(([f, m]) => ({ fundamentals: bar(f), mppg: bar(m) })) };
}

export interface Comparison { opponent: { id: string; name: string }; source: "bench" | "free agent"; h2h: HeadToHead }
export interface StarterComparisons {
  slot: string; playerId: string; comparisons: Comparison[]; closeCall: boolean; chips: Chip[]; since: string | null;
}

const accepts = (slot: string, pos: string) => (slot === "FLEX" ? ["RB", "WR", "TE"].includes(pos) : pos === slot);

// Each QB, RB, WR, TE and FLEX starter in the lineup shown (by default this week's best by MPPG) against the bench players who could take his spot,
// then the 3 free agents with the most fundamentals points for that spot.
export function starterComparisons(m: Model, data: FundamentalsData | null, team: string, shown?: { slot: string; player: Player | null }[]): StarterComparisons[] {
  if (!data) return [];
  const cache = new Map<string, MppgResult>();
  const mppgOf = (p: Player) => {
    let result = cache.get(p.id);
    if (!result) cache.set(p.id, (result = calculateMppg(m, p)));
    return result;
  };
  const slots = shown ?? weeklyLineup(m, team).slots;
  const starters = new Set(slots.flatMap((s) => (s.player ? [s.player.id] : [])));
  const ids = roster(m, team);
  const ir = new Set(irAssignments(m, ids));
  const bench = ids.flatMap((id) => {
    const p = m.byId.get(id);
    return p && !starters.has(id) && !ir.has(id) && fundamentalsFor(data, id) ? [p] : [];
  }).sort((x, y) => (mppgOf(y).value ?? -Infinity) - (mppgOf(x).value ?? -Infinity) || cmpId(x.id, y.id));
  const freeAgents = m.players.flatMap((p) => {
    const row = p.owner === "0" ? fundamentalsFor(data, p.id) : null;
    return row && row.total !== null ? [{ p, total: row.total }] : [];
  }).sort((x, y) => y.total - x.total || cmpId(x.p.id, y.p.id));
  return slots.flatMap((slot) => {
    if (!slot.player || !FUNDAMENTAL_SLOTS.includes(slot.slot)) return [];
    const starter = slot.player;
    const row = fundamentalsFor(data, starter.id);
    const others: [Player, Comparison["source"]][] = [
      ...bench.filter((p) => accepts(slot.slot, p.pos)).map((p) => [p, "bench"] as [Player, Comparison["source"]]),
      ...freeAgents.filter(({ p }) => accepts(slot.slot, p.pos)).slice(0, FREE_AGENTS_PER_SLOT).map(({ p }) => [p, "free agent"] as [Player, Comparison["source"]]),
    ];
    const comparisons = others.flatMap(([p, source]) => {
      const h2h = headToHead(m, data, starter.id, p.id, mppgOf);
      return h2h ? [{ opponent: { id: p.id, name: p.name }, source, h2h }] : [];
    });
    return [{
      slot: slot.slot, playerId: starter.id, comparisons, closeCall: comparisons.some((c) => c.h2h.closeCall),
      chips: situationChips(row), since: row?.since?.text ?? null,
    }];
  });
}
