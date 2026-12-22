import { positions, type Draft } from "./contracts";
import {
  teamsAssessment,
  teamsAssessmentWith,
  type PositionGrade,
  type TeamsAssessmentCache,
} from "./lineups";
import { positionGradeScale } from "./trade-safeguards";
import type { TradeResult } from "./trades";
import type { Model } from "./valuation";

export type MinimalTradeResult = {
  valid: boolean;
  legality?: boolean;
  legalA: string[];
  legalB: string[];
  dropsA?: string[];
  dropsB?: string[];
  initialB?: string[];
  irA?: string[];
  irB?: string[];
};

// Grade limits are optional preferences and never change the existing scoring, valuation, or grading formulas.
export interface ChainGradeLimit {
  side: "own" | "other" | "both";
  maximumDrop: number;
}

export type GradeImpactSide = "own" | "other";
// One list drives both the type and saved-trade validation, so new goal types cannot silently break saving.
export const gradeImpactTypes = [
  "upgrade",
  "drop_limit",
  "deplete",
  "match_net",
] as const;
export type GradeImpactType = (typeof gradeImpactTypes)[number];

export interface PositionalGradeImpactRule {
  id: string;
  side: GradeImpactSide;
  position: string;
  steps: number;
  type?: GradeImpactType;
}

export const isOverallPosition = (position: string) =>
  position.toUpperCase() === "OVERALL";

// Goals count whole letters; only an overall upgrade may ask for half an RB/WR letter.
export const validGoalSteps = (
  rule: Pick<PositionalGradeImpactRule, "position" | "steps" | "type">,
) =>
  Number.isInteger(rule.steps) ||
  (rule.steps === 0.5 &&
    isOverallPosition(rule.position) &&
    (rule.type ?? "upgrade") === "upgrade");

export interface ChainPositionChange {
  position: string;
  before: string;
  after: string;
  drop: number | null;
  stepDelta: number | null; // Signed: positive = upgrade, negative = downgrade
  // What one letter at this position counts for in the overall total (an RB/WR letter is about 1).
  weight?: number | null;
}

export interface ChainPositionImpact {
  own: ChainPositionChange[];
  other: ChainPositionChange[];
}

let _gradeIndexMap: Map<string, number> | null = null;
function getGradeIndexMap(): Map<string, number> {
  if (!_gradeIndexMap) {
    _gradeIndexMap = new Map<string, number>(positionGradeScale.map((g, i) => [g, i]));
  }
  return _gradeIndexMap;
}
// Positive = upgrade, negative = downgrade, null = grade unavailable ("n.a.").
export function gradeStepDelta(before: string, after: string): number | null {
  const map = getGradeIndexMap();
  const first = map.get(before) ?? -1;
  const last = map.get(after) ?? -1;
  return first < 0 || last < 0 ? null : last - first;
}

type AssessedRow = Pick<PositionGrade, "position" | "grade" | "median">;
const weightCache = new WeakMap<
  ReadonlyMap<string, AssessedRow[]>,
  Map<string, number>
>();

// What one letter is worth in lineup points: a position's league median times its starting spots, against the RB/WR average.
// Every team shares one median per position, so any team's row gives it. Rounded to one decimal, never below 0.1.
export function gradeStepWeights(
  m: Model,
  before: ReadonlyMap<string, AssessedRow[]> = teamsAssessment(m),
): Map<string, number> {
  const cached = weightCache.get(before);
  if (cached) return cached;
  const context = m.dataset.tables.ModelContext[0];
  const points = new Map<string, number>();
  for (const row of [...before.values()][0] ?? []) {
    const slots = Number(
      context[
        row.position === "FLEX"
          ? "FlexSlots"
          : row.position === "D/ST"
            ? "DSTSlots"
            : `${row.position}Slots`
      ],
    );
    if (row.median !== null && row.median > 0 && slots > 0)
      points.set(row.position, row.median * slots);
  }
  const base = ["RB", "WR"].flatMap((p) => points.get(p) ?? []);
  const weights = new Map<string, number>();
  if (base.length) {
    const reference = base.reduce((a, b) => a + b, 0) / base.length;
    for (const [position, value] of points)
      weights.set(
        position,
        Math.max(1, Math.round((value / reference) * 10)) / 10,
      );
  }
  weightCache.set(before, weights);
  return weights;
}

/**
 * Computes available starter positions with active slots in this league format from ModelContext[0].
 */
export function availableStarterPositions(m: Model): string[] {
  const ctx = m?.dataset?.tables?.ModelContext?.[0];
  if (!ctx) return ["QB", "RB", "WR", "TE", "FLEX", "K", "D/ST"];
  const list: string[] = [];
  if (Number(ctx.QBSlots) > 0) list.push("QB");
  if (Number(ctx.RBSlots) > 0) list.push("RB");
  if (Number(ctx.WRSlots) > 0) list.push("WR");
  if (Number(ctx.TESlots) > 0) list.push("TE");
  if (Number(ctx.FlexSlots) > 0) list.push("FLEX");
  if (Number(ctx.KSlots) > 0) list.push("K");
  if (Number(ctx.DSTSlots) > 0) list.push("D/ST");
  return list.length > 0 ? list : ["QB", "RB", "WR", "TE", "FLEX", "K", "D/ST"];
}

