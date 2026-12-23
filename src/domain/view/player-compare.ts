import { num, str, type Position } from "../contracts";
import { signedPoints } from "../fundamentals";
import { marketStatus, playedHistory } from "../opportunity";
import type { Model, Player } from "../valuation";
import type { Provenance } from "./player-card";
import { ordinal } from "./things-to-know";

// The Numbers tab's "How he compares" panel and its "All numbers" drawer (approved numbers-compare proposal). Display only: it reads
// finished model values and changes no forecast, value or grade.
export const COMPARE_MIN_GAMES = 4;
// The same change and games the Scouting map's Trending view uses.
export const FORM_CHANGE = 4, FORM_GAMES = 6;

// Cooling: down as much as Cold, but his last 3 games still rank in the top third.
export type Form = "Hot" | "Cold" | "Cooling" | "Steady";
export type Tone = "good" | "middle" | "low";
export interface CompareWeek { week: number; points: number | null; above: boolean }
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
  // Places on the bar, 0 left to 1 right. dot is him, before is the hollow dot, line is the free-agent line, marks are the other players.
  dot: number | null; before: number | null; line: number | null; marks: number[];
  // The whole row as one sentence for screen readers.
  spoken: string;
}
export interface PlayerCompare {
  form: Form | null; headline: string; detail: string;
  average: number | null; weeks: CompareWeek[]; weeksSpoken: string;
  rows: CompareRow[]; key: string;
}

export const workName = (pos: Position): string | null =>
  pos === "QB" ? "Runs a game" : pos === "RB" ? "Carries and targets a game" : pos === "WR" || pos === "TE" ? "Targets a game" : null;
const one: Record<string, string> = { QB: "a QB", RB: "an RB", WR: "a WR", TE: "a TE", K: "a kicker", "D/ST": "a defense" };
const f1 = (x: number) => x.toFixed(1).replace("-", "−");
const fixed = (x: number | null, digits = 2) => (x === null || !Number.isFinite(x) ? null : x.toFixed(digits));

interface RowInput {
  key: CompareRow["key"]; label: string; sub: string; display: string | null; reason: string;
  // His own value and everyone's; before and line share the same scale.
  value: number | null; read: (p: Player) => number | null; before?: number | null; line?: number | null;
}
function buildRow(others: Player[], x: RowInput): CompareRow {
  const pool = x.value === null ? [] : others.map(x.read).filter((v): v is number => v !== null && Number.isFinite(v));
  const base = { key: x.key, label: x.label, sub: x.sub, display: x.display };
  const said = `${x.label}: ${x.display ?? "not available"}${x.sub ? `, ${x.sub}` : ""}`;
  if (x.value === null || !pool.length) {
    const reason = x.value === null ? x.reason : "No one to compare him with.";
    return { ...base, rank: null, reason, tone: null, dot: null, before: null, line: null, marks: [], spoken: `${said}. ${reason}` };
  }
  const value = x.value, before = x.before ?? null, line = x.line ?? null;
  // Equal values share the better place. He always counts, so a free agent can't be 22nd of 21.
  const place = 1 + pool.filter((v) => v > value).length, of = pool.length + 1;
  const all = [...pool, value, ...[before, line].filter((v): v is number => v !== null)];
  const low = Math.min(...all), high = Math.max(...all);
  const at = (v: number) => (high === low ? 0.5 : (v - low) / (high - low));
  const rank = `${ordinal(place)} of ${of}`;
  return {
    ...base, rank, reason: "", tone: place <= of / 3 ? "good" : place <= (2 * of) / 3 ? "middle" : "low",
    dot: at(value), before: before === null ? null : at(before), line: line === null ? null : at(line), marks: pool.map(at).sort((a, b) => a - b),
    spoken: `${said}. ${rank}.`,
  };
}

