import { num, str } from "./contracts";
import type { Model } from "./valuation";

export const MPPG_RANGE_LEVELS = [8, 14] as const;
export const MPPG_RANGE_MIN_PRIOR_GAMES = 3;
export const MPPG_RANGE_MIN_BASELINE = 3;
export const MPPG_RANGE_MIN_GROUP = 30;
export const MPPG_RANGE_QUANTILES = [0.1, 0.25, 0.5, 0.75, 0.9] as const;
export const MPPG_SWAP_WIDEN = 1.2;

type Quantiles = [number, number, number, number, number];
interface RangeSample { n: number; quantiles: Quantiles }
export interface RangeTable {
  levels: Map<string, RangeSample>;
  positions: Map<string, RangeSample>;
}
export interface MppgRange {
  low: number; lowerMiddle: number; typical: number; upperMiddle: number; high: number;
  games: number; group: "level" | "position";
}
interface RatioGroups { levels: Map<string, number[]>; positions: Map<string, number[]> }
const cache = new WeakMap<Model, RangeTable>();
const ratioCache = new WeakMap<Model, RatioGroups>();
const evenCache = new WeakMap<number[], number[]>();

export function levelOf(x: number): 0 | 1 | 2 {
  return x < MPPG_RANGE_LEVELS[0] ? 0 : x < MPPG_RANGE_LEVELS[1] ? 1 : 2;
}

// Every game's score divided by the player's average before it, by position and forecast level, in ascending order.
function ratioGroups(m: Model): RatioGroups {
  const cached = ratioCache.get(m);
  if (cached) return cached;
  const history = new Map<string, { week: number; points: number }[]>();
  for (const row of m.dataset.tables.ModelHistory) {
    if (num(row.Games) <= 0 || num(row.Week) >= m.current) continue;
    const id = str(row.PlayerID);
    if (!m.byId.has(id)) continue;
    const games = history.get(id) ?? [];
    games.push({ week: num(row.Week), points: num(row.Points) });
    history.set(id, games);
  }
  const levels = new Map<string, number[]>(), positions = new Map<string, number[]>();
  for (const [id, games] of history) {
    const pos = m.byId.get(id)!.pos;
    games.sort((a, b) => a.week - b.week);
    let total = 0;
    games.forEach((game, i) => {
      const baseline = total / i;
      if (i >= MPPG_RANGE_MIN_PRIOR_GAMES && baseline >= MPPG_RANGE_MIN_BASELINE) {
        const ratio = game.points / baseline, key = `${pos}/${levelOf(baseline)}`;
        const group = levels.get(key) ?? [], position = positions.get(pos) ?? [];
        group.push(ratio); position.push(ratio);
        levels.set(key, group); positions.set(pos, position);
      }
      total += game.points;
    });
  }
  for (const group of [...levels.values(), ...positions.values()]) group.sort((a, b) => a - b);
  const groups = { levels, positions };
  ratioCache.set(m, groups);
  return groups;
}

export function mppgRangeTable(m: Model): RangeTable {
  const cached = cache.get(m);
  if (cached) return cached;
  const { levels, positions } = ratioGroups(m);
  const summarize = (groups: Map<string, number[]>) => new Map(
    [...groups].map(([key, ratios]) => {
      const quantiles = MPPG_RANGE_QUANTILES.map((q) => {
        const index = q * (ratios.length - 1), lower = Math.floor(index), upper = Math.ceil(index);
        return ratios[lower] + (ratios[upper] - ratios[lower]) * (index - lower);
      }) as Quantiles;
      return [key, { n: ratios.length, quantiles }] as const;
    }),
  );
  const table = { levels: summarize(levels), positions: summarize(positions) };
  cache.set(m, table);
  return table;
}

export function mppgRange(m: Model, pos: string, value: number | null): MppgRange | null {
  if (value === null) return null;
  const table = mppgRangeTable(m), level = table.levels.get(`${pos}/${levelOf(value)}`);
  const group = level && level.n >= MPPG_RANGE_MIN_GROUP ? "level" : "position";
  const sample = group === "level" ? level : table.positions.get(pos);
  if (!sample || sample.n < MPPG_RANGE_MIN_GROUP) return null;
  const [low, lowerMiddle, typical, upperMiddle, high] = sample.quantiles.map((ratio) => {
    const rounded = Math.round(value * ratio * 10) / 10;
    return pos === "D/ST" ? rounded : Math.max(0, rounded);
  });
  return { low, lowerMiddle, typical, upperMiddle, high, games: sample.n, group };
}

// The score ratios behind a forecast's range, scaled to average 1 so simulated scores average the forecast itself.
export function mppgRatios(m: Model, pos: string, value: number): number[] | null {
  const { levels, positions } = ratioGroups(m),
    level = levels.get(`${pos}/${levelOf(value)}`),
    ratios = level && level.length >= MPPG_RANGE_MIN_GROUP ? level : positions.get(pos);
  if (!ratios || ratios.length < MPPG_RANGE_MIN_GROUP) return null;
  let even = evenCache.get(ratios);
  if (!even) {
    const average = ratios.reduce((total, ratio) => total + ratio, 0) / ratios.length;
    if (average <= 0) return null;
    evenCache.set(ratios, (even = ratios.map((ratio) => ratio / average)));
  }
  return even;
}
