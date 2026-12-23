import { lineMatchup } from "./betting-lines";
import { cmpId } from "./contracts";
import { fundamentalsFor, type FundamentalsRow } from "./fundamentals";
import { hasStarted, isOut, mppgOf, weekScore, type CheckData } from "./start-check";
import type { Model, Player } from "./valuation";

// This week's ratings for the Scouting map (approved weekly-charts proposal): who is startable by both MPPG and
// fundamentals, and each player's chance of a big game. Display only; MPPG, lineups and verdicts never read this.
export type WeeklyPosition = "QB" | "RB" | "WR" | "TE";
export const STARTABLE: Record<WeeklyPosition, number> = { QB: 12, RB: 24, WR: 30, TE: 12 };
// Above this the tested chances were too confident (29% said, 24% happened), so nothing higher is shown.
export const MAX_CHANCE = 0.25;
// The chance was tested on the top three times the startable ranks by forecast.
const POOL = 3;
const REGULAR_WEEKS = 4;
// Tested with 2 games before his last one, so one big share in a single game doesn't make him a regular.
const REGULAR_GAMES = 3;
const REGULAR_SHARE: Record<WeeklyPosition, number> = { QB: Infinity, RB: 0.25, WR: 0.1, TE: 0.1 };
const HALF_SNAPS = 0.5, SNAP_JUMP = 0.15, HEAVY_TARGETS = 9, HEAVY_SHARE = 0.28;

// A teammate's absence counts by how much his team is expected to score (approved breakout-implied-score proposal): nothing at 14
// or less, fully at 22, about an average team, and no more past 32, the most tested. Without a betting line it counts fully.
const NO_BOOST = 14, FULL_BOOST = 22, MOST_TESTED = 32;
// Below this, players with Next man up had no more big games than similar players without it (11.3% and 11.4%).
export const NEXT_MAN_UP_MIN = 18;
export const absenceWeight = (teamPoints: number | null) =>
  teamPoints === null ? 1 : Math.max(0, (Math.min(MOST_TESTED, teamPoints) - NO_BOOST) / (FULL_BOOST - NO_BOOST));

// Logistic weights fitted on 2022-2026 (through Week 14), players with a forecast inside the pool. A big game is a startable
// week at least 8 points over the forecast. "teammate" is multiplied by absenceWeight. "usual" knows the forecast only.
interface Weights { base: number; forecast: number; squared: number; fundamentals: number; teammate: number; snaps: number }
const CHANCE: Record<"RB" | "WR" | "TE", Weights> = {
  RB: { base: -3.37614, forecast: 0.00804634, squared: -0.00199852, fundamentals: 0.139944, teammate: 0.580374, snaps: 0.437661 },
  WR: { base: -3.2597, forecast: 0.0250181, squared: -0.00269537, fundamentals: 0.138427, teammate: 0.227815, snaps: 0.0945006 },
  TE: { base: -3.59674, forecast: 0.06512, squared: -0.00380455, fundamentals: 0.143322, teammate: 0.654197, snaps: 0.19279 },
};
const USUAL: Record<"RB" | "WR" | "TE", Pick<Weights, "base" | "forecast" | "squared">> = {
  RB: { base: -3.03449, forecast: 0.128683, squared: -0.0020079 },
  WR: { base: -2.86978, forecast: 0.126817, squared: -0.0025032 },
  TE: { base: -3.10828, forecast: 0.138631, squared: -0.0019944 },
};
// Below the pool (approved map-side-lists proposal): fitted on 2022-2026 players ranked below the pool, forecast and fundamentals only.
// Each season tested on the others. The breakout signs didn't help there, so these players get none. RBs had too few big games
// to rank (18 in 1,244 player-weeks), so every RB below the pool gets the same chance.
const BELOW: Record<"WR" | "TE", Pick<Weights, "base" | "forecast" | "fundamentals">> = {
  WR: { base: -4.61497, forecast: 0.07271, fundamentals: 0.37954 },
  TE: { base: -5.23269, forecast: 0.11517, fundamentals: 0.4677 },
};
const RB_BELOW = 0.0145;
// Above this the chances below the pool were too confident (12.9% said at 10%+, 4.5% happened), so nothing higher is shown.
export const BELOW_MAX = 0.06;
const logistic = (x: number) => 1 / (1 + Math.exp(-x));
export function belowChance(pos: "RB" | "WR" | "TE", x: { forecast: number; fundamentals: number }): number {
  if (pos === "RB") return RB_BELOW;
  const w = BELOW[pos];
  return logistic(w.base + w.forecast * x.forecast + w.fundamentals * x.fundamentals);
}
export function bigGameChance(pos: "RB" | "WR" | "TE", x: { forecast: number; fundamentals: number; teammateOut: boolean; teamPoints: number | null; snapsJumped: boolean }): number {
  const w = CHANCE[pos];
  return logistic(w.base + w.forecast * x.forecast + w.squared * x.forecast ** 2 + w.fundamentals * x.fundamentals + (x.teammateOut ? w.teammate * absenceWeight(x.teamPoints) : 0) + (x.snapsJumped ? w.snaps : 0));
}
export function usualChance(pos: "RB" | "WR" | "TE", forecast: number): number {
  const w = USUAL[pos];
  return logistic(w.base + w.forecast * forecast + w.squared * forecast ** 2);
}