export function playerCompare(m: Model, id: string): PlayerCompare | null {
  const p = m.byId.get(id);
  if (!p) return null;
  // Players at his position on a team in the league with enough games, without him.
  const others = m.players.filter((x) => x.id !== p.id && x.pos === p.pos && x.owner !== "0" && x.games >= COMPARE_MIN_GAMES);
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

  const played = new Map((playedHistory(m.dataset).get(p.id) ?? []).map((r) => [num(r.Week), num(r.Points)]));
  const weeks: CompareWeek[] = p.games > 0 ? Array.from({ length: Math.max(0, m.current - 1) }, (_, i) => {
    const points = played.get(i + 1) ?? null;
    return { week: i + 1, points, above: points !== null && p.actual !== null && points > p.actual };
  }) : [];
  const weeksSpoken = weeks.length ? `Points by week: ${weeks.map((w) => `week ${w.week}, ${w.points === null ? "did not play" : f1(w.points)}`).join("; ")}.` : "";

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
  return { form, headline, detail, average: p.actual, weeks, weeksSpoken, rows, key: `Each mark is ${one[p.pos] ?? "a player"} on a team in your league` };
}

export interface NumberEntry {
  label: string; provenance: Provenance;
  // Null when missing; the reason then says why.
  display: string | null; reason: string;
  // Shown with the app's explained signal badge.
  signal?: boolean;
}
export interface AllNumbers { groups: { title: string; items: NumberEntry[] }[]; unavailable: NumberEntry[]; notes: string[] }

export const rosterSlotNames: Record<number, string> = {
  0: "QB starter", 2: "RB starter", 4: "WR starter", 6: "TE starter", 16: "D/ST starter", 17: "K starter", 20: "Bench", 21: "IR", 23: "FLEX starter",
};
const share = (x: number | null) => (x === null || !Number.isFinite(x) ? null : `${(x * 100).toFixed(1)}%`);

