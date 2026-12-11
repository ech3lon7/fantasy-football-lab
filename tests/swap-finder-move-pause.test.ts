import { expect, it, vi } from "vitest";
import * as scenarios from "../src/domain/roster-scenarios";
import { appendScenarioMove, applyRosterScenario, type ScenarioMove } from "../src/domain/roster-scenarios";
import { cmpId, str } from "../src/domain/contracts";
import type { Model } from "../src/domain/valuation";
import { optimizeLineup, slotLabels } from "../src/domain/lineup-optimizer";
import { formationLineup } from "../src/domain/view/formation";
import { capacity, irAssignments, roster } from "../src/domain/lineups";
import { benchMove, bestLineupTotal, historyRows, liveTotal, rowAction, scenarioTotal, slotForStart, swapFinderView, swapPlayerView, type HistoryRow, type SwapContext } from "../src/domain/swap-finder";
import { movePauseFixture } from "./swap-finder-move-fixture";

const round1 = (x: number) => Math.round(x * 10) / 10 || 0;
const descending = (a: number | null, b: number | null) => a === null ? b === null ? 0 : 1 : b === null ? -1 : b - a;
const current = (m: SwapContext["projected"], team: string, raw?: string) => optimizeLineup(m, team, { current: formationLineup(m, team, m.simulation?.lineupsRaw ?? raw).lineup, pins: [] });

it.each([0, 6])("keeps every v1.19.1 row action and displayed value identical at %s moves", async (n) => {
  const fixture = await movePauseFixture();
  const ctx = fixture.at(n);
  const reference = v1191SwapFinderView(ctx);
  const actual = swapFinderView(ctx);
  for (const row of reference.rows) {
    const action = rowAction(ctx, row.player.id);
    expect(action).toEqual(row.action);
    expect(rowAction(ctx, row.player.id)).toBe(action);
    expect(actual.rows.find((value) => value.player.id === row.player.id)?.canAct).toBe(row.action !== null);
  }
  expect({ ...actual, rows: actual.rows.map(({ canAct: _canAct, ...row }) => row) })
    .toEqual({ ...reference, rows: reference.rows.map(({ action: _action, ...row }) => row) });
});

it("keeps six-move history identical and evaluates only the appended prefix, with cached Undo and Redo", async () => {
  const fixture = await movePauseFixture();
  for (let n = 0; n <= 6; n++) swapFinderView(fixture.at(n));
  const six = fixture.at(6);
  const referenceSix = v1191HistoryRows(six);
  expect(historyRows(six)).toEqual(referenceSix);
  const seven = fixture.at(7);
  const reference = v1191HistoryRows(seven);
  const replay = vi.spyOn(scenarios, "applyRosterScenario");
  try {
    expect(historyRows(seven)).toEqual(reference);
    expect(replay).toHaveBeenCalledTimes(1);
    replay.mockClear();
    expect(historyRows(six)).toEqual(referenceSix);
    expect(replay).not.toHaveBeenCalled();
    expect(historyRows(seven)).toEqual(reference);
    expect(replay).not.toHaveBeenCalled();
  } finally {
    replay.mockRestore();
  }
});

// Frozen v1.19.1 implementations follow: labels, displayed values and action math are the reference.

