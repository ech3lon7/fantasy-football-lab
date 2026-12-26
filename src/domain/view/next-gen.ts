import type { NflverseData } from "../../storage/nflverse-data";
import { playedHistory } from "../opportunity";
import { num } from "../contracts";
import type { Model, Player } from "../valuation";
import { formBar } from "./player-hero";

// Why a player is Hot or Cold, from Next Gen Stats, on the Story tab (approved next-gen reasons proposal).
// Display only: it changes no forecast, value or grade.
type Known = number | null;
export interface ReceivingGame { week: number; targets: Known; catches: Known; depth: Known; sep: Known; yacx: Known }
export interface RushingGame { week: number; att: Known; ryoe: Known; exp: Known }
export interface PassingGame { week: number; att: Known; cpoe: Known; comp: Known; air: Known }
export interface NextGenStats { receiving?: ReceivingGame[]; rushing?: RushingGame[]; passing?: PassingGame[] }

export type NextGenReason = "catching" | "downfield" | "after" | "running" | "workload" | "accuracy" | "depth";
// The drawing, in units of its 84 by 28 box. Every shape is already placed, so the component only draws and moves it.
export interface NextGenPlay {
  kind: "throw" | "after" | "run" | "workload";
  // The blue line. A passer stands behind it.
  lineX: number;
  passer: boolean;
  // His season average, where the play passes it, and where it ends.
  markX: number; nearX: number; endX: number;
  // The flight of a throw, and whether it lands in a ring.
  path: string | null; ring: boolean;
  dots: number[];
  tip: { x: number; width: number; from: "left" | "right" };
}
export interface NextGenRow { reason: NextGenReason; name: string; text: string; change: string; tone: "over" | "under"; play: NextGenPlay }
export interface NextGenLine { games: string; rows: NextGenRow[] }

// Of his last three games, how many need numbers, and how many over the season.
export const NEXT_GEN_RECENT = 2;
export const NEXT_GEN_SEASON = 4;
export const NEXT_GEN_ROWS = 3;
// A change this many usual changes from his season counts as a reason.
export const NEXT_GEN_NOTABLE = 0.75;

type Game = ReceivingGame | RushingGame | PassingGame;
// One game's number and how much the game counts, or null when a number it needs is missing: a missing number is never zero.
type Read = (game: Game) => [value: number, weight: number] | null;
interface Reason {
  key: NextGenReason;
  name: string;
  read: Read;
  // One standard deviation of last three against season, and the points it moves scoring by (2022 to 2024).
  usual: number;
  pull: number;
  // Measured against expected, so it can also describe a Steady player.
  expected: boolean;
}

const all = (values: Known[]): values is number[] => values.every((v) => v !== null && Number.isFinite(v));
const rate = (value: Known, weight: Known): [number, number] | null => (all([value, weight]) && weight! > 0 ? [value!, weight!] : null);
const perGame = (...parts: Known[]): [number, number] | null => (all(parts) ? [parts.reduce((a, b) => a * b, 1), 1] : null);