export interface BreakoutSign { key: "next_man_up" | "heavy_workload" | "snaps_jumped"; title: string; detail: string }
export interface Teammate { id: string; name: string; pos: WeeklyPosition }
export interface BigGame {
  // Uncapped, for the order; show them with chanceText.
  chance: number; usual: number; signs: BreakoutSign[];
  // Ranked below the tested pool by forecast: chance from the separate test, no usual chance and no signs.
  below: boolean;
}
// The chance the chart, the list and the order use: capped where each test stopped being reliable.
export const shownChance = (big: BigGame) => Math.min(big.below ? BELOW_MAX : MAX_CHANCE, big.chance);
// RBs below the pool all share one chance, so it reads "about 1%".
export const bigGameText = (big: BigGame, pos: WeeklyPosition) =>
  !big.below ? chanceText(big.chance) : pos === "RB" ? "about 1%" : big.chance >= BELOW_MAX ? "6%+" : percent(big.chance);
// The pool's size at each position: three times the startable ranks.
export const poolSize = (pos: WeeklyPosition) => POOL * STARTABLE[pos];
export interface WeekRating {
  mppg: number; fundamentals: number; opponent: string; groups: FundamentalsRow["groups"];
  ranks: { mppg: number; fundamentals: number };
  startable: { mppg: boolean; fundamentals: boolean };
  // Points the betting lines expect from his team, and from the average team this week. Null without a line.
  teamPoints: { expected: number; average: number } | null;
  // Null for quarterbacks, for players without a forecast and for anyone you marked as sitting.
  bigGame: BigGame | null;
  // Null before kickoff. After it, his real points once the workbook has them; ready false means the workbook is too old.
  played: { score: number | null; ready: boolean } | null;
}
export interface WeekRatings {
  players: Map<string, WeekRating>;
  // Halfway between the last startable player and the next one; null when there aren't that many.
  cutoffs: Record<WeeklyPosition, { mppg: number; fundamentals: number } | null>;
  // Questionable regulars with a teammate on Breakout games whose chance would change, by name.
  questionable: Teammate[];
  hasForecast: boolean; hasFacts: boolean;
}

const percent = (x: number) => `${Math.round(x * 100)}%`;
export const chanceText = (chance: number) => chance >= MAX_CHANCE ? "25%+" : percent(chance);
const listed = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

// Ranks from 1, highest first; ties keep the order of player ids.
function ranked<T extends { id: string }>(list: T[], value: (x: T) => number): T[] {
  return [...list].sort((a, b) => value(b) - value(a) || cmpId(a.id, b.id));
}
const ranksOf = <T extends { id: string }>(list: T[]) => new Map(list.map((x, i) => [x.id, i + 1]));

