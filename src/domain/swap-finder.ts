import { cmpId, str } from "./contracts";
import type { Model } from "./valuation";
import { calculateMppg } from "./mppg";
import { optimizeLineup, slotLabels } from "./lineup-optimizer";
import { formationLineup, formationTone } from "./view/formation";
import { capacity, irAssignments, roster } from "./lineups";
import { playerMatchups } from "./matchups";
import type { MppgRange } from "./mppg-range";
import { appendScenarioMove, applyRosterScenario, scenarioMoveBlocker, scenarioTeamImpact, type RosterScenario, type ScenarioMove } from "./roster-scenarios";

export interface SwapRow {
  addId: string | null;
  cutId: string;
  mppg: number | null;
  eppg: number | null;
  eppgDiff: number | null;
  week: number | null;
  rest: number | null;
}
export interface SwapContext { real: Model; projected: Model; scenario: RosterScenario; team: string; lineupsRaw?: string }

const round1 = (x: number) => Math.round(x * 10) / 10 || 0;
export function fmt(x: number | null): string {
  if (x === null) return "—";
  const value = round1(x);
  return value === 0 ? "±0.0" : `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(1)}`;
}
export function bestLineupTotal(m: Model, team: string, lineupsRaw?: string): number {
  return optimizeLineup(m, team, { current: formationLineup(m, team, lineupsRaw).lineup, pins: [] }).optimizedTotal;
}
const current = (m: Model, team: string, raw?: string) => optimizeLineup(m, team, {
  current: formationLineup(m, team, m.simulation?.lineupsRaw ?? raw).lineup, pins: [],
});
const descending = (a: number | null, b: number | null) => a === null ? b === null ? 0 : 1 : b === null ? -1 : b - a;

export type CandidateResult = { blocked: string | null; rows: SwapRow[] };
type RowAction = { move: ScenarioMove; week: number; slot: string };
let candidateCache: { real: Model; projected: Model; team: string; signature: string; lineupsRaw?: string; results: Map<string, CandidateResult>; actions: Map<string, RowAction | null>; baseline?: { week: number; rest: number | null } } | undefined;
function candidatesForContext(ctx: SwapContext) {
  const signature = JSON.stringify(ctx.scenario);
  if (!candidateCache || candidateCache.real !== ctx.real || candidateCache.projected !== ctx.projected || candidateCache.team !== ctx.team || candidateCache.signature !== signature || candidateCache.lineupsRaw !== ctx.lineupsRaw) {
    candidateCache = { real: ctx.real, projected: ctx.projected, team: ctx.team, signature, lineupsRaw: ctx.lineupsRaw, results: new Map(), actions: new Map() };
  }
  return candidateCache;
}
export function cachedCandidates(ctx: SwapContext, cutId: string): CandidateResult | undefined {
  return candidatesForContext(ctx).results.get(cutId);
}

export function candidatePlan(ctx: SwapContext, cutId: string): { blocked: string | null; starter: boolean; toScore: (string | null)[] } {
  const { projected, team, lineupsRaw } = ctx;
  const cut: ScenarioMove = { kind: "move", player: cutId, from: team, to: "0" };
  const starter = formationLineup(projected, team, lineupsRaw).lineup.some((slot) => slot.playerId === cutId);
  const blocked = scenarioMoveBlocker(projected, cut);
  if (blocked) {
    candidatesForContext(ctx).results.set(cutId, { blocked, rows: [] });
    return { blocked, starter, toScore: [] };
  }
  const player = projected.byId.get(cutId)!;
  const pool = projected.players.filter((p) => p.owner === "0" && p.expected !== null && (!starter || p.pos === player.pos))
    .sort((a, b) => b.expected! - a.expected! || cmpId(a.id, b.id)).slice(0, 40);
  const shown = starter ? pool.map((p) => ({ p, mppg: calculateMppg(projected, p).value }))
    .sort((a, b) => descending(a.mppg, b.mppg) || cmpId(a.p.id, b.p.id)).slice(0, 7).map(({ p }) => p) : pool;
  return { blocked: null, starter, toScore: [...shown.map((p) => p.id), null] };
}