// Reassess both legal rosters at this exact step, including required drops and IR, with the existing league-relative Teams grades.
export function chainPositionImpact(
  m: Model,
  draft: Draft,
  result: MinimalTradeResult | TradeResult,
  targetPositions?: Iterable<string>,
  cachedBefore?: Map<string, AssessedRow[]>,
  teamsCache?: TeamsAssessmentCache,
): ChainPositionImpact {
  if (!result.valid || result.legality === false) return { own: [], other: [] };
  const before = cachedBefore ?? teamsAssessment(m),
    after = teamsAssessmentWith(
      m,
      new Map([
        [draft.teamA, result.legalA],
        [draft.teamB, result.legalB],
      ]),
      teamsCache,
      true,
    );
  const weights = gradeStepWeights(m, before);
  const hasOverall = Array.from(targetPositions ?? []).some(
    isOverallPosition,
  );
  const dropsA = result.dropsA ?? [];
  const dropsB = result.dropsB ?? [];
  const affected = new Set([
    ...[...draft.give, ...draft.get, ...dropsA, ...dropsB].map(
      (id) => m.byId.get(id)!.pos,
    ),
    ...(targetPositions ?? []),
    ...(hasOverall ? [...positions, "FLEX"] : []),
  ]);
  const changes = (team: string) =>
    [...positions, "FLEX"]
      .filter(
        (position) =>
          affected.has(position as (typeof positions)[number]) ||
          (position === "FLEX" &&
            ["RB", "WR", "TE"].some((p) =>
              affected.has(p as (typeof positions)[number]),
            )),
      )
      .filter((position) => {
        // A roster format without this starter position has no applicable grade to protect.
        const field =
          position === "FLEX"
            ? "FlexSlots"
            : position === "D/ST"
              ? "DSTSlots"
              : `${position}Slots`;
        return Number(m.dataset.tables.ModelContext[0][field]) > 0;
      })
      .map((position) => {
        const a =
            before.get(team)?.find((g) => g.position === position)?.grade ??
            "n.a.",
          b =
            after.get(team)?.find((g) => g.position === position)?.grade ??
            "n.a.";
        const map = getGradeIndexMap();
        const first = map.get(a) ?? -1,
          last = map.get(b) ?? -1;
        return {
          position,
          before: a,
          after: b,
          drop: first < 0 || last < 0 ? null : Math.max(0, first - last),
          stepDelta: first < 0 || last < 0 ? null : last - first,
          weight: weights.get(position) ?? null,
        };
      });
  return { own: changes(draft.teamA), other: changes(draft.teamB) };
}

// A total EPPG gain cannot rescue a failed explicit grade limit; unavailable grades do not silently count as unchanged.
export function chainGradeFailures(
  impact: ChainPositionImpact,
  limit?: ChainGradeLimit,
): string[] {
  if (!limit) return [];
  return (["own", "other"] as const).flatMap((side) =>
    limit.side !== "both" && limit.side !== side
      ? []
      : impact[side]
          .filter((row) => row.drop === null || row.drop > limit.maximumDrop)
          .map(
            (row) =>
              `${side === "own" ? "Your" : "Their"} ${row.position}: ${row.before} → ${row.after}; ${row.drop === null ? "grade unavailable" : `drops ${row.drop} grade steps (maximum ${limit.maximumDrop})`}.`,
          ),
  );
}