// Catches per 100 targets that throws of this depth and openness usually bring (every tracked WR and TE game, 2022 to 2024).
export const usualCatches = (depth: number, sep: number) => 62.2 - 1.18 * depth + 4.89 * sep;
const catching: Read = (game) => {
  const { targets, catches, depth, sep } = game as ReceivingGame;
  return all([targets, catches, depth, sep]) && targets! > 0 ? [(100 * catches!) / targets! - usualCatches(depth!, sep!), targets!] : null;
};
const downfield: Read = (game) => perGame((game as ReceivingGame).targets, (game as ReceivingGame).depth);
const after: Read = (game) => perGame((game as ReceivingGame).catches, (game as ReceivingGame).yacx);
const receiver = (usual: [number, number, number], pull: [number, number, number]): Reason[] => [
  { key: "catching", name: "Catching", read: catching, usual: usual[0], pull: pull[0], expected: true },
  { key: "downfield", name: "Downfield", read: downfield, usual: usual[1], pull: pull[1], expected: false },
  { key: "after", name: "After the catch", read: after, usual: usual[2], pull: pull[2], expected: true },
];
const REASONS: Record<string, { stat: keyof NextGenStats; reasons: Reason[] }> = {
  WR: { stat: "receiving", reasons: receiver([8.6, 20.1, 5.7], [1.69, 1.33, 0.91]) },
  TE: { stat: "receiving", reasons: receiver([7.6, 12.9, 4.6], [1.05, 1.15, 0.45]) },
  RB: { stat: "rushing", reasons: [
    { key: "running", name: "Running", read: (g) => rate((g as RushingGame).ryoe, (g as RushingGame).att), usual: 0.76, pull: 1.19, expected: true },
    { key: "workload", name: "Workload", read: (g) => perGame((g as RushingGame).exp), usual: 11.4, pull: 1.63, expected: false },
  ] },
  QB: { stat: "passing", reasons: [
    { key: "accuracy", name: "Accuracy", read: (g) => rate((g as PassingGame).cpoe, (g as PassingGame).att), usual: 3.4, pull: 1.1, expected: true },
    { key: "depth", name: "Depth", read: (g) => rate((g as PassingGame).air, (g as PassingGame).comp), usual: 0.96, pull: 0.92, expected: false },
  ] },
};

// Each player's tracked games by ESPN ID. Null without the file, or when it is for another season than the workbook.
export function nextGenStats(data: NflverseData | null, season: number): ReadonlyMap<string, NextGenStats> | null {
  const file = data?.nextGen;
  if (!file || !data.players || file.season !== season) return null;
  const idOf = new Map(data.players.filter((p) => p.gsis).map((p) => [p.gsis, p.espn]));
  const stats = new Map<string, NextGenStats>();
  const add = <K extends keyof NextGenStats>(stat: K, rows: ({ gsis: string } & NonNullable<NextGenStats[K]>[number])[]) => {
    for (const { gsis, ...game } of rows) {
      const id = idOf.get(gsis);
      if (!id) continue;
      const his = stats.get(id) ?? {};
      his[stat] = [...(his[stat] ?? []), game] as NextGenStats[K];
      stats.set(id, his);
    }
  };
  add("receiving", file.receiving);
  add("rushing", file.rushing);
  add("passing", file.passing);
  return stats;
}

function average(games: Game[], read: Read) {
  let total = 0, weight = 0, count = 0;
  for (const game of games) {
    const part = read(game);
    if (!part) continue;
    total += part[0] * part[1];
    weight += part[1];
    count += 1;
  }
  return { value: weight > 0 ? total / weight : null, count };
}

const f1 = (x: number) => Math.abs(x).toFixed(1);
const f0 = (x: number) => Math.abs(x).toFixed(0);
const yards = (n: string) => (n === "1" ? "yard" : "yards");

function words(key: NextGenReason, now: number, season: number, steady: boolean): { text: string; change: string } {
  const from = (was: string) => (steady ? `${was} all season` : `${now >= season ? "up" : "down"} from ${was}`);
  if (key === "accuracy" || key === "catching") {
    const what = key === "accuracy" ? ["completions", "passes"] : ["catches", "targets"];
    const side = (x: number) => (f1(x) === "0.0" ? "0.0" : `${f1(x)} ${x > 0 ? "more" : "fewer"}`);
    const text = f1(now) === "0.0" ? `as many ${what[0]} per 100 ${what[1]} as expected` : `${side(now)} ${what[0]} per 100 ${what[1]} than expected`;
    return { text, change: from(side(season)) };
  }
  if (key === "running") {
    const side = (x: number, unit = "") => `${f1(x)}${unit} ${x > 0 ? "over" : "under"}`;
    return { text: f1(now) === "0.0" ? "as many yards a carry as expected" : `${side(now, " yards a carry")} expected`, change: from(f1(season) === "0.0" ? "0.0" : side(season)) };
  }
  if (key === "after") {
    const under = (x: number) => x < 0 && f0(x) !== "0", n = f0(now);
    const was = !steady && under(now) === under(season) ? f0(season) : `${f0(season)} ${under(season) ? "under" : "extra"}`;
    return { text: under(now) ? `${n} ${yards(n)} a game under expected` : `${n} extra ${yards(n)} a game`, change: from(was) };
  }
  if (key === "downfield") return { text: `${now.toFixed(0)} air yards a game`, change: from(season.toFixed(0)) };
  if (key === "workload") return { text: `${now.toFixed(0)} expected rushing yards a game`, change: from(season.toFixed(0)) };
  return { text: `completions travel ${now.toFixed(1)} yards in the air`, change: from(season.toFixed(1)) };
}