// Every number the Numbers tab has ever listed for him, each once.
export function allNumbers(m: Model, id: string): AllNumbers | null {
  const p = m.byId.get(id);
  if (!p) return null;
  const o = p.opportunity, work = workName(p.pos), noGames = "No completed games yet.", noProjection = "ESPN has no projection.";
  const noWork = work ? (p.games > 0 ? "His weekly counts are missing." : noGames) : "Not counted for this position.", extra = "Needs player-week data you import.";
  const noMarket = "Needs a current market reference.";
  const e = (label: string, provenance: Provenance, display: string | null, reason: string, signal = false): NumberEntry =>
    ({ label, provenance, display: display === "" ? null : display, reason: display === null || display === "" ? reason : "", ...(signal ? { signal } : {}) });
  const groups: AllNumbers["groups"] = [
    { title: "Scoring", items: [
      e("Season PPG", "fact", fixed(p.actual), noGames),
      e("Last 3 games PPG", "fact", fixed(p.recent), noGames),
      e("Season points", "fact", fixed(typeof p.raw.ActualPoints === "number" ? p.raw.ActualPoints : null), noGames),
      e("Games played", "fact", String(p.games), noGames),
      e("Typical swing, up or down", "fact", fixed(p.scoringSD), "Needs at least two games."),
      e("Expected touchdowns", "model", fixed(p.xtd), "Not worked out for him."),
      e("Buy low or sell high", "model", p.regression || null, "Not worked out for him.", true),
    ] },
    { title: "Workload", items: [
      e(`${work ?? "Workload"}, last 3`, "fact", fixed(o.recentRate), noWork),
      e(`${work ?? "Workload"}, earlier`, "fact", fixed(o.priorRate), p.games > 3 ? noWork : "Needs more than 3 games."),
      e(`${work ?? "Workload"}, season`, "fact", fixed(o.rate), noWork),
      e("Workload change", "fact", o.delta === null ? null : `${o.delta > 0 ? "+" : ""}${fixed(o.delta)}`.replace("-", "−"), p.games > 3 ? noWork : "Needs more than 3 games."),
      // For a QB the workload is his runs, and for a WR or TE his targets, so those aren't listed again.
      ...(p.pos === "QB" ? [] : [e("Carries a game, last 3", "fact", fixed(o.recentCarries), noWork)]),
      ...(p.pos === "WR" || p.pos === "TE" ? [] : [e("Targets a game, last 3", "fact", fixed(o.recentTargets), "Not counted for this position.")]),
      e("Catches a game, last 3", "fact", fixed(o.recentReceptions), "No catches recorded."),
      e("Share of targets", "fact", share(p.targetShare), "Not counted for him."),
      e("Share of carries", "fact", share(p.rushShare), "Not counted for him."),
      e("Snap share, last 3", "fact", share(o.snapShare), extra),
      e("Routes run, last 3", "fact", share(o.routes), extra),
      e("Carries inside the 5 a game", "fact", fixed(o.rushInside5), extra),
      e("Red-zone targets a game", "fact", fixed(o.redZoneTargets), extra),
      e("WOPR, last 3", "model", fixed(o.wopr), extra),
      e("Expected points from usage", "model", fixed(o.usageXFP), extra),
      e("Points over expected from usage", "model", fixed(o.fpoe), extra),
    ] },
    { title: "Projections", items: [
      e(`ESPN Week ${m.current}`, "espn", fixed(p.weekly), noProjection),
      e("ESPN season PPG", "espn", fixed(p.projected), noProjection),
      e("Expected PPG", "model", fixed(p.blendedExpected), p.status),
      // Only a workload scenario makes this differ from Expected PPG.
      ...(p.expected !== p.blendedExpected ? [e("Expected PPG with your workload scenario", "model", fixed(p.expected), p.status)] : []),
      e("Weight on his own games", "model", share(p.weight), noGames),
      e("Season PPG minus ESPN", "model", fixed(p.gap)?.replace("-", "−") ?? null, "Needs games and an ESPN projection."),
      e("Season PPG minus ESPN, %", "model", share(p.gapPct)?.replace("-", "−") ?? null, "Needs games and an ESPN projection."),
      e("Points from workload alone (experimental)", "model", fixed(p.roleForecast), "Not worked out for him."),
    ] },
    { title: "Value", items: [
      e("Value PPG", "model", fixed(p.value), p.status),
      e("Taken off for uneven scoring", "model", fixed(p.penalty), p.status),
      e("Replacement Value PPG", "model", fixed(p.baseline), p.baselineStatus),
      e("VORP through final week", "model", fixed(p.vorp, 1)?.replace("-", "−") ?? null, p.baselineStatus),
      e("Surplus index", "model", fixed(p.index, 1)?.replace("-", "−") ?? null, p.baselineStatus),
      e("Value points left this season", "model", fixed(p.value === null ? null : p.value * p.available), p.status),
      e("Games left he can play", "model", String(p.available), ""),
      e("Market rank, rest of season", "model", o.market?.ROSOverallRank == null ? null : String(o.market.ROSOverallRank), noMarket),
      e("Market trade value", "model", o.market?.TradeValue == null ? null : fixed(num(o.market.TradeValue)), noMarket),
    ] },
    { title: "Draft and league", items: [
      e("Average draft position", "fact", fixed(p.adp, 1), "No draft position in the workbook."),
      e("Rank now against draft position", "model", fixed(p.edge, 0)?.replace("-", "−") ?? null, "Needs a rank and a draft position."),
      e("Injury status", "fact", p.injury || null, "No status in the workbook.", true),
      e("Opponent", "fact", p.opponent || null, "No game this week."),
      e("Bye week", "fact", p.bye > 0 ? String(p.bye) : null, "No bye in the workbook."),
      e("ESPN roster slot", "fact", p.owner === "0" ? null : rosterSlotNames[p.slot] ?? "Unknown", "He isn't on a team in your league."),
      ...(p.uncertain ? [e("Return week you chose", "model", o.returnWeek === null ? null : String(o.returnWeek), "His return date is unknown.")] : []),
    ] },
  ];
  const all = groups.flatMap((g) => g.items);
  return {
    groups: groups.map((g) => ({ ...g, items: g.items.filter((x) => x.display !== null) })).filter((g) => g.items.length),
    unavailable: all.filter((x) => x.display === null),
    notes: [
      `Workload: ${o.source}. ${o.recentGames} recent games; ${o.priorGames} earlier games.`,
      o.supplementalStatus,
      `Market: ${marketStatus(o.market)}${o.market ? ` (${str(o.market.Source)}, ${str(o.market.AsOfUTC)})` : ""}.`,
      "Points from workload alone is an estimate from recent usage, not a prediction of his next Expected PPG.",
      `Data: ${p.status}. Free agents: ${p.baselineStatus}.`,
    ].filter(Boolean),
  };
}