export function scoreSwap(ctx: SwapContext, cutId: string, addId: string | null): SwapRow {
  const { real, projected, scenario, team, lineupsRaw } = ctx;
  const cache = candidatesForContext(ctx);
  const before = cache.baseline ??= { week: bestLineupTotal(projected, team, lineupsRaw), rest: scenarioTeamImpact(real, projected, team).gain };
  const player = projected.byId.get(cutId)!;
  let next = appendScenarioMove(scenario, { kind: "move", player: cutId, from: team, to: "0" });
  if (addId !== null) next = appendScenarioMove(next, { kind: "move", player: addId, from: "0", to: team });
  const after = applyRosterScenario(real, next, lineupsRaw);
  const add = addId === null ? null : projected.byId.get(addId)!;
  const rest = scenarioTeamImpact(real, after, team).gain;
  return {
    addId, cutId, mppg: add ? calculateMppg(projected, add).value : null,
    eppg: add?.expected ?? null,
    eppgDiff: add?.expected != null && player.expected !== null ? add.expected - player.expected : null,
    week: round1(bestLineupTotal(after, team, after.simulation?.lineupsRaw) - before.week),
    rest: rest === null || before.rest === null ? null : round1(rest - before.rest),
  };
}

export function finishCandidates(ctx: SwapContext, cutId: string, scored: SwapRow[]): { blocked: null; rows: SwapRow[] } {
  const starter = formationLineup(ctx.projected, ctx.team, ctx.lineupsRaw).lineup.some((slot) => slot.playerId === cutId);
  const rows = scored.filter((row) => row.addId !== null).sort((a, b) =>
    (!starter ? descending(a.rest, b.rest) : 0) || descending(a.mppg, b.mppg) || cmpId(a.addId!, b.addId!),
  ).slice(0, 7);
  rows.push(scored.find((row) => row.addId === null)!);
  const result = { blocked: null, rows };
  candidatesForContext(ctx).results.set(cutId, result);
  return result;
}

export function swapCandidates(ctx: SwapContext, cutId: string): CandidateResult {
  const saved = cachedCandidates(ctx, cutId);
  if (saved !== undefined) return saved;
  const plan = candidatePlan(ctx, cutId);
  if (plan.blocked) return cachedCandidates(ctx, cutId)!;
  return finishCandidates(ctx, cutId, plan.toScore.map((id) => scoreSwap(ctx, cutId, id)));
}

let cached: { real: Model; projected: Model; team: string; signature: string; lineupsRaw?: string; rows: SwapRow[] } | undefined;
export function bestSwapCutIds(ctx: SwapContext): string[] {
  return ctx.projected.players.filter((p) => p.owner === ctx.team && scenarioMoveBlocker(ctx.projected, { kind: "move", player: p.id, from: ctx.team, to: "0" }) === null)
    .map((p) => p.id).sort(cmpId);
}

export function rankBestSwaps(input: SwapRow[]): SwapRow[] {
  const rows = input.filter((row) => row.addId !== null && ((row.week ?? 0) > 0 || (row.rest ?? 0) > 0))
    .sort((a, b) => descending(a.week, b.week) || descending(a.rest, b.rest) || cmpId(a.addId!, b.addId!));
  const seen = new Set<string>();
  const unique = rows.filter((row) => {
    if (seen.has(row.addId!)) return false;
    seen.add(row.addId!);
    return true;
  }).slice(0, 6);
  return unique;
}

export function storeBestSwaps(ctx: SwapContext, rows: SwapRow[]): void {
  cached = { real: ctx.real, projected: ctx.projected, team: ctx.team, signature: JSON.stringify(ctx.scenario), lineupsRaw: ctx.lineupsRaw, rows };
}

