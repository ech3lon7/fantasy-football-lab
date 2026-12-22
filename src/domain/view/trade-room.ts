import type { Draft } from "../contracts";
import {
  chainPositionImpact,
  isOverallPosition,
  overallGradeSteps,
  overallStepsText,
  type ChainPositionChange,
  type PositionalGradeImpactRule,
} from "../chain-position-impact";
import { positionGradeScale } from "../trade-safeguards";
import { nextRefreshDefaults } from "../next-refresh";
import { readLineupBasis, tradeImpact } from "../trade-impact";
import type { TradeResult } from "../trades";
import type { Model, Player } from "../valuation";

type Impact = NonNullable<ReturnType<typeof tradeImpact>>["own"];

export type MoveTag =
  | "New"
  | "Up from bench"
  | "Leaves"
  | "To bench"
  | "Unfilled"
  | { shiftedFrom: string };

export interface LineupSlot {
  slot: string;
  id: string | null;
  name: string;
  // Expected PPG for the player; null when unavailable, never zero.
  eppg: string | null;
  // Shown only when something changed for this slot; an unchanged slot has no tag.
  tag: MoveTag | null;
}

export interface LineupMoves {
  week: number;
  before: LineupSlot[];
  after: LineupSlot[];
  // Plain sentences naming who is replaced and who shifts; empty when nothing moves.
  notes: string[];
}

const f1 = (x: number | null | undefined) =>
  x === null || x === undefined || !Number.isFinite(x) ? null : x.toFixed(1);

// Per slot before and after a trade for one team and week, using the same lineups the gain is computed from.
export function lineupMoves(
  m: Model,
  side: Impact,
  week: number,
  outgoing: string[],
  incoming: string[],
): LineupMoves | null {
  const w = side.weekly.find((x) => x.week === week);
  if (!w) return null;
  const slots = w.slots as string[],
    before = w.beforeIds as (string | null)[],
    after = w.ids as (string | null)[];
  const name = (id: string | null) => (id ? (m.byId.get(id)?.name ?? id) : "");
  const eppg = (id: string | null) =>
    id ? f1(m.byId.get(id)?.blendedExpected) : null;
  const beforeSlot = new Map<string, string>();
  before.forEach((id, i) => id && beforeSlot.set(id, slots[i]));
  const afterSet = new Set(after.filter((x): x is string => !!x)),
    beforeSet = new Set(before.filter((x): x is string => !!x));
  const afterRows = after.map((id, i): LineupSlot => {
    let tag: MoveTag | null = null;
    if (!id) tag = "Unfilled";
    else if (incoming.includes(id) && !beforeSet.has(id)) tag = "New";
    else if (!beforeSet.has(id)) tag = "Up from bench";
    else if (beforeSlot.get(id) !== slots[i])
      tag = { shiftedFrom: beforeSlot.get(id)! };
    return { slot: slots[i], id, name: name(id), eppg: eppg(id), tag };
  });
  const beforeRows = before.map((id, i): LineupSlot => {
    let tag: MoveTag | null = null;
    if (id && !afterSet.has(id))
      tag = outgoing.includes(id) ? "Leaves" : "To bench";
    return {
      slot: slots[i],
      id,
      name: name(id),
      eppg: eppg(id),
      tag: id ? tag : null,
    };
  });
  const notes: string[] = [];
  afterRows.forEach((row, i) => {
    if (!row.tag || row.tag === "Unfilled") return;
    if (typeof row.tag === "object")
      notes.push(
        `${row.name} shifts from ${row.tag.shiftedFrom} to ${row.slot}.`,
      );
    else {
      const replaced = before[i];
      notes.push(
        replaced && replaced !== row.id && !afterSet.has(replaced)
          ? `${row.name} ${row.tag === "New" ? "replaces" : "moves up for"} ${name(replaced)} at ${row.slot}.`
          : `${row.name} ${row.tag === "New" ? "joins" : "moves up from the bench"} at ${row.slot}.`,
      );
    }
  });
  return { week, before: beforeRows, after: afterRows, notes };
}

export interface GradeChip {
  position: string;
  before: string;
  after: string;
  // Signed steps on the position grade scale; positive is an upgrade.
  steps: number;
  text: string;
  tone: "positive" | "negative";
}

