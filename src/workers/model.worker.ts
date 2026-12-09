import { starterLineupsKey } from "../domain/starter-lineups";
import { evaluate, type Model } from "../domain/valuation";
import { teamsAssessment } from "../domain/lineups";
import { evaluateTrade } from "../domain/trades";
import { evidenceKey, roleScenarioKey } from "../domain/opportunity";
import { applyRosterScenario } from "../domain/roster-scenarios";
import type { RosterScenario } from "../domain/roster-scenarios";
import type { Draft } from "../domain/contracts";
import { errorMessage } from "../domain/error";
// Optional scoring sensitivity uses a separate request and never replaces the cached valuation model.
import { evaluateStressTest } from "../domain/trade-stress";
let model: Model | undefined,
  key = "";
// Project each saved recipe independently, retaining conflicts as uncertainty rather than changing the live cache.
function projectedTrade(
  base: Model,
  draft: Draft,
  scenario?: RosterScenario,
  raw?: string,
) {
  const projected = applyRosterScenario(base, scenario, raw);
  const result = evaluateTrade(
    projected,
    draft,
    true,
    projected.simulation?.lineupsRaw ?? raw,
  );
  if (result.valid)
    result.uncertainty.push(...(projected.simulation?.issues ?? []));
  return result;
}
self.onmessage = (e: MessageEvent) => {
  const { id, dataset, settings, draft, type, filters, lines, availability } = e.data;
  try {
    // Supplemental references participate in cache identity but do not alter the imported workbook contract.
    const evidence = filters?.[evidenceKey];
    const roleWeight = filters?.[roleScenarioKey];
    const next =
      dataset.hash +
      JSON.stringify(settings) +
      (evidence ?? "") +
      (roleWeight ?? "0") +
      (lines ?? "") +
      (availability ?? "");
    // Automatic screening depends on player data and model settings, never manual Gem approval or review expiry.
    if (next !== key) {
      model = evaluate(dataset, settings, { evidence, roleWeight, lines, availability });
      key = next;
    }
    // Starter selections are request-specific analysis state; pass them through without changing cached player valuations.
    if (type === "saved-trades") {
      // Batch saved drafts through one dataset transfer and cached model, preserving the existing evaluator.
      for (const trade of e.data.trades) {
        try {
          self.postMessage({
            id,
            savedId: trade.id,
            result: projectedTrade(
              model!,
              trade.draft,
              trade.scenario,
              filters?.[starterLineupsKey],
            ),
          });
        } catch (error) {
          self.postMessage({
            id,
            savedId: trade.id,
            error: errorMessage(error, "Saved trade calculation failed"),
          });
        }
      }
    } else if (type === "trade-stress") {
      const projected = applyRosterScenario(
        model!,
        e.data.scenario,
        filters?.[starterLineupsKey],
      );
      self.postMessage({
        id,
        result: evaluateStressTest(
          projected,
          draft,
          e.data.stress,
          projected.simulation?.lineupsRaw ?? filters?.[starterLineupsKey],
        ),
      });
    } else if (type === "trade")
      self.postMessage({
        id,
        result: projectedTrade(
          model!,
          draft,
          e.data.scenario,
          filters?.[starterLineupsKey],
        ),
      });
    else
      self.postMessage({
        id,
        result: { model, grades: [...teamsAssessment(model!).entries()] },
      });
  } catch (error) {
    self.postMessage({
      id,
      error: errorMessage(error, "Calculation failed"),
    });
  }
};