export function cachedBestSwaps(ctx: SwapContext): SwapRow[] | undefined {
  return cached && cached.real === ctx.real && cached.projected === ctx.projected && cached.team === ctx.team && cached.signature === JSON.stringify(ctx.scenario) && cached.lineupsRaw === ctx.lineupsRaw ? cached.rows : undefined;
}

export function bestSwaps(ctx: SwapContext): SwapRow[] {
  const saved = cachedBestSwaps(ctx);
  if (saved !== undefined) return saved;
  const rows = rankBestSwaps(bestSwapCutIds(ctx).flatMap((id) => swapCandidates(ctx, id).rows.filter((row) => row.addId !== null)));
  storeBestSwaps(ctx, rows);
  return rows;
}

export function slotForStart(ctx: SwapContext, id: string): { assignments: (string | null)[]; week: number } | null {
  const player = ctx.projected.byId.get(id);
  if (!player) return null;
  const slots = formationLineup(ctx.projected, ctx.team, ctx.lineupsRaw).lineup;
  const before = current(ctx.projected, ctx.team, ctx.lineupsRaw).currentTotal;
  let best: { assignments: (string | null)[]; week: number } | null = null;
  for (const slot of slots) {
    if (!(slot.slot === "FLEX" ? ["RB", "WR", "TE"].includes(player.pos) : slot.slot === player.pos)) continue;
    const assignments = slots.map((s) => s.index === slot.index ? id : s.playerId === id ? null : s.playerId);
    const after = applyRosterScenario(ctx.real, appendScenarioMove(ctx.scenario, { kind: "lineup", team: ctx.team, ids: assignments.filter((x): x is string => x !== null), assignments }), ctx.lineupsRaw);
    const week = round1(current(after, ctx.team, ctx.lineupsRaw).currentTotal - before);
    if (!best || week > best.week) best = { assignments, week };
  }
  return best;
}
export function benchMove(ctx: SwapContext, id: string): ScenarioMove {
  const assignments = formationLineup(ctx.projected, ctx.team, ctx.lineupsRaw).lineup.map((slot) => slot.playerId === id ? null : slot.playerId);
  return { kind: "lineup", team: ctx.team, ids: assignments.filter((x): x is string => x !== null), assignments };
}
export function rowAction(ctx: SwapContext, id: string): { move: ScenarioMove; week: number; slot: string } | null {
  const cache = candidatesForContext(ctx).actions;
  if (cache.has(id)) return cache.get(id)!;
  const player = ctx.projected.byId.get(id);
  let action: RowAction | null = null;
  if (player?.owner === ctx.team) {
    const lineup = formationLineup(ctx.projected, ctx.team, ctx.lineupsRaw).lineup;
    const labels = slotLabels(lineup.map((slot) => slot.slot));
    const index = lineup.findIndex((slot) => slot.playerId === id);
    if (index !== -1) {
      const move = benchMove(ctx, id);
      const after = applyRosterScenario(ctx.real, appendScenarioMove(ctx.scenario, move), ctx.lineupsRaw);
      const week = round1(current(after, ctx.team, after.simulation?.lineupsRaw).currentTotal - scenarioTotal(ctx));
      action = { move, week, slot: labels[index] };
    } else if (player.slot !== 21) {
      const start = slotForStart(ctx, id);
      const target = start?.assignments.indexOf(id) ?? -1;
      if (start) action = { move: { kind: "lineup", team: ctx.team, ids: start.assignments.filter((value): value is string => value !== null), assignments: start.assignments }, week: start.week, slot: labels[target] };
    }
  }
  cache.set(id, action);
  return action;
}
export function bestLineupMove(ctx: SwapContext): ScenarioMove {
  const assignments = current(ctx.projected, ctx.team, ctx.lineupsRaw).slots.map((slot) => slot.playerId);
  return { kind: "lineup", team: ctx.team, ids: assignments.filter((x): x is string => x !== null), assignments };
}
export function liveTotal(ctx: SwapContext): number { return current(ctx.real, ctx.team, ctx.lineupsRaw).currentTotal; }
export function scenarioTotal(ctx: SwapContext): number { return current(ctx.projected, ctx.team, ctx.lineupsRaw).currentTotal; }

