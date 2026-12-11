import { performance } from "node:perf_hooks";
import { swapFinderFixture } from "../fixtures";
import { evaluate } from "../../src/domain/valuation";
import { appendScenarioMove, applyRosterScenario, scenarioTeamImpact, type RosterScenario } from "../../src/domain/roster-scenarios";
import { swapCandidates, bestSwaps, bestSwapCutIds, bestLineupTotal, candidatePlan, historyRows, scoreSwap, swapFinderView, type SwapContext } from "../../src/domain/swap-finder";
import { movePauseFixture } from "../swap-finder-move-fixture";

export interface SwapSpeedReport {
  roster: number;
  freeAgents: number;
  candidateLimit: number;
  swapCandidatesMs: number;
  starterCandidatesMs: number;
  bestSwapsMs: number;
  fourScoresMs: number;
  viewZeroMs: number;
  viewSixMs: number;
  appendedHistoryMs: number;
  score: { cutId: string; addId: string; applyRosterScenarioMs: number; bestLineupTotalMs: number; scenarioTeamImpactMs: number };
  calls: { swapCandidates: number; scoredRowsPerCut: number[]; applyRosterScenarioScoring: number; applyRosterScenarioIncludingSetup: number };
}

// Each uncached timing gets new real/projected objects; setup stays outside its timer.
async function context(): Promise<SwapContext> {
  const d = await swapFinderFixture();
  const real = evaluate(d, d.settings);
  const scenario: RosterScenario = { id: "speed", name: "Synthetic speed", team: "1", season: 2026, sourceHash: d.hash, moves: [], cursor: 0 };
  const projected = applyRosterScenario(real, scenario);
  return { real, projected, scenario, team: "1", lineupsRaw: projected.simulation?.lineupsRaw };
}

export async function measureSwapFinder(): Promise<SwapSpeedReport> {
  const bench = await context();
  let start = performance.now();
  swapCandidates(bench, "15");
  const swapCandidatesMs = performance.now() - start;

  const starter = await context();
  start = performance.now();
  swapCandidates(starter, "1");
  const starterCandidatesMs = performance.now() - start;

  const best = await context();
  start = performance.now();
  bestSwaps(best);
  const bestSwapsMs = performance.now() - start;

  const step = await context();
  const ids = candidatePlan(step, "15").toScore.slice(0, 4);
  start = performance.now();
  for (const id of ids) scoreSwap(step, "15", id);
  const fourScoresMs = performance.now() - start;

  const cutId = "1", addId = "1000";
  const scenarioAfter = (ctx: SwapContext) => appendScenarioMove(appendScenarioMove(ctx.scenario,
    { kind: "move", player: cutId, from: "1", to: "0" }), { kind: "move", player: addId, from: "0", to: "1" });
  const apply = await context();
  const next = scenarioAfter(apply);
  start = performance.now();
  applyRosterScenario(apply.real, next, apply.lineupsRaw);
  const applyRosterScenarioMs = performance.now() - start;
  const lineup = await context();
  const lineupAfter = applyRosterScenario(lineup.real, scenarioAfter(lineup), lineup.lineupsRaw);
  start = performance.now();
  bestLineupTotal(lineupAfter, "1", lineupAfter.simulation?.lineupsRaw);
  const bestLineupTotalMs = performance.now() - start;
  const impact = await context();
  const impactAfter = applyRosterScenario(impact.real, scenarioAfter(impact), impact.lineupsRaw);
  start = performance.now();
  scenarioTeamImpact(impact.real, impactAfter, "1");
  const scenarioTeamImpactMs = performance.now() - start;

  const rebuild = await movePauseFixture();
  const zero = rebuild.at(0);
  start = performance.now();
  swapFinderView(zero);
  const viewZeroMs = performance.now() - start;
  for (let n = 1; n < 6; n++) swapFinderView(rebuild.at(n));
  const six = rebuild.at(6);
  start = performance.now();
  swapFinderView(six);
  const viewSixMs = performance.now() - start;
  const seven = rebuild.at(7);
  start = performance.now();
  historyRows(seven);
  const appendedHistoryMs = performance.now() - start;

  const cuts = bestSwapCutIds(best);
  const scoredRowsPerCut = cuts.map((id) => candidatePlan(best, id).toScore.length);
  const applyRosterScenarioScoring = scoredRowsPerCut.reduce((total, rows) => total + rows, 0);
  return {
    roster: best.projected.players.filter((p) => p.owner === "1").length,
    freeAgents: best.projected.players.filter((p) => p.owner === "0").length,
    candidateLimit: 40, swapCandidatesMs, starterCandidatesMs, bestSwapsMs, fourScoresMs, viewZeroMs, viewSixMs, appendedHistoryMs,
    score: { cutId, addId, applyRosterScenarioMs, bestLineupTotalMs, scenarioTeamImpactMs },
    calls: { swapCandidates: cuts.length, scoredRowsPerCut, applyRosterScenarioScoring, applyRosterScenarioIncludingSetup: applyRosterScenarioScoring + 1 },
  };
}