// Grade-step chips for the positions this trade actually moves; unaffected or ungraded positions return nothing.
export function gradeStepChips(
  m: Model,
  draft: Draft,
  result: TradeResult,
): { own: GradeChip[]; other: GradeChip[] } {
  const impact = chainPositionImpact(m, draft, result);
  const chips = (rows: typeof impact.own) =>
    rows
      .filter((r) => r.stepDelta !== null && r.stepDelta !== 0)
      .map((r): GradeChip => ({
        position: r.position,
        before: r.before,
        after: r.after,
        steps: r.stepDelta!,
        text: `${r.position} ${r.before}→${r.after} ${r.stepDelta! > 0 ? "+" : ""}${r.stepDelta}`,
        tone: r.stepDelta! > 0 ? "positive" : "negative",
      }));
  return { own: chips(impact.own), other: chips(impact.other) };
}

export interface OverallStepsView {
  text: string;
  tone: "good" | "bad" | "neutral";
  rows: {
    position: string;
    before: string;
    after: string;
    steps: string;
    weight: string;
    counts: string;
  }[];
  // Positions the trade touches that have no grade, so they are not in the total.
  noGrade: string[];
}

// One team's overall total and the steps × weight table behind it.
export function overallStepsView(
  changes: ChainPositionChange[],
): OverallStepsView {
  const total = overallGradeSteps(changes);
  return {
    text: overallStepsText(total),
    tone: !total ? "neutral" : total > 0 ? "good" : "bad",
    rows: changes
      .filter((c) => c.stepDelta)
      .map((c) => ({
        position: c.position,
        before: c.before,
        after: c.after,
        steps: `${c.stepDelta! > 0 ? "+" : "−"}${Math.abs(c.stepDelta!)}`,
        weight: c.weight == null ? "—" : c.weight.toFixed(1),
        counts: overallStepsText(overallGradeSteps([c])),
      })),
    noGrade: changes.filter((c) => c.stepDelta === null).map((c) => c.position),
  };
}

// Letters hide losses smaller than a letter, so say so when the total and the lineup point opposite ways.
export function gradeLineupDisagreement(
  total: number | null,
  gainPerWeek: number | null | undefined,
): string | null {
  if (total === null || gainPerWeek === null || gainPerWeek === undefined)
    return null;
  const points = Math.abs(gainPerWeek).toFixed(1);
  if (total >= 0.5 && gainPerWeek <= -0.25)
    return `Grades improve, but your lineup loses ${points} points a game.`;
  if (total <= -0.5 && gainPerWeek >= 0.25)
    return `Grades drop, but your lineup gains ${points} points a game.`;
  return null;
}

export interface GainSpread {
  // Per-week Expected PPG gain; null when the lineup gain cannot be scored.
  gain: number | null;
  // Square root of the summed squares of the next-refresh spreads of players whose lineup spot changes.
  spread: number | null;
  floor: number | null;
  ceiling: number | null;
  players: string[];
  // Two changed players on one NFL team are not independent, so the range is slightly understated.
  sharesNflTeam: boolean;
  reason: string;
}

// The lineup gain with a range, combining each changed player's spread as an independent value.
export function lineupGainSpread(
  m: Model,
  side: {
    weekly: {
      slots: string[];
      beforeIds: (string | null)[];
      ids: (string | null)[];
    }[];
  },
  gain: number | null,
): GainSpread {
  const changed = new Set<string>();
  for (const w of side.weekly) {
    const slots = w.slots as string[],
      before = w.beforeIds as (string | null)[],
      after = w.ids as (string | null)[];
    const where = new Map<string, string>();
    before.forEach((id, i) => id && where.set(id, slots[i]));
    const placed = new Map<string, string>();
    after.forEach((id, i) => id && placed.set(id, slots[i]));
    for (const [id, slot] of placed)
      if (where.get(id) !== slot) changed.add(id);
    for (const id of where.keys()) if (!placed.has(id)) changed.add(id);
  }
  const players = [...changed]
    .map((id) => m.byId.get(id))
    .filter((p): p is Player => !!p);
  const spreads = players.map((p) => nextRefreshDefaults(m, p).spread);
  const missing = players.filter((_, i) => spreads[i] === null);
  const sharesNflTeam =
    new Set(players.map((p) => p.nfl)).size < players.length;
  const base = {
    gain,
    players: players.map((p) => p.name),
    sharesNflTeam,
  };
  if (gain === null)
    return {
      ...base,
      spread: null,
      floor: null,
      ceiling: null,
      reason: "The lineup gain cannot be scored.",
    };
  if (players.length === 0)
    return { ...base, spread: null, floor: null, ceiling: null, reason: "" };
  if (missing.length)
    return {
      ...base,
      spread: null,
      floor: null,
      ceiling: null,
      reason: `Spread unavailable for ${missing.map((p) => p.name).join(", ")}.`,
    };
  // Every changed player has a spread here: the missing case returned above.
  const spread = Math.sqrt(
    spreads.reduce<number>((total, s) => total + (s ?? 0) ** 2, 0),
  );
  return {
    ...base,
    spread,
    floor: gain - spread,
    ceiling: gain + spread,
    reason: "",
  };
}