export interface HistoryRow { label: string; delta: number | null }
let historyCache: { real: Model; projected: Model; team: string; signature: string; lineupsRaw?: string; rows: HistoryRow[] } | undefined;
type PrefixTotals = { best: number; current: number; touches: boolean; ids: string[] };
let prefixCache: { real: Model; team: string; lineupsRaw?: string; totals: Map<string, PrefixTotals> } | undefined;
function historyPrefix(ctx: SwapContext, end: number): PrefixTotals {
  if (!prefixCache || prefixCache.real !== ctx.real || prefixCache.team !== ctx.team || prefixCache.lineupsRaw !== ctx.lineupsRaw) {
    prefixCache = { real: ctx.real, team: ctx.team, lineupsRaw: ctx.lineupsRaw, totals: new Map() };
  }
  const moves = ctx.scenario.moves.slice(0, end);
  const signature = JSON.stringify(moves);
  const cached = prefixCache.totals.get(signature);
  if (cached) return cached;
  const model = applyRosterScenario(ctx.real, { ...ctx.scenario, moves, cursor: end }, ctx.lineupsRaw);
  let start = Math.max(0, end - 1);
  const group = moves[start]?.group;
  while (group && start > 0 && moves[start - 1].group === group) start--;
  const totals: PrefixTotals = {
    best: bestLineupTotal(model, ctx.team, model.simulation?.lineupsRaw),
    current: current(model, ctx.team, model.simulation?.lineupsRaw).currentTotal,
    touches: moves.slice(start).some((move) => move.kind === "move" ? move.from === ctx.team || move.to === ctx.team : move.kind === "trade" ? move.teamA === ctx.team || move.teamB === ctx.team : move.team === ctx.team),
    ids: formationLineup(model, ctx.team, model.simulation?.lineupsRaw).lineup.map((slot) => slot.playerId).filter((id): id is string => id !== null),
  };
  prefixCache.totals.set(signature, totals);
  return totals;
}
export function historyRows(ctx: SwapContext): HistoryRow[] {
  const signature = JSON.stringify(ctx.scenario);
  if (historyCache && historyCache.real === ctx.real && historyCache.projected === ctx.projected && historyCache.team === ctx.team && historyCache.signature === signature && historyCache.lineupsRaw === ctx.lineupsRaw) return historyCache.rows;
  const teamName = (id: string) => id === "0" ? "free agents" : str(ctx.real.dataset.tables.ModelTeams.find((t) => str(t.TeamID) === id)?.TeamName);
  const name = (id: string) => ctx.real.byId.get(id)?.name ?? id;
  const rows: HistoryRow[] = [];
  for (let start = 0; start < ctx.scenario.cursor;) {
    let end = start + 1;
    const group = ctx.scenario.moves[start].group;
    while (group && end < ctx.scenario.cursor && ctx.scenario.moves[end].group === group) end++;
    const steps = ctx.scenario.moves.slice(start, end);
    const before = historyPrefix(ctx, start), after = historyPrefix(ctx, end);
    const beforeIds = before.ids, afterIds = after.ids;
    const label = (moves: ScenarioMove[]): string => {
      const trade = moves.find((move) => move.kind === "trade");
      if (trade?.kind === "trade") return trade.teamA === ctx.team || trade.teamB === ctx.team ? `Trade with ${teamName(trade.teamA === ctx.team ? trade.teamB : trade.teamA)}` : `Trade: ${teamName(trade.teamA)} ↔ ${teamName(trade.teamB)}`;
      const ownership = moves.filter((move) => move.kind === "move");
      const cut = ownership.find((move) => move.to === "0");
      const add = ownership.find((move) => move.from === "0");
      if (group && cut && add) return `Swap: add ${name(add.player)}, cut ${name(cut.player)}`;
      if (ownership.length === 1) {
        const move = ownership[0];
        if (move.from === ctx.team && move.to === "0") return `Cut ${name(move.player)}`;
        if (move.from === "0" && move.to === ctx.team) return `Add ${name(move.player)}`;
        if (move.from === ctx.team) return `Send ${name(move.player)} to ${teamName(move.to)}`;
        if (move.to === ctx.team) return `Get ${name(move.player)} from ${teamName(move.from)}`;
        return `Move ${name(move.player)}: ${teamName(move.from)} → ${teamName(move.to)}`;
      }
      if (moves.every((move) => move.kind === "lineup")) {
        if (moves.some((move) => move.kind === "lineup" && move.team === ctx.team)) {
          const left = beforeIds.filter((id) => !afterIds.includes(id));
          const joined = afterIds.filter((id) => !beforeIds.includes(id));
          if (left.length === 1 && joined.length === 0) return `Bench ${name(left[0])}`;
          if (joined.length === 1) return `Start ${name(joined[0])}`;
          return "Lineup change";
        }
        const move = moves[0];
        return `Lineup change (${teamName(move.kind === "lineup" ? move.team : "")})`;
      }
      return moves.map((move) => label([move])).join(" + ");
    };
    const lineupOnly = steps.every((move) => move.kind === "lineup");
    const delta = !after.touches ? null : round1(lineupOnly
      ? after.current - before.current
      : after.best - before.best);
    rows.push({ label: label(steps), delta });
    start = end;
  }
  historyCache = { real: ctx.real, projected: ctx.projected, team: ctx.team, signature, lineupsRaw: ctx.lineupsRaw, rows };
  return rows;
}