const START = 6, PASS_LINE = 20, MARK = 50, CATCH = 20, STEP = 10, NEAREST = 9, FARTHEST = 28;
const r2 = (x: number) => Math.round(x * 100) / 100;

// The mark is always in the same place. How far the play ends from it is how unusual the change is.
function playOf(key: NextGenReason, moved: number, steady: boolean): NextGenPlay {
  const over = moved >= 0, far = Math.min(FARTHEST, Math.max(steady ? 0 : NEAREST, Math.abs(moved) * STEP));
  const endX = r2(MARK + (over ? far : -far)), nearX = Math.min(MARK, endX), passer = key === "accuracy" || key === "depth";
  const kind = key === "after" ? "after" : key === "running" ? "run" : key === "workload" ? "workload" : "throw";
  const dots: number[] = [];
  if (kind === "after") for (let x = CATCH + 7.5; x <= nearX - 0.5; x += 4) dots.push(x);
  return {
    kind, passer, lineX: passer ? PASS_LINE : START, markX: MARK, nearX, endX, dots,
    path: kind === "throw" ? `M${START} 21Q${r2((START + endX) / 2)} -9 ${endX} 21` : null,
    ring: key === "accuracy" || key === "catching",
    tip: { x: over ? MARK : r2(Math.min(endX, MARK - 2)), width: r2(Math.max(2, far)), from: over ? "left" : "right" },
  };
}

// Up to three reasons, the strongest first, or null when nothing explains his scoring. "Last three" and "season" are the games the workbook
// counts, so they match Recent 3 and the Hot or Cold bar.
export function nextGenLine(m: Model, p: Player, stats: ReadonlyMap<string, NextGenStats> | null): NextGenLine | null {
  const plan = REASONS[p.pos], tracked = plan && stats?.get(p.id)?.[plan.stat];
  const form = formBar(p.recent, p.blendedExpected).kind;
  if (!tracked || form === "unknown") return null;
  const weeks = (playedHistory(m.dataset).get(p.id) ?? []).map((row) => num(row.Week)), last = new Set(weeks.slice(-3));
  if (last.size < 3) return null;
  const played = new Set(weeks), season = (tracked as Game[]).filter((g) => played.has(g.week)), recent = season.filter((g) => last.has(g.week));
  const steady = form === "steady";
  const found = plan.reasons.flatMap((reason) => {
    const now = average(recent, reason.read), was = average(season, reason.read);
    if (now.value === null || was.value === null || now.count < NEXT_GEN_RECENT || was.count < NEXT_GEN_SEASON) return [];
    const moved = (now.value - was.value) / reason.usual, both = Math.min(Math.abs(now.value), Math.abs(was.value));
    const fits = steady
      ? reason.expected && now.value * was.value > 0 && both >= reason.usual
      : Math.abs(moved) >= NEXT_GEN_NOTABLE && moved > 0 === (form === "hot");
    if (!fits) return [];
    const strength = reason.pull * Math.abs(steady ? now.value / reason.usual : moved);
    const row: NextGenRow = { reason: reason.key, name: reason.name, ...words(reason.key, now.value, was.value, steady), tone: moved >= 0 ? "over" : "under", play: playOf(reason.key, moved, steady) };
    return [{ strength, count: now.count, row }];
  }).sort((a, b) => b.strength - a.strength).slice(0, NEXT_GEN_ROWS);
  if (!found.length) return null;
  return { games: found.every((x) => x.count === 3) ? "Last 3 games" : "2 of last 3 games", rows: found.map((x) => x.row) };
}
