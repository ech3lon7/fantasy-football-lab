import type { NflverseData } from "../../storage/nflverse-data";
import type { Model, Player } from "../valuation";
import { rankAmong, type Tone } from "./player-compare";

// The one-line Next Gen Stats brief on the Story tab (approved next-gen proposal). Display only: it changes no forecast, value or grade.
export interface NextGenStats {
  // Yards: how far downfield his targets are, the run after the catch to expect, and what he adds to it.
  receiving?: { depth: number; xyac: number; yacx: number };
  // Yards a carry, and how many of them are over expected.
  rushing?: { ypc: number; ryoe: number };
  // How far downfield he throws, completion points over expected, and seconds to throw.
  passing?: { depth: number; cpoe: number; ttt: number };
}

// The drawing, in units of its 84 by 28 box. Every shape is already placed, so the component only draws and moves it.
export interface NextGenTip { x: number; width: number; from: "left" | "right" }
export type NextGenPlay =
  | { kind: "catch"; catchX: number; dots: number[]; runX: number; endX: number; tip: NextGenTip }
  | { kind: "run"; lineX: number; markX: number; endX: number; tip: NextGenTip }
  | { kind: "pass"; path: string; targetX: number };
export interface NextGenLine { text: string; spoken: string; tone: Tone; play: NextGenPlay }

// With fewer other players than this there is no one to judge him against.
export const NEXT_GEN_MIN_OTHERS = 5;
// A completion rate this close to expected, in points, is average whatever his rank.
export const AVERAGE_ACCURACY = 1;
const START = 6, PASS_LINE = 22, END = 80, MIN_TIP = 2, RING = 6.5;
const CATCH_SCALE = 3, RUN_SCALE = 12, PASS_SCALE = 2.9;

const known = (...values: (number | null)[]) => values.every((v) => v !== null && Number.isFinite(v));
const f1 = (x: number) => Math.abs(x).toFixed(1);
const r2 = (x: number) => Math.round(x * 100) / 100;

// Each player's season totals by ESPN ID. Null without the file, or when it is for another season than the workbook.
export function nextGenStats(data: NflverseData | null, season: number): ReadonlyMap<string, NextGenStats> | null {
  const file = data?.nextGen;
  if (!file || !data.players || file.season !== season) return null;
  const idOf = new Map(data.players.filter((p) => p.gsis).map((p) => [p.gsis, p.espn]));
  const all = new Map<string, NextGenStats>();
  const add = (gsis: string, stats: NextGenStats) => {
    const id = idOf.get(gsis);
    if (id) all.set(id, { ...all.get(id), ...stats });
  };
  // A player with a number missing isn't drawn: a missing number is never zero.
  for (const { gsis, depth, xyac, yacx } of file.receiving) if (known(depth, xyac, yacx)) add(gsis, { receiving: { depth: depth!, xyac: xyac!, yacx: yacx! } });
  for (const { gsis, ypc, ryoe } of file.rushing) if (known(ypc, ryoe)) add(gsis, { rushing: { ypc: ypc!, ryoe: ryoe! } });
  for (const { gsis, depth, cpoe, ttt } of file.passing) if (known(depth, cpoe, ttt)) add(gsis, { passing: { depth: depth!, cpoe: cpoe!, ttt: ttt! } });
  return all;
}

// Units a yard, smaller only when the drawing would leave its box.
const scale = (start: number, yards: number, usual: number) => (yards * usual > END - start ? (END - start) / yards : usual);

function catchPlay({ depth, xyac, yacx }: NonNullable<NextGenStats["receiving"]>): NextGenPlay {
  const far = Math.max(depth, 0), expected = far + Math.max(xyac, 0), k = scale(START, expected + Math.max(yacx, 0), CATCH_SCALE);
  const catchX = START + far * k, runX = START + expected * k, width = Math.max(MIN_TIP, Math.abs(yacx) * k), over = yacx >= 0;
  const dots: number[] = [];
  for (let x = catchX + RING; x < runX - 1.2; x += 4) dots.push(r2(x));
  return { kind: "catch", catchX: r2(catchX), dots, runX: r2(runX), endX: r2(over ? runX + width : runX), tip: { x: r2(over ? runX : runX - width), width: r2(width), from: over ? "left" : "right" } };
}
function runPlay({ ypc, ryoe }: NonNullable<NextGenStats["rushing"]>): NextGenPlay {
  const gained = Math.max(ypc, 0), expected = Math.max(ypc - ryoe, 0), k = scale(START, Math.max(gained, expected), RUN_SCALE);
  const markX = START + expected * k, width = Math.max(MIN_TIP, Math.abs(gained - expected) * k), over = ryoe >= 0, lineX = over ? markX : markX - width;
  return { kind: "run", lineX: r2(lineX), markX: r2(markX), endX: r2(over ? markX + width : lineX), tip: { x: r2(lineX), width: r2(width), from: over ? "left" : "right" } };
}
function passPlay({ depth }: NonNullable<NextGenStats["passing"]>): NextGenPlay {
  const far = Math.max(depth, 0), targetX = PASS_LINE + far * scale(PASS_LINE, far, PASS_SCALE);
  return { kind: "pass", path: `M6 21Q${r2((START + targetX) / 2)} -9 ${r2(targetX)} 21`, targetX: r2(targetX) };
}

