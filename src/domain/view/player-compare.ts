import type { Position } from "../contracts";
import { signedPoints } from "../fundamentals";
import type { Model, Player } from "../valuation";
import { ordinal } from "./things-to-know";

// The Numbers tab's "How he compares" panel (approved numbers-compare and numbers-visual proposals). Display only: it reads finished model
// values and changes no forecast, value or grade.
export const COMPARE_MIN_GAMES = 4;
// The same change and games the Scouting map's Trending view uses.
export const FORM_CHANGE = 4, FORM_GAMES = 6;

// Cooling: down as much as Cold, but his last 3 games still rank in the top third.
export type Form = "Hot" | "Cold" | "Cooling" | "Steady";
export type Tone = "good" | "middle" | "low";
// Where he ranks among a group, and every place on the bar, 0 left to 1 right. dot is him, before is the hollow dot, line is the
// free-agent line, marks are the other players.
export interface Ranking {
  place: string; of: number; tone: Tone;
  dot: number; before: number | null; line: number | null; marks: number[];
}
export interface CompareRow {
  key: "week" | "recent" | "work" | "value";
  label: string;
  // The small text under the label.
  sub: string;
  // The big number; null shows a dash and the reason.
  display: string | null;
  // "6th of 17"; null when he isn't ranked, and then the reason says why.
  rank: string | null;
  reason: string;
  tone: Tone | null;
  // Places on the bar, as in Ranking; dot is null when he isn't ranked.
  dot: number | null; before: number | null; line: number | null; marks: number[];
  // The whole row as one sentence for screen readers.
  spoken: string;
}
export interface PlayerCompare {
  form: Form | null; headline: string; detail: string;
  rows: CompareRow[]; key: string;
}

export const workName = (pos: Position): string | null =>
  pos === "QB" ? "Runs a game" : pos === "RB" ? "Carries and targets a game" : pos === "WR" || pos === "TE" ? "Targets a game" : null;
export const onePlayer: Record<string, string> = { QB: "a QB", RB: "an RB", WR: "a WR", TE: "a TE", K: "a kicker", "D/ST": "a defense" };
const f1 = (x: number) => x.toFixed(1).replace("-", "−");

// Ranks a value among the other players' values, highest first; null when there is no one to compare him with.
export function rankAmong(pool: number[], value: number, before: number | null = null, line: number | null = null): Ranking | null {
  if (!pool.length) return null;
  // Equal values share the better place. He always counts, so a free agent can't be 22nd of 21.
  const place = 1 + pool.filter((v) => v > value).length, of = pool.length + 1;
  const all = [...pool, value, ...[before, line].filter((v): v is number => v !== null)];
  const low = Math.min(...all), high = Math.max(...all);
  const at = (v: number) => (high === low ? 0.5 : (v - low) / (high - low));
  return {
    place: ordinal(place), of, tone: place <= of / 3 ? "good" : place <= (2 * of) / 3 ? "middle" : "low",
    dot: at(value), before: before === null ? null : at(before), line: line === null ? null : at(line), marks: pool.map(at).sort((a, b) => a - b),
  };
}
// Players at his position on a team in the league with enough games, without him.
export const comparePlayers = (m: Model, p: Player): Player[] =>
  m.players.filter((x) => x.id !== p.id && x.pos === p.pos && x.owner !== "0" && x.games >= COMPARE_MIN_GAMES);

interface RowInput {
  key: CompareRow["key"]; label: string; sub: string; display: string | null; reason: string;
  // His own value and everyone's; before and line share the same scale.
  value: number | null; read: (p: Player) => number | null; before?: number | null; line?: number | null;
}
function buildRow(others: Player[], x: RowInput): CompareRow {
  const pool = x.value === null ? [] : others.map(x.read).filter((v): v is number => v !== null && Number.isFinite(v));
  const base = { key: x.key, label: x.label, sub: x.sub, display: x.display };
  const said = `${x.label}: ${x.display ?? "not available"}${x.sub ? `, ${x.sub}` : ""}`;
  const ranked = x.value === null ? null : rankAmong(pool, x.value, x.before, x.line);
  if (!ranked) {
    const reason = x.value === null ? x.reason : "No one to compare him with.";
    return { ...base, rank: null, reason, tone: null, dot: null, before: null, line: null, marks: [], spoken: `${said}. ${reason}` };
  }
  const { place, of, ...bar } = ranked, rank = `${place} of ${of}`;
  return { ...base, ...bar, rank, reason: "", spoken: `${said}. ${rank}.` };
}

