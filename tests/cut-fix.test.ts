import { expect, it } from "vitest";
import { evaluate } from "../src/domain/valuation";
import { roster } from "../src/domain/lineups";
import { cmpId } from "../src/domain/contracts";
import { dropDepartedStarters, saveStarterLineup, starterTemplate } from "../src/domain/starter-lineups";
import { starterFixture } from "./fixtures";
import { appendScenarioMove, applyRosterScenario, scenarioMoveBlocker, type RosterScenario } from "../src/domain/roster-scenarios";
import { readStarterLineup } from "../src/domain/starter-lineups";

function scenario(): RosterScenario {
  return { id: "cut-fix", name: "Cut fix", team: "1", season: 2026, sourceHash: "synthetic", moves: [], cursor: 0 };
}

async function sample() {
  const d = await starterFixture();
  return evaluate(d, d.settings);
}

it("leaves missing saved entries unchanged", async () => {
  const m = await sample();
  expect(dropDepartedStarters(m, "1")).toBeUndefined();
  expect(dropDepartedStarters(m, "1", "")).toBe("");
  const raw = saveStarterLineup(m, "2", ["200", "2"]);
  expect(dropDepartedStarters(m, "1", raw)).toBe(raw);
});

it("clears a departed starter's slot and updates the roster while preserving saved metadata", async () => {
  const m = await sample();
  const assignments = starterTemplate(m, ["100", "1"]).ids;
  const raw = saveStarterLineup(m, "1", ["100", "1"], undefined, assignments);
  const before = JSON.parse(raw).teams["1"];
  m.byId.get("1")!.owner = "0";
  const after = JSON.parse(dropDepartedStarters(m, "1", raw)!).teams["1"];
  expect(after).toEqual({
    ...before,
    starters: ["100"],
    assignments: assignments.map((id) => id === "1" ? null : id),
    roster: roster(m, "1").sort(cmpId),
  });
});

it("returns the same saved string when no starter departed", async () => {
  const m = await sample();
  const raw = saveStarterLineup(m, "1", ["100", "1"]);
  expect(dropDepartedStarters(m, "1", raw)).toBe(raw);
});

it("replays a saved starter cut with an empty slot and no departed-player error", async () => {
  const m = await sample();
  const assignments = starterTemplate(m, ["101", "1"]).ids;
  let next = appendScenarioMove(scenario(), { kind: "lineup", team: "1", ids: ["101", "1"], assignments });
  next = appendScenarioMove(next, { kind: "move", player: "101", from: "1", to: "0" });
  const projected = applyRosterScenario(m, next);
  const saved = readStarterLineup(projected, "1", projected.simulation!.lineupsRaw);
  expect(saved.ids).toEqual(["1"]);
  expect(saved.assignments).toEqual(assignments.map((id) => id === "101" ? null : id));
  expect(saved.errors).toEqual([]);
  expect(projected.simulation!.blocking).toEqual([]);
});

it("loads old undroppable cuts with a warning and no blocker", async () => {
  const m = await sample();
  m.byId.get("101")!.droppable = false;
  const next = appendScenarioMove(scenario(), { kind: "move", player: "101", from: "1", to: "0" });
  const projected = applyRosterScenario(m, next);
  expect(projected.byId.get("101")!.owner).toBe("0");
  expect(projected.simulation!.issues.some((text) => text.includes("undroppable"))).toBe(true);
  expect(projected.simulation!.blocking).toEqual([]);
});

it("keeps another team's over-capacity roster as a warning only", async () => {
  const d = await starterFixture();
  d.tables.ModelContext[0].BenchSlots = 0;
  d.tables.ModelContext[0].QBSlots = 0;
  d.tables.ModelContext[0].RBSlots = 0;
  d.tables.ModelContext[0].WRSlots = 0;
  d.tables.ModelContext[0].TESlots = 0;
  d.tables.ModelContext[0].FlexSlots = 0;
  d.tables.ModelContext[0].KSlots = 0;
  d.tables.ModelContext[0].DSTSlots = 0;
  const m = evaluate(d, d.settings);
  const projected = applyRosterScenario(m, scenario());
  expect(projected.simulation!.structuredIssues?.some((issue) => issue.team === "2" && issue.rule === "capacity")).toBe(true);
  expect(projected.simulation!.blocking).toEqual([]);
});

it("allows lineup and trade actions through the ownership guard", async () => {
  const m = await sample();
  expect(scenarioMoveBlocker(m, { kind: "lineup", team: "1", ids: [] })).toBeNull();
  expect(scenarioMoveBlocker(m, { kind: "trade", teamA: "1", teamB: "2", give: ["1"], get: ["2"] })).toBeNull();
});

it("reports a player missing from the import", async () => {
  const m = await sample();
  expect(scenarioMoveBlocker(m, { kind: "move", player: "missing", from: "1", to: "0" })).toBe("That player is no longer in the import.");
});

it("reports a player already on the destination team", async () => {
  const m = await sample();
  expect(scenarioMoveBlocker(m, { kind: "move", player: "101", from: "0", to: "1" })).toBe("Bench QB is already on that team in this simulation.");
});

it("reports a player no longer on the source team", async () => {
  const m = await sample();
  expect(scenarioMoveBlocker(m, { kind: "move", player: "101", from: "2", to: "0" })).toBe("Bench QB is no longer on that team in this simulation.");
});

it("blocks an undroppable cut with the ESPN reason", async () => {
  const m = await sample();
  m.byId.get("101")!.droppable = false;
  expect(scenarioMoveBlocker(m, { kind: "move", player: "101", from: "1", to: "0" })).toBe("Bench QB is undroppable in ESPN, so he can't be cut.");
});

it("allows a droppable ownership move", async () => {
  const m = await sample();
  expect(scenarioMoveBlocker(m, { kind: "move", player: "101", from: "1", to: "0" })).toBeNull();
});

it("refuses a repeated cut through the sequential app guard without appending a move", async () => {
  const m = await sample();
  const move = { kind: "move", player: "101", from: "1", to: "0" } as const;
  let next = scenario();
  const attempt = () => {
    const reason = scenarioMoveBlocker(applyRosterScenario(m, next), move);
    if (reason) throw Error(reason);
    next = appendScenarioMove(next, move);
  };
  attempt();
  expect(next.moves).toHaveLength(1);
  expect(attempt).toThrow("Bench QB is already cut in this simulation.");
  expect(next.moves).toHaveLength(1);
});
