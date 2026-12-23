import { cmpId, num, str } from "./contracts";
import type { Model, Player } from "./valuation";

// The slump flag (approved slump-flag proposal). It decides who is recommended as a starter; MPPG itself never changes.
export const SLUMP_GAMES = 8;
export const SLUMP_LOW_GAMES = 7;
export const SLUMP_SHARE = 0.3;
// Good games it takes to lose the flag. They need not be in a row.
export const SLUMP_EXIT = 2;
// A flagged player isn't recommended over an unflagged one this close behind him.
export const SLUMP_MARGIN = 2;
// Two unflagged players closer than this are a toss-up: the higher MPPG scored more in 52% of 2019-2026 games.
export const TOSS_UP_GAP = 1;
export const SLUMP_POSITIONS = ["QB", "RB", "WR", "TE"];

export interface Slump {
  // Of his last SLUMP_GAMES games: how many were below his average at the time, his points a game, and the share he is under it.
  low: number;
  ppg: number;
  under: number;
  // Good games since he was flagged.
  good: number;
}
const cache = new WeakMap<Model["dataset"], { week: number; slumps: Map<string, Slump> }>();
const EPS = 1e-9;

// points: his scores this season, oldest first, only games he played. Each game is set against his average before it.
export function slumpFrom(points: number[]): Slump | null {
  const average: number[] = [];
  let total = 0, on = false, good = 0;
  let last = { low: 0, ppg: 0, under: 0 };
  points.forEach((score, i) => {
    average.push(i ? total / i : 0);
    total += score;
    if (i < SLUMP_GAMES) return;
    const from = i - SLUMP_GAMES + 1, scores = points.slice(from), before = average.slice(from);
    const scored = scores.slice(0, SLUMP_GAMES).reduce((a, b) => a + b, 0), usual = before.reduce((a, b) => a + b, 0);
    last = {
      low: before.filter((x, j) => scores[j] < x - EPS).length,
      ppg: scored / SLUMP_GAMES, under: usual > 0 ? 1 - scored / usual : 0,
    };
    if (on) {
      if (score >= average[i] - EPS) good++;
      if (good >= SLUMP_EXIT) { on = false; good = 0; }
    } else if (last.low >= SLUMP_LOW_GAMES && last.under >= SLUMP_SHARE - EPS) on = true;
  });
  return on ? { ...last, good } : null;
}

export function slumpOf(m: Model, p: Player): Slump | null {
  let entry = cache.get(m.dataset);
  if (!entry || entry.week !== m.current) {
    const season = m.dataset.tables.ModelContext[0]?.Season, games = new Map<string, { week: number; points: number }[]>();
    for (const h of m.dataset.tables.ModelHistory) {
      if (h.HistoryStatus !== "Valid" || num(h.Games) <= 0 || h.Season !== season || num(h.Week) >= m.current || typeof h.Points !== "number") continue;
      const id = str(h.PlayerID), list = games.get(id);
      if (list) list.push({ week: num(h.Week), points: h.Points });
      else games.set(id, [{ week: num(h.Week), points: h.Points }]);
    }
    const slumps = new Map<string, Slump>();
    for (const [id, list] of games) {
      if (!SLUMP_POSITIONS.includes(m.byId.get(id)?.pos ?? "")) continue;
      const slump = slumpFrom(list.sort((a, b) => a.week - b.week).map((x) => x.points));
      if (slump) slumps.set(id, slump);
    }
    cache.set(m.dataset, (entry = { week: m.current, slumps }));
  }
  return entry.slumps.get(p.id) ?? null;
}

const tenths = (x: number) => Math.round(x * 10);
export const slumpReason = (s: Slump) => `Below his average in ${s.low} of his last ${SLUMP_GAMES} games`;
export const slumpText = (s: Slump) =>
  `${slumpReason(s)}. ${s.ppg.toFixed(1)} points a game${s.under > 0.005 ? `, ${Math.round(s.under * 100)}% under` : ""}. ${s.good ? "One more good game clears this" : "Two good games clear this"}`;

export interface StartOption { player: Player; value: number }
// Who to start first: MPPG, except that a flagged player goes behind every unflagged one 2.0 or less below him.
export function byStart(m: Model): (a: StartOption, b: StartOption) => number {
  const rank = ({ player, value }: StartOption) => tenths(value) - (slumpOf(m, player) ? tenths(SLUMP_MARGIN) : 0);
  return (a, b) => rank(b) - rank(a) || Number(!!slumpOf(m, a.player)) - Number(!!slumpOf(m, b.player)) || cmpId(a.player.id, b.player.id);
}

const flex = ["RB", "WR", "TE"];
export function isTossUp(m: Model, a: StartOption, b: StartOption): boolean {
  const x = a.player.pos, y = b.player.pos;
  return SLUMP_POSITIONS.includes(x) && (x === y || (flex.includes(x) && flex.includes(y))) && !slumpOf(m, a.player) && !slumpOf(m, b.player)
    && Math.abs(tenths(a.value) - tenths(b.value)) < tenths(TOSS_UP_GAP);
}