// sitting: players you marked as out, as a guess. They change the chances only, never a rank, a score or MPPG.
export function weekRatings(m: Model, data: CheckData, now: number, sitting: ReadonlySet<string> = new Set()): WeekRatings {
  const forecasts = m.availability?.forecast?.week === m.current ? m.availability.forecast.entries : null;
  const rows = data.fundamentals?.rows ?? [];
  const players: WeekRatings["players"] = new Map(), cutoffs: WeekRatings["cutoffs"] = { QB: null, RB: null, WR: null, TE: null };
  const questionable = new Map<string, Teammate>();
  const isQuestionable = (id: string) => m.availability?.week === m.current && m.availability.entries[id]?.report === "Questionable";
  // This week's regulars by team and position, with the ones who are out or questionable.
  const regulars = new Map<string, { id: string; name: string; out: boolean; questionable: boolean }[]>();
  for (const row of rows) {
    const facts = row.breakout, id = row.espn ?? `gsis-${row.gsis}`, p = m.byId.get(id);
    if (!facts || facts.games < REGULAR_GAMES || facts.lastWeek === null || facts.lastWeek < m.current - REGULAR_WEEKS || (facts.share ?? 0) < REGULAR_SHARE[row.pos]) continue;
    const out = row.total === null || (!!p && isOut(m, p));
    const key = `${row.team}/${row.pos}`, list = regulars.get(key) ?? [];
    list.push({ id, name: p?.name ?? row.name ?? "A teammate", out, questionable: !out && isQuestionable(id) });
    regulars.set(key, list);
  }
  for (const pos of ["QB", "RB", "WR", "TE"] as const) {
    const list = m.players.flatMap((p: Player) => {
      const row = p.pos === pos && data.fundamentals ? fundamentalsFor(data.fundamentals, p.id) : null, mppg = row ? mppgOf(m, p).value : null;
      return row && row.total !== null && mppg !== null && mppg > 0 && !isOut(m, p) ? [{ id: p.id, p, row, mppg, total: row.total, forecast: forecasts?.[p.id]?.model ?? null }] : [];
    });
    const byMppg = ranked(list, (x) => x.mppg), byScore = ranked(list, (x) => x.total), last = STARTABLE[pos];
    const mppgRank = ranksOf(byMppg), scoreRank = ranksOf(byScore);
    if (list.length > last) cutoffs[pos] = { mppg: (byMppg[last - 1].mppg + byMppg[last].mppg) / 2, fundamentals: (byScore[last - 1].total + byScore[last].total) / 2 };
    const pool = new Set(pos === "QB" ? [] : ranked(list.filter((x) => x.forecast !== null), (x) => x.forecast!).slice(0, POOL * last).map((x) => x.id));
    for (const { id, p, row, mppg, total, forecast } of list) {
      // After kickoff he stays, with the ratings he had. A guess about who sits no longer applies to his game.
      const started = hasStarted(m, data.weather, p, now), sits = (other: string) => !started && sitting.has(other);
      const line = lineMatchup(m.lines, m.current, p.nfl, pos), teamPoints = line && { expected: line.implied, average: line.average };
      let bigGame: BigGame | null = null;
      const mates = pos !== "QB" && pool.has(id) && row.breakout ? (regulars.get(`${row.team}/${pos}`) ?? []).filter((x) => x.id !== id) : [];
      if (!started) for (const x of mates) if (x.questionable) questionable.set(x.id, { id: x.id, name: x.name, pos });
      if (pos !== "QB" && pool.has(id) && !sits(id) && row.breakout) {
        const facts = row.breakout;
        const gone = mates.filter((x) => x.out || sits(x.id)), signs: BreakoutSign[] = [];
        const jumped = facts.snaps !== null && facts.seasonSnaps !== null && facts.snaps - facts.seasonSnaps >= SNAP_JUMP - 1e-9;
        if (gone.length && (facts.snaps ?? 0) >= HALF_SNAPS && (!teamPoints || teamPoints.expected >= NEXT_MAN_UP_MIN)) signs.push({ key: "next_man_up", title: "Next man up", detail: `${listed(gone.map((x) => x.name))} out. He played ${percent(facts.snaps!)} of snaps last game.` });
        if (pos !== "RB" && ((facts.targets ?? 0) >= HEAVY_TARGETS || (facts.targetShare ?? 0) >= HEAVY_SHARE)) signs.push({ key: "heavy_workload", title: "Heavy workload", detail: `${(facts.targets ?? 0).toFixed(1)} targets a game, ${percent(facts.targetShare ?? 0)} of the team's, over his last 3.` });
        if (jumped) signs.push({ key: "snaps_jumped", title: "Snaps jumped", detail: `${percent(facts.snaps!)} last game, ${percent(facts.seasonSnaps!)} for the season.` });
        bigGame = {
          chance: bigGameChance(pos, { forecast: forecast!, fundamentals: total, teammateOut: gone.length > 0, teamPoints: teamPoints?.expected ?? null, snapsJumped: jumped }), usual: usualChance(pos, forecast!), signs, below: false,
        };
      } else if (pos !== "QB" && forecast !== null && !pool.has(id) && !sits(id)) {
        bigGame = { chance: belowChance(pos, { forecast, fundamentals: total }), usual: 0, signs: [], below: true };
      }
      const ranks = { mppg: mppgRank.get(id)!, fundamentals: scoreRank.get(id)! };
      players.set(id, { mppg, fundamentals: total, opponent: row.opp, groups: row.groups, ranks, startable: { mppg: ranks.mppg <= last, fundamentals: ranks.fundamentals <= last }, teamPoints, bigGame, played: started ? weekScore(m, data.weather, p) : null });
    }
  }
  return { players, cutoffs, questionable: [...questionable.values()].sort((a, b) => a.name.localeCompare(b.name) || cmpId(a.id, b.id)), hasForecast: !!forecasts, hasFacts: rows.some((r) => r.breakout) };
}