export type VerdictTone = "good" | "bad" | "warn" | "neutral";
export interface Verdict {
  id: "surplus" | "lineup" | "legality" | "uncertainty";
  label: string;
  summary: string;
  tone: VerdictTone;
  detail: string[];
  // The deal-grade advantage on a bar from -1 to 1 (capped at 100%); null when it cannot be computed. Surplus verdict only.
  bar?: { value: number | null; tone: VerdictTone; percent: string | null };
}

// The four separate verdicts. None of them feeds another, and there is no combined score.
export function verdicts(
  m: Model,
  result: TradeResult,
  basis?: string,
): Verdict[] | null {
  if (!result.valid) return null;
  const impact = tradeImpact(result, readLineupBasis(basis))!;
  const spread = lineupGainSpread(m, impact.own, impact.own.expectedPerWeek);
  const surplusTone: VerdictTone =
    result.surplusTest === "UNAVAILABLE"
      ? "neutral"
      : result.surplusTest === "PASS"
        ? "good"
        : "bad";
  const gain = spread.gain;
  return [
    {
      id: "surplus",
      label: "Surplus exchange",
      summary: result.grade,
      tone: surplusTone,
      bar: advantageBar(m, result),
      detail: [
        `Incoming surplus ${result.incoming.toFixed(1)} versus outgoing ${result.outgoing.toFixed(1)}.`,
        `Package test: ${result.surplusTest}${result.surplusTest === "FAIL" ? `, short by ${result.surplusShortfall.toFixed(1)}` : ""}.`,
      ],
    },
    {
      id: "lineup",
      label: "Lineup impact (EPPG)",
      summary:
        gain === null
          ? "Unavailable"
          : `${gain > 0 ? "+" : ""}${gain.toFixed(1)}${spread.spread === null ? "" : ` ± ${spread.spread.toFixed(1)}`}`,
      tone:
        gain === null
          ? "neutral"
          : gain > 0
            ? "good"
            : gain < 0
              ? "bad"
              : "neutral",
      detail: [
        "Lineup gain ± spread, per remaining week.",
        ...(spread.floor !== null && spread.ceiling !== null
          ? [
              `Floor ${spread.floor.toFixed(1)}, expected ${gain!.toFixed(1)}, ceiling ${spread.ceiling.toFixed(1)}.`,
            ]
          : spread.reason
            ? [spread.reason]
            : []),
        ...(spread.sharesNflTeam
          ? [
              "Two players whose lineup spot changes share an NFL team, so this range is slightly understated.",
            ]
          : []),
      ],
    },
    {
      id: "legality",
      label: "Legality",
      summary: result.legality ? "Legal" : "Needs changes",
      tone: result.legality ? "good" : "bad",
      detail: [
        result.dropsA.length + result.dropsB.length > 0
          ? `Required drops: ${[...result.dropsA, ...result.dropsB].map((id) => m.byId.get(id)?.name ?? id).join(", ")}.`
          : "No drops are required.",
      ],
    },
    {
      id: "uncertainty",
      label: "Uncertainty",
      summary: result.uncertainty.length ? "Review" : "Low",
      tone: result.uncertainty.length ? "warn" : "good",
      detail: result.uncertainty.length
        ? result.uncertainty
        : ["No injury, data or baseline concerns were found."],
    },
  ];
}

export interface TapeRow {
  label: string;
  send: string | null;
  receive: string | null;
  sendPct?: number;
  receivePct?: number;
}

// Side-by-side totals for the players being sent and received; a total is null when any player's value is missing.
export function taleOfTape(m: Model, draft: Draft, full = false): TapeRow[] {
  const sideNum = (ids: string[], read: (p: Player) => number | null): number | null => {
    const players = ids
      .map((id) => m.byId.get(id))
      .filter((p): p is Player => !!p);
    const values = players.map(read);
    return players.length === 0 || values.some((v) => v === null)
      ? null
      : (values as number[]).reduce((a, b) => a + b, 0);
  };
  const row = (label: string, read: (p: Player) => number | null): TapeRow => {
    const l = sideNum(draft.give, read);
    const r = sideNum(draft.get, read);
    const maxVal = Math.max(l ?? 0, r ?? 0, 1);
    return {
      label,
      send: l === null ? null : l.toFixed(1),
      receive: r === null ? null : r.toFixed(1),
      sendPct: l !== null ? Math.max(4, Math.round((l / maxVal) * 100)) : 0,
      receivePct: r !== null ? Math.max(4, Math.round((r / maxVal) * 100)) : 0,
    };
  };
  if (!full) {
    return [
      row("Expected PPG (sum)", (p) => p.blendedExpected),
      row("Value PPG (sum)", (p) => p.value),
      row("Surplus (positive VORP)", (p) => p.positive),
    ];
  }
  return [
    row("Expected PPG", (p) => p.blendedExpected),
    row("Value PPG", (p) => p.value),
    row("Recent PPG", (p) => p.recent ?? p.actual),
    row("ESPN season PPG", (p) => p.projected ?? p.actual),
    row("Surplus index", (p) => p.positive),
  ];
}