export function swapPlayerView(ctx: SwapContext, id: string) {
  const player = ctx.projected.byId.get(id)!;
  const mppg = calculateMppg(ctx.projected, player);
  const matchup = playerMatchups(ctx.projected, player)[0] ?? null;
  return { player, mppg, matchup, tone: formationTone(matchup, mppg), added: ctx.real.byId.get(id)?.owner === "0" };
}

// Screen values and action previews use the existing scorers; components only render them.
export function swapFinderView(ctx: SwapContext) {
  const lineup = formationLineup(ctx.projected, ctx.team, ctx.lineupsRaw).lineup;
  const live = formationLineup(ctx.real, ctx.team, ctx.scenario.baseLineups ?? ctx.lineupsRaw).lineup;
  const labels = slotLabels(lineup.map((slot) => slot.slot));
  const starterIds = new Set(lineup.map((slot) => slot.playerId));
  const ids = roster(ctx.projected, ctx.team);
  const ir = new Set(irAssignments(ctx.projected, ids));
  const playerView = (id: string) => swapPlayerView(ctx, id);
  const bench = ids.filter((id) => !starterIds.has(id) && ctx.projected.byId.get(id)!.slot !== 21).map(playerView)
    .sort((a, b) => descending(a.mppg.value, b.mppg.value) || cmpId(a.player.id, b.player.id));
  const total = scenarioTotal(ctx);
  const livePoints = liveTotal({ ...ctx, lineupsRaw: ctx.scenario.baseLineups ?? ctx.lineupsRaw });
  const starters = lineup.flatMap((slot, index) => {
    if (!slot.playerId) return [];
    return [{ ...playerView(slot.playerId), label: labels[index], canAct: true, starter: true }];
  });
  const backups = bench.map((view) => {
    const canAct = lineup.some((slot) => slot.slot === "FLEX" ? ["RB", "WR", "TE"].includes(view.player.pos) : slot.slot === view.player.pos);
    return { ...view, label: "BN", starter: false, canAct };
  });
  const reserves = ids.filter((id) => ctx.projected.byId.get(id)!.slot === 21).map((id) => ({ ...playerView(id), label: "IR", starter: false, canAct: false }));
  const active = ids.filter((id) => !ir.has(id)).length;
  const cap = capacity(ctx.projected);
  return {
    rows: [...starters, ...backups, ...reserves], active, capacity: cap, excess: Math.max(0, active - cap),
    total, liveTotal: livePoints, diff: round1(total - livePoints), bestGain: round1(bestLineupTotal(ctx.projected, ctx.team, ctx.lineupsRaw) - total),
    slots: lineup.map((slot, index) => ({ ...slot, label: labels[index], changed: slot.playerId !== live[index]?.playerId, view: slot.playerId ? playerView(slot.playerId) : null })),
    history: historyRows(ctx),
  };
}