// Evaluates positional grade impact rules against pre- and post-trade grade changes for own and opponent teams.
export function evaluateGradeImpacts(
  impact: ChainPositionImpact,
  rules?: PositionalGradeImpactRule[],
  otherTeamName?: string,
): { passes: boolean; failures: string[] } {
  // If no rules are specified, all trades pass with zero failures.
  if (!rules || rules.length === 0) {
    return { passes: true, failures: [] };
  }

  const failures: string[] = [];

  for (const rule of rules) {
    const sideLabel = rule.side === "own" ? "Your" : "Their";
    const sideImpacts = impact[rule.side] ?? [];

    // Determine effective type if not explicitly set (preserves backward compatibility)
    const effectiveType: GradeImpactType =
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

    // Migrated legacy drop limits apply to each affected position, matching the former per-position rule.
    if (rule.position.toUpperCase() === "AFFECTED" && effectiveType === "drop_limit") {
      for (const row of sideImpacts) {
        if (row.stepDelta === null || row.stepDelta < -Math.abs(rule.steps))
          failures.push(`${sideLabel} ${row.position}: ${row.before} → ${row.after}; grade drop exceeds the saved limit or is unavailable.`);
      }
      continue;
    }

    // Overall goals use the weighted total; without weights they cannot be met.
    if (isOverallPosition(rule.position)) {
      const netDelta = overallGradeSteps(sideImpacts);
      const matchDelta =
        effectiveType === "match_net" ? overallGradeSteps(impact.own ?? []) : 0;
      if (netDelta === null || matchDelta === null) {
        failures.push(`${sideLabel} overall grade steps are unavailable.`);
        continue;
      }
      const sign = overallStepsText(netDelta);

      if (effectiveType === "match_net") {
        // Totals carry one decimal, so compare in tenths.
        if (Math.abs(Math.round((netDelta - matchDelta) * 10)) > 5) {
          const teamLabel = otherTeamName ?? "Their team";
          failures.push(
            `${teamLabel} overall step delta (${sign}) is not within 0.5 of your overall step delta (${overallStepsText(matchDelta)}).`,
          );
        }
      } else if (effectiveType === "upgrade") {
        const requiredSteps = Math.abs(rule.steps);
        if (netDelta < requiredSteps) {
          failures.push(
            `${sideLabel} overall grade change of ${sign} steps does not meet requirement of +${requiredSteps} steps.`,
          );
        }
      } else if (effectiveType === "drop_limit") {
        const maxDrop = Math.abs(rule.steps);
        if (netDelta < -maxDrop) {
          failures.push(
            `${sideLabel} overall grade change of ${sign} steps exceeds loss limit of ${maxDrop} step${maxDrop === 1 ? "" : "s"}.`,
          );
        }
      } else if (effectiveType === "deplete") {
        const requiredDepletion = -Math.abs(rule.steps);
        if (netDelta > requiredDepletion) {
          failures.push(
            `${sideLabel} overall grade change of ${sign} steps does not meet depletion requirement of ${requiredDepletion} steps.`,
          );
        }
      }
      continue;
    }

    const row = sideImpacts.find((r) => r.position === rule.position);

    // If position is not tracked or grade cannot be computed (e.g. 'n.a.'), rule cannot be satisfied.
    if (!row || row.stepDelta === null || row.stepDelta === undefined) {
      failures.push(
        `${sideLabel} ${rule.position}: ${row ? `${row.before} → ${row.after}; ` : ""}grade unavailable`,
      );
      continue;
    }

    const delta = row.stepDelta;
    const sign = delta > 0 ? `+${delta}` : `${delta}`;

    if (effectiveType === "upgrade") {
      const requiredSteps = Math.abs(rule.steps);
      if (delta < requiredSteps) {
        failures.push(
          `${sideLabel} ${rule.position}: ${row.before} → ${row.after}; change of ${sign} steps does not meet requirement of +${requiredSteps} steps.`,
        );
      }
    } else if (effectiveType === "drop_limit") {
      const maxDrop = Math.abs(rule.steps);
      if (delta < -maxDrop) {
        failures.push(
          `${sideLabel} ${rule.position}: ${row.before} → ${row.after}; change of ${sign} steps exceeds loss limit of ${maxDrop} step${maxDrop === 1 ? "" : "s"}.`,
        );
      }
    } else if (effectiveType === "deplete") {
      const requiredDepletion = -Math.abs(rule.steps);
      if (delta > requiredDepletion) {
        failures.push(
          `${sideLabel} ${rule.position}: ${row.before} → ${row.after}; change of ${sign} steps does not meet depletion requirement of ${requiredDepletion} steps.`,
        );
      }
    }
  }

  return {
    passes: failures.length === 0,
    failures,
  };
}

// Convert grade impact evaluation results into formatted failure strings for diagnostic reporting.
export function gradeImpactFailures(
  impact?: ChainPositionImpact,
  rules?: PositionalGradeImpactRule[],
  otherTeamName?: string,
): string[] {
  if (!rules || rules.length === 0 || !impact) return [];
  return evaluateGradeImpacts(impact, rules, otherTeamName).failures;
}

/**
 * The overall total: each position's letters times its weight, to one decimal.
 * A position without a grade is left out; a change without a weight makes the total unavailable.
 */
export function overallGradeSteps(
  changes: ChainPositionChange[] | null | undefined,
): number | null {
  let tenths = 0;
  for (const c of changes ?? []) {
    if (!c.stepDelta) continue;
    if (c.weight === null || c.weight === undefined) return null;
    tenths += c.stepDelta * Math.round(c.weight * 10);
  }
  return tenths / 10;
}

// The total as every screen writes it: "+0.4", "−2.5", "0", or a dash when unavailable.
export function overallStepsText(total: number | null): string {
  if (total === null) return "—";
  if (total === 0) return "0";
  return `${total > 0 ? "+" : "−"}${Math.abs(total).toFixed(1)}`;
}
