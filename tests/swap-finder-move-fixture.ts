import { cmpId } from "../src/domain/contracts";
import { evaluate } from "../src/domain/valuation";
import { applyRosterScenario, type RosterScenario, type ScenarioMove } from "../src/domain/roster-scenarios";
import type { SwapContext } from "../src/domain/swap-finder";
import { swapFinderFixture } from "./fixtures";

// Owner-approved add sequence, shared by parity checks and cold-context/warm-prefix timings.
export async function movePauseFixture() {
  const dataset = await swapFinderFixture(300);
  const real = evaluate(dataset, dataset.settings);
  const team = "1";
  const moves: ScenarioMove[] = real.players.filter((player) => player.owner === "0" && player.expected !== null && player.pos !== "D/ST")
    .sort((a, b) => b.expected! - a.expected! || cmpId(a.id, b.id)).slice(0, 7)
    .map((player, index) => ({ kind: "move", player: player.id, from: "0", to: team, group: `g${index + 1}` }));
  const at = (n: number): SwapContext => {
    const scenario: RosterScenario = { id: "speed", name: "Synthetic speed", team, season: 2026, sourceHash: dataset.hash, moves: moves.slice(0, n), cursor: n };
    const projected = applyRosterScenario(real, scenario);
    return { real, projected, scenario, team, lineupsRaw: projected.simulation?.lineupsRaw };
  };
  return { real, moves, at };
}