const gradeScale = positionGradeScale;

// A one-line, plain-language reading of a grade goal, for example "Your WR is D+ today. +2 steps means C or better."
// Only your own team's current grade is known here; goals about their team are described without a grade.
export function gradeGoalSentence(
  rule: PositionalGradeImpactRule,
  ownGrade: string | null,
  weights?: ReadonlyMap<string, number>,
): string {
  const overall = isOverallPosition(rule.position);
  const type =
    rule.type ??
    (rule.side === "own"
      ? rule.steps > 0
        ? "upgrade"
        : "drop_limit"
      : rule.steps > 0
        ? "upgrade"
        : rule.steps === 0
          ? "drop_limit"
          : "deplete");
  const n = Math.abs(rule.steps);
  const steps = (k: number) => `${k} step${k === 1 ? "" : "s"}`;
  // Says what an overall number means, in this league's own weights.
  const dst = weights?.get("D/ST");
  const meaning = ` One RB or WR letter counts as about 1${dst ? `; one D/ST letter as ${dst}` : ""}.`;
  const tail = overall ? meaning : "";
  if (rule.side === "other") {
    const who = overall
      ? "Their overall grade steps"
      : `Their ${rule.position}`;
    if (type === "match_net")
      return `Their overall steps must be within 0.5 of your overall steps.${tail}`;
    if (type === "upgrade")
      return `${who} must improve by ${steps(n)} or more.${tail}`;
    if (type === "deplete") return `${who} must drop at least ${steps(n)}.${tail}`;
    return n === 0
      ? `${who} must not drop.${tail}`
      : `${who} may drop at most ${steps(n)}.${tail}`;
  }
  if (overall)
    return type === "upgrade"
      ? `Your overall steps must total +${n} or more.${tail}`
      : `Your overall steps must not fall below ${n === 0 ? "0" : `−${n}`}.${tail}`;
  const at = ownGrade ? gradeScale.findIndex((g) => g === ownGrade) : -1;
  if (at < 0)
    return `Your ${rule.position} has no grade today, so this goal cannot be met.`;
  if (type === "upgrade") {
    const to = at + n;
    return to > gradeScale.length - 1
      ? `Your ${rule.position} is ${ownGrade} today. +${n} steps is out of reach: ${gradeScale[gradeScale.length - 1]} is the top grade.`
      : `Your ${rule.position} is ${ownGrade} today. +${n} step${n === 1 ? "" : "s"} means ${gradeScale[to]} or better.`;
  }
  const floor = Math.max(0, at - n);
  return n === 0
    ? `Your ${rule.position} is ${ownGrade} today. No drop keeps ${ownGrade} or better.`
    : `Your ${rule.position} is ${ownGrade} today. Dropping at most ${steps(n)} keeps ${gradeScale[floor]} or better.`;
}

// The centred advantage bar: positive is green, a modest loss orange, a larger loss red, and even or unavailable neutral.
function advantageBar(m: Model, result: Extract<TradeResult, { valid: true }>) {
  if (result.grade.startsWith("UNAVAILABLE"))
    return { value: null, tone: "neutral" as VerdictTone, percent: null };
  // Zero outgoing surplus with positive incoming has no percentage but is plainly favourable.
  const raw =
    result.advantage ?? (result.outgoing === 0 && result.incoming > 0 ? 1 : 0);
  const value = Math.max(-1, Math.min(1, raw));
  const tone: VerdictTone =
    raw > 0
      ? "good"
      : raw === 0
        ? "neutral"
        : raw > -m.settings.BadLossPct
          ? "warn"
          : "bad";
  return {
    value,
    tone,
    percent:
      result.advantage === null
        ? null
        : `${result.advantage > 0 ? "+" : ""}${(result.advantage * 100).toFixed(0)}%`,
  };
}
