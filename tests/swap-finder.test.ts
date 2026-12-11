import { expect, it } from "vitest";
import { rosterScenarioSchema, scenarioUndoCursor, scenarioRedoCursor, type RosterScenario } from "../src/domain/roster-scenarios";
import { applyRosterScenario } from "../src/domain/roster-scenarios";
import { swapCandidates, bestSwaps, bestSwapCutIds, rankBestSwaps, type SwapContext } from "../src/domain/swap-finder";
import { swapFinderFixture } from "./fixtures";
import { evaluate } from "../src/domain/valuation";

async function context(allZero = false): Promise<SwapContext> {
  const d = await swapFinderFixture(20);
  if (allZero) for (const p of d.tables.ModelPlayers) if (p.OnTeamID === 0) p.Current_Week_Projection = 0;
  const real = evaluate(d, d.settings);
  const scenario = { ...recipe(), moves: [], cursor: 0 };
  const projected = applyRosterScenario(real, scenario);
  return { real, projected, scenario, team: "1", lineupsRaw: projected.simulation?.lineupsRaw };
}

const recipe = (): RosterScenario => ({ id: "swap", name: "Synthetic swaps", team: "1", season: 2026, sourceHash: "synthetic", cursor: 2, moves: [
  { kind: "move", player: "1", from: "1", to: "0" },
  { kind: "move", player: "2", from: "0", to: "1" },
] });

it("parses a legacy scenario without group ids", () => {
  const old = recipe();
  expect(rosterScenarioSchema.parse(old)).toEqual(old);
});

it("undoes and redoes complete non-empty groups", () => {
  const s = recipe();
  s.moves = [...s.moves.map((move) => ({ ...move, group: "swap-1" })), { kind: "lineup", team: "1", ids: ["2"], group: "lineup-2" }];
  s.cursor = 3;
  expect(scenarioUndoCursor(s)).toBe(2);
  expect(scenarioUndoCursor({ ...s, cursor: 2 })).toBe(0);
  expect(scenarioRedoCursor({ ...s, cursor: 0 })).toBe(2);
  expect(scenarioRedoCursor({ ...s, cursor: 2 })).toBe(3);
  expect(scenarioUndoCursor({ ...s, cursor: 0 })).toBe(0);
  expect(scenarioRedoCursor(s)).toBe(3);
});

it("keeps two consecutive legacy moves as two undo and redo steps", () => {
  const s = recipe();
  expect(scenarioUndoCursor(s)).toBe(1);
  expect(scenarioUndoCursor({ ...s, cursor: 1 })).toBe(0);
  expect(scenarioRedoCursor({ ...s, cursor: 0 })).toBe(1);
  expect(scenarioRedoCursor({ ...s, cursor: 1 })).toBe(2);
  const empty = { ...s, moves: s.moves.map((move) => ({ ...move, group: "" })) };
  expect(scenarioUndoCursor(empty)).toBe(1);
  expect(scenarioRedoCursor({ ...empty, cursor: 0 })).toBe(1);
});

it("offers a free-agent starter upgrade and returns top seven plus just cut last", async () => {
  const ctx = await context();
  const result = swapCandidates(ctx, "1");
  expect(result.blocked).toBeNull();
  expect(result.rows).toHaveLength(8);
  expect(result.rows.some((row) => row.addId !== null && row.week! > 0)).toBe(true);
  expect(result.rows.at(-1)?.addId).toBeNull();
  expect(result.rows.slice(0, -1).every((row) => ctx.projected.byId.get(row.addId!)!.pos === "QB")).toBe(true);
});

it("lets a bench cut score zero this week and ranks candidates from any position", async () => {
  const ctx = await context();
  const rows = swapCandidates(ctx, "15").rows;
  expect(rows.at(-1)?.week).toBe(0);
  expect(rows.at(-1)?.addId).toBeNull();
  expect(new Set(rows.slice(0, -1).map((row) => ctx.projected.byId.get(row.addId!)!.pos)).size).toBeGreaterThan(1);
});

it("returns a blocker and no rows for an undroppable player", async () => {
  const ctx = await context();
  ctx.projected.byId.get("1")!.droppable = false;
  const result = swapCandidates(ctx, "1");
  expect(result.blocked).toBe("Jalen Mercer is undroppable in ESPN, so he can't be cut.");
  expect(result.rows).toEqual([]);
});

it("keeps rest-of-season improvements with no positive this-week change", async () => {
  const ctx = await context(true);
  const rows = bestSwaps(ctx);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((row) => row.rest! > 0 && row.week! <= 0)).toBe(true);
}, 8000);

it("matches bestSwaps with the ranked stepwise candidate rows in the same order", async () => {
  const ctx = await context();
  const rows = bestSwapCutIds(ctx).flatMap((id) => swapCandidates(ctx, id).rows.filter((row) => row.addId !== null));
  expect(bestSwaps(ctx)).toEqual(rankBestSwaps(rows));
}, 8000);