export function playerCompare(m: Model, id: string): PlayerCompare | null {
  const p = m.byId.get(id);
  if (!p) return null;
  const others = comparePlayers(m, p);
  const noGames = "No completed games yet.";
  const before = p.games >= FORM_GAMES && p.actual !== null && p.recent !== null ? (p.actual * p.games - 3 * p.recent) / (p.games - 3) : null;
  const change = before === null ? null : p.recent! - before;
  // A tiny rounding error in the averages must not decide an exact 4.
  const recentRow = buildRow(others, {
    key: "recent", label: "Last 3 games", sub: p.actual === null ? "" : `Season ${f1(p.actual)}`,
    value: p.recent, display: p.recent === null ? null : f1(p.recent), reason: noGames, read: (x) => x.recent, before: p.actual,
  });
  const form: Form | null = change === null ? null : change >= FORM_CHANGE - 1e-9 ? "Hot"
    : change <= 1e-9 - FORM_CHANGE ? (recentRow.tone === "good" ? "Cooling" : "Cold") : "Steady";
  const headline = form ? `${form}: ${f1(p.recent!)} a game over his last 3` : p.games > 0 ? `Only ${p.games} game${p.games === 1 ? "" : "s"} so far` : "No games yet";
  const detail = before !== null ? `He averaged ${f1(before)} in the games before that.`
    : p.games > 0 && p.actual !== null ? (p.games === 1 ? `He scored ${f1(p.actual)}.` : `He averages ${f1(p.actual)} a game.`) : "";

  const bye = p.bye === m.current, projected = p.weekly !== null && p.weekly > 0 && !bye;
  const rows: CompareRow[] = [buildRow(others, {
    key: "week", label: "This week", sub: "ESPN", value: projected ? p.weekly : null,
    // A projection of 0 is a real number, so it shows as 0.0 without a rank.
    display: bye || p.weekly === null ? null : f1(p.weekly),
    reason: bye ? "On a bye this week." : p.weekly === null ? "ESPN has no projection." : "ESPN doesn't expect him to score.",
    read: (x) => (x.bye !== m.current && x.weekly !== null && x.weekly > 0 ? x.weekly : null),
  }), recentRow];
  const work = workName(p.pos);
  if (work) rows.push(buildRow(others, {
    key: "work", label: work, sub: p.opportunity.priorRate === null ? "" : `Was ${f1(p.opportunity.priorRate)}`,
    value: p.opportunity.recentRate, display: p.opportunity.recentRate === null ? null : f1(p.opportunity.recentRate),
    reason: p.games > 0 ? "His weekly counts are missing." : noGames, read: (x) => x.opportunity.recentRate, before: p.opportunity.priorRate,
  }));
  const edge = p.value !== null && p.baseline !== null ? p.value - p.baseline : null;
  rows.push(buildRow(others, {
    key: "value", label: "Value a game", sub: p.baseline === null ? "" : `Free agents ${f1(p.baseline)}`,
    value: edge === null ? null : p.value, display: edge === null ? null : signedPoints(edge),
    reason: p.value === null ? "Not enough data to value him." : "No free agents to compare him with.", read: (x) => x.value, line: p.baseline,
  }));
  return { form, headline, detail, rows, key: `Each mark is ${onePlayer[p.pos] ?? "a player"} on a team in your league` };
}

export const rosterSlotNames: Record<number, string> = {
  0: "QB starter", 2: "RB starter", 4: "WR starter", 6: "TE starter", 16: "D/ST starter", 17: "K starter", 20: "Bench", 21: "IR", 23: "FLEX starter",
};