export function swapClickMoves(ctx: SwapContext, row: SwapRow): ScenarioMove[] {
  const slots = formationLineup(ctx.projected, ctx.team, ctx.lineupsRaw).lineup;
  const freed = slots.find((slot) => slot.playerId === row.cutId);
  const moves: ScenarioMove[] = [{ kind: "move", player: row.cutId, from: ctx.team, to: "0" }];
  if (row.addId !== null) moves.push({ kind: "move", player: row.addId, from: "0", to: ctx.team });
  if (!freed) return moves;
  let scenario = ctx.scenario;
  for (const move of moves) scenario = appendScenarioMove(scenario, move);
  const after = applyRosterScenario(ctx.real, scenario, ctx.lineupsRaw);
  const accepts = (pos: string) => freed.slot === "FLEX" ? ["RB", "WR", "TE"].includes(pos) : freed.slot === pos;
  const added = row.addId === null ? null : after.byId.get(row.addId)!;
  const assignments = formationLineup(after, ctx.team, after.simulation?.lineupsRaw).lineup.map((slot) => slot.playerId);
  if (added && accepts(added.pos)) {
    assignments[freed.index] = added.id;
    moves.push({ kind: "lineup", team: ctx.team, ids: assignments.filter((id): id is string => id !== null), assignments });
  } else {
    const occupied = new Set(assignments);
    const ir = new Set(irAssignments(after, roster(after, ctx.team)));
    const backup = after.players.filter((p) => p.owner === ctx.team && !occupied.has(p.id) && p.slot !== 21 && !ir.has(p.id) && accepts(p.pos))
      .map((p) => ({ p, value: calculateMppg(after, p).value })).filter((entry) => entry.value !== null)
      .sort((a, b) => b.value! - a.value! || cmpId(a.p.id, b.p.id))[0];
    if (backup) {
      const start = slotForStart({ ...ctx, projected: after, scenario, lineupsRaw: after.simulation?.lineupsRaw }, backup.p.id);
      if (start) moves.push({ kind: "lineup", team: ctx.team, ids: start.assignments.filter((id): id is string => id !== null), assignments: start.assignments });
    }
  }
  return moves;
}

export function swapRangeScale(ranges: (MppgRange | null)[]): { low: number; high: number } {
  const usable = ranges.filter((range): range is MppgRange => range !== null);
  return { low: Math.min(0, ...usable.map((range) => range.low)), high: usable.length ? Math.max(...usable.map((range) => range.high)) : 0 };
}
export function swapRangeGeometry(range: MppgRange, value: number | null, scale: { low: number; high: number }) {
  const at = (x: number) => scale.high === scale.low ? 0 : (x - scale.low) / (scale.high - scale.low) * 100;
  return { outerLeft: at(range.low), outerWidth: at(range.high) - at(range.low), innerLeft: at(range.lowerMiddle), innerWidth: at(range.upperMiddle) - at(range.lowerMiddle), tick: at(value ?? 0) };
}