let v1191HistoryCache: { real: Model; projected: Model; team: string; signature: string; lineupsRaw?: string; rows: HistoryRow[] } | undefined;
export function v1191HistoryRows(ctx: SwapContext): HistoryRow[] {
  const signature = JSON.stringify(ctx.scenario);
  if (v1191HistoryCache && v1191HistoryCache.real === ctx.real && v1191HistoryCache.projected === ctx.projected && v1191HistoryCache.team === ctx.team && v1191HistoryCache.signature === signature && v1191HistoryCache.lineupsRaw === ctx.lineupsRaw) return v1191HistoryCache.rows;
  const teamName = (id: string) => id === "0" ? "free agents" : str(ctx.real.dataset.tables.ModelTeams.find((t) => str(t.TeamID) === id)?.TeamName);
  const name = (id: string) => ctx.real.byId.get(id)?.name ?? id;
  const rows: HistoryRow[] = [];
  for (let start = 0; start < ctx.scenario.cursor;) {
    let end = start + 1;
    const group = ctx.scenario.moves[start].group;
    while (group && end < ctx.scenario.cursor && ctx.scenario.moves[end].group === group) end++;
    const steps = ctx.scenario.moves.slice(start, end);
    const replay = (cursor: number) => applyRosterScenario(ctx.real, { ...ctx.scenario, moves: ctx.scenario.moves.slice(0, cursor), cursor }, ctx.lineupsRaw);
    const before = replay(start), after = replay(end);
    const beforeIds = formationLineup(before, ctx.team, before.simulation?.lineupsRaw).lineup.map((s) => s.playerId).filter((id): id is string => id !== null);
    const afterIds = formationLineup(after, ctx.team, after.simulation?.lineupsRaw).lineup.map((s) => s.playerId).filter((id): id is string => id !== null);
    const label = (moves: ScenarioMove[]): string => {
      const trade = moves.find((move) => move.kind === "trade");
      if (trade?.kind === "trade") return trade.teamA === ctx.team || trade.teamB === ctx.team ? `Trade with ${teamName(trade.teamA === ctx.team ? trade.teamB : trade.teamA)}` : `Trade: ${teamName(trade.teamA)} â†” ${teamName(trade.teamB)}`;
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
        return `Move ${name(move.player)}: ${teamName(move.from)} â†’ ${teamName(move.to)}`;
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
    const touches = steps.some((move) => move.kind === "move" ? move.from === ctx.team || move.to === ctx.team : move.kind === "trade" ? move.teamA === ctx.team || move.teamB === ctx.team : move.team === ctx.team);
    const lineupOnly = steps.every((move) => move.kind === "lineup");
    const delta = !touches ? null : round1(lineupOnly
      ? current(after, ctx.team, after.simulation?.lineupsRaw).currentTotal - current(before, ctx.team, before.simulation?.lineupsRaw).currentTotal
      : bestLineupTotal(after, ctx.team, after.simulation?.lineupsRaw) - bestLineupTotal(before, ctx.team, before.simulation?.lineupsRaw));
    rows.push({ label: label(steps), delta });
    start = end;
  }
  v1191HistoryCache = { real: ctx.real, projected: ctx.projected, team: ctx.team, signature, lineupsRaw: ctx.lineupsRaw, rows };
  return rows;
}

export function v1191SwapFinderView(ctx: SwapContext) {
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
    const move = benchMove(ctx, slot.playerId);
    const after = applyRosterScenario(ctx.real, appendScenarioMove(ctx.scenario, move), ctx.lineupsRaw);
    const week = round1(current(after, ctx.team, after.simulation?.lineupsRaw).currentTotal - total);
    return [{ ...playerView(slot.playerId), label: labels[index], action: { move, week, slot: labels[index] }, starter: true }];
  });
  const backups = bench.map((view) => {
    const start = slotForStart(ctx, view.player.id);
    const target = start?.assignments.indexOf(view.player.id) ?? -1;
    const move: ScenarioMove | null = start ? { kind: "lineup", team: ctx.team, ids: start.assignments.filter((id): id is string => id !== null), assignments: start.assignments } : null;
    return { ...view, label: "BN", starter: false, action: start && move ? { move, week: start.week, slot: labels[target] } : null };
  });
  const reserves = ids.filter((id) => ctx.projected.byId.get(id)!.slot === 21).map((id) => ({ ...playerView(id), label: "IR", starter: false, action: null }));
  const active = ids.filter((id) => !ir.has(id)).length;
  const cap = capacity(ctx.projected);
  return {
    rows: [...starters, ...backups, ...reserves], active, capacity: cap, excess: Math.max(0, active - cap),
    total, liveTotal: livePoints, diff: round1(total - livePoints), bestGain: round1(bestLineupTotal(ctx.projected, ctx.team, ctx.lineupsRaw) - total),
    slots: lineup.map((slot, index) => ({ ...slot, label: labels[index], changed: slot.playerId !== live[index]?.playerId, view: slot.playerId ? playerView(slot.playerId) : null })),
    history: v1191HistoryRows(ctx),
  };
}

