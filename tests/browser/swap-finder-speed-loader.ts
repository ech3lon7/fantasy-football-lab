import { performance } from "node:perf_hooks";
import { swapFinderFixture } from "../fixtures";
import { evaluate } from "../../src/domain/valuation";
import { cmpId } from "../../src/domain/contracts";
import { appendScenarioMove, applyRosterScenario, scenarioMoveBlocker, scenarioTeamImpact, type RosterScenario } from "../../src/domain/roster-scenarios";
import { swapCandidates, bestSwaps, bestSwapCutIds, bestLineupTotal, type SwapContext } from "../../src/domain/swap-finder";
import { formationLineup } from "../../src/domain/view/formation";

export interface SwapSpeedReport {
  roster: number;
  freeAgents: number;
  candidateLimit: number;
  swapCandidatesMs: number;
  bestSwapsMs: number;
  longestStepMs: number;
  stepTimesMs: number[];
  score: { cutId: string; addId: string; applyRosterScenarioMs: number; bestLineupTotalMs: number; scenarioTeamImpactMs: number };
  calls: { swapCandidates: number; scoredRowsPerCut: number[]; applyRosterScenarioScoring: number; applyRosterScenarioIncludingSetup: number };
}

// Loaded through node --import tsx, like the existing browser synthetic-fixture loaders.
export async function measureSwapFinder(): Promise<SwapSpeedReport> {
  const d = await swapFinderFixture();
  const real = evaluate(d, d.settings);
  const scenario: RosterScenario = { id: "speed", name: "Synthetic speed", team: "1", season: 2026, sourceHash: d.hash, moves: [], cursor: 0 };
  const projected = applyRosterScenario(real, scenario);
  const ctx: SwapContext = { real, projected, scenario, team: "1", lineupsRaw: projected.simulation?.lineupsRaw };
  let start = performance.now();
  swapCandidates(ctx, "1");
  const swapCandidatesMs = performance.now() - start;
  start = performance.now();
  bestSwaps(ctx);
  const bestSwapsMs = performance.now() - start;
  const stepTimesMs = bestSwapCutIds(ctx).map((id) => {
    const stepStart = performance.now();
    swapCandidates(ctx, id);
    return performance.now() - stepStart;
  });
  const longestStepMs = Math.max(...stepTimesMs);

  // One actual first-pool swap, measured in the same operation order as score().
  const cutId = "1";
  const add = projected.players.filter((p) => p.owner === "0" && p.expected !== null && p.pos === projected.byId.get(cutId)!.pos)
    .sort((a, b) => b.expected! - a.expected! || cmpId(a.id, b.id))[0];
  const next = appendScenarioMove(appendScenarioMove(scenario, { kind: "move", player: cutId, from: "1", to: "0" }), { kind: "move", player: add.id, from: "0", to: "1" });
  start = performance.now();
  const after = applyRosterScenario(real, next, ctx.lineupsRaw);
  const applyRosterScenarioMs = performance.now() - start;
  start = performance.now();
  scenarioTeamImpact(real, after, "1");
  const scenarioTeamImpactMs = performance.now() - start;
  start = performance.now();
  bestLineupTotal(after, "1", after.simulation?.lineupsRaw);
  const bestLineupTotalMs = performance.now() - start;

  // Structural call counts for bestSwaps: one candidate call per allowed cut;
  // each candidate call scores every pool member and the final just-cut row.
  const starters = new Set(formationLineup(projected, "1", ctx.lineupsRaw).lineup.map((slot) => slot.playerId));
  const cuts = projected.players.filter((p) => p.owner === "1" && scenarioMoveBlocker(projected, { kind: "move", player: p.id, from: "1", to: "0" }) === null);
  const scoredRowsPerCut = cuts.map((cut) => Math.min(40, projected.players.filter((p) => p.owner === "0" && p.expected !== null && (!starters.has(cut.id) || p.pos === cut.pos)).length) + 1);
  const applyRosterScenarioScoring = scoredRowsPerCut.reduce((total, rows) => total + rows, 0);
  return {
    roster: projected.players.filter((p) => p.owner === "1").length,
    freeAgents: projected.players.filter((p) => p.owner === "0").length,
    candidateLimit: 40,
    swapCandidatesMs, bestSwapsMs, longestStepMs, stepTimesMs,
    score: { cutId, addId: add.id, applyRosterScenarioMs, bestLineupTotalMs, scenarioTeamImpactMs },
    calls: { swapCandidates: cuts.length, scoredRowsPerCut, applyRosterScenarioScoring, applyRosterScenarioIncludingSetup: applyRosterScenarioScoring + 1 },
  };
}