// His line, or null when he has no numbers this season or plays another position. Thirds are among players at his position on teams in the
// league, counting him, as in "How he compares".
export function nextGenLine(m: Model, p: Player, stats: ReadonlyMap<string, NextGenStats> | null): NextGenLine | null {
  const his = stats?.get(p.id);
  if (!stats || !his) return null;
  const others = m.players.filter((x) => x.id !== p.id && x.pos === p.pos && x.owner !== "0").map((x) => stats.get(x.id));
  const third = (read: (s: NextGenStats) => number | undefined) => {
    const pool = others.map((s) => s && read(s)).filter((v): v is number => v !== undefined), value = read(his);
    return value === undefined || pool.length < NEXT_GEN_MIN_OTHERS ? null : rankAmong(pool, value);
  };
  const say = (text: string, detail: string, place: string, of: number) =>
    `Next Gen Stats this season: ${text}. ${detail}, ${place} of ${of} ${p.pos}s on teams in your league.`;

  if ((p.pos === "WR" || p.pos === "TE") && his.receiving) {
    const s = his.receiving, extra = third((x) => x.receiving?.yacx), deep = third((x) => x.receiving?.depth);
    if (!extra || !deep) return null;
    // Under expected is never average or better.
    const tone: Tone = s.yacx < 0 ? "low" : extra.tone;
    const where = { good: "Deep target, ", middle: "", low: "Short target, " }[deep.tone];
    const after = { good: "extra yards", middle: "average", low: "little extra" }[tone];
    const text = where ? `${where}${after} after catch` : `${after[0].toUpperCase()}${after.slice(1)} after the catch`;
    const detail = `Targets ${s.depth.toFixed(1)} yards downfield and ${f1(s.yacx)} yards after the catch ${s.yacx < 0 ? "under" : "over"} expected`;
    return { text, tone, spoken: say(text, detail, extra.place, extra.of), play: catchPlay(s) };
  }
  if (p.pos === "RB" && his.rushing) {
    const s = his.rushing, rank = third((x) => x.rushing?.ryoe);
    if (!rank) return null;
    const even = f1(s.ryoe) === "0.0";
    // The words say over or under, so under is always low and over never is.
    const tone: Tone = even ? "middle" : s.ryoe < 0 ? "low" : rank.tone === "good" ? "good" : "middle";
    const text = even ? "As many yards a carry as expected" : `${f1(s.ryoe)} yards a carry ${s.ryoe < 0 ? "under" : "over"} expected`;
    const detail = `${s.ypc.toFixed(1)} yards a carry against ${(s.ypc - s.ryoe).toFixed(1)} expected`;
    return { text, tone, spoken: say(text, detail, rank.place, rank.of), play: runPlay(s) };
  }
  if (p.pos === "QB" && his.passing) {
    const s = his.passing, rank = third((x) => x.passing?.cpoe), hold = third((x) => x.passing?.ttt);
    if (!rank || !hold) return null;
    const tone: Tone = Math.abs(s.cpoe) < AVERAGE_ACCURACY ? "middle" : rank.tone === "low" && s.cpoe > 0 ? "middle" : rank.tone === "good" && s.cpoe < 0 ? "middle" : rank.tone;
    const text = { good: "Accurate", middle: "Average accuracy", low: "Inaccurate" }[tone] + { good: ", holds the ball", middle: "", low: ", throws quickly" }[hold.tone];
    const detail = `Passes ${s.depth.toFixed(1)} yards downfield, ${s.ttt.toFixed(1)} seconds to throw and a completion rate ${f1(s.cpoe)} points ${s.cpoe < 0 ? "under" : "over"} expected`;
    return { text, tone, spoken: say(text, detail, rank.place, rank.of), play: passPlay(s) };
  }
  return null;
}
