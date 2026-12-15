import { expect, it } from "vitest";
import type { Dataset } from "../src/domain/contracts";
import { addPlayerPlan, sortCutRows } from "../src/domain/add-player";
import { capacity, irAssignments, positionLimit, roster, rosterExcess } from "../src/domain/lineups";
import { appendScenarioMove, applyRosterScenario, scenarioRosterBase, type RosterScenario } from "../src/domain/roster-scenarios";
import { bestSwapCutIds, candidatePlan, swapFinderView, type SwapContext, type SwapRow } from "../src/domain/swap-finder";
import { evaluate } from "../src/domain/valuation";
import { swapFinderFixture } from "./fixtures";

async function context(edit?: (d: Dataset) => void): Promise<SwapContext> {
  const d = await swapFinderFixture(20);
  d.tables.ModelContext[0].BenchSlots = 7;
  edit?.(d);
  const real = evaluate(d, d.settings);
  const scenario: RosterScenario = { id: "add", name: "Synthetic add", team: "1", season: 2026, sourceHash: d.hash, baseLineups: "", baseRoster: scenarioRosterBase(real), moves: [], cursor: 0 };
  const projected = applyRosterScenario(real, scenario);
  return { real, projected, scenario, team: "1", lineupsRaw: projected.simulation?.lineupsRaw };
}
const free = (ctx: SwapContext, pos: string) => ctx.projected.players.find((p) => p.owner === "0" && p.pos === pos)!;
const setInjury = (d: Dataset, id: string | number) => { d.tables.ModelPlayers.find((p) => String(p.PlayerID) === String(id))!.InjuryStatus = "INJURY_RESERVE"; };

it("denies a missing player with the exact message (plan row 1)", async () => {
  expect(addPlayerPlan(await context(), "missing", true)).toEqual({ kind: "denied", message: "That player is no longer in the import." });
});
it("recognizes an owned player before checking roster limits (row 2)", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].BenchSlots = 6; });
  expect(addPlayerPlan(ctx, "1", true)).toEqual({ kind: "mine" });
});
it("returns the other owner's team and trade message before limits (row 3)", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].BenchSlots = 6; });
  const p = ctx.projected.players.find((p) => p.owner === "2")!;
  expect(addPlayerPlan(ctx, p.id, true)).toEqual({ kind: "trade", owner: "2", message: `${p.name} is on Test B. You'd need to trade for him.` });
});
it("denies an already-overfull roster for mine true and false (row 4)", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].BenchSlots = 6; });
  const id = free(ctx, "RB").id;
  expect(addPlayerPlan(ctx, id, true)).toEqual({ kind: "denied", message: "Your roster is already over the limit. Cut 1 first." });
  expect(addPlayerPlan(ctx, id, false)).toEqual({ kind: "denied", message: "This roster is already over the limit. Cut 1 first." });
});
it("adds to an open active spot with one move and no lineup move (row 5)", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].BenchSlots = 8; });
  const p = free(ctx, "RB");
  expect(capacity(ctx.projected)).toBe(roster(ctx.projected, "1").length + 1);
  expect(addPlayerPlan(ctx, p.id, true)).toEqual({ kind: "add", ir: false, moves: [{ kind: "move", player: p.id, from: "0", to: "1" }] });
});
it("offers every legal droppable cut and the exact capacity message (row 6)", async () => {
  const ctx = await context((d) => { d.tables.ModelPlayers.find((p) => p.PlayerID === 1)!.Droppable = false; });
  const p = free(ctx, "RB");
  const plan = addPlayerPlan(ctx, p.id, true);
  expect(plan).toEqual({ kind: "cut", message: `Roster is full (16/16). Cut one player to add ${p.name}.`, cutIds: bestSwapCutIds(ctx) });
  if (plan.kind !== "cut") throw Error("Expected cuts");
  expect(plan.cutIds).not.toContain("1");
  expect(plan.cutIds).toHaveLength(15);
});
it("denies a full roster when no single droppable cut makes room (row 7)", async () => {
  const ctx = await context((d) => { for (const p of d.tables.ModelPlayers) if (p.OnTeamID === 1) p.Droppable = false; });
  const p = free(ctx, "RB");
  expect(addPlayerPlan(ctx, p.id, true)).toEqual({ kind: "denied", message: `No single cut makes room for ${p.name}.` });
});
it("position limits win over capacity and offer only that position, using mine and team wording", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].QBLimit = d.tables.ModelPlayers.filter((p) => p.OnTeamID === 1 && p.Position === "QB").length; });
  const p = free(ctx, "QB"), limit = positionLimit(ctx.projected, "QB");
  const cutIds = roster(ctx.projected, "1").filter((id) => ctx.projected.byId.get(id)!.pos === "QB");
  expect(addPlayerPlan(ctx, p.id, true)).toEqual({ kind: "cut", message: `You have ${limit} QBs and the limit is ${limit}. Cut a QB to add ${p.name}.`, cutIds });
  expect(addPlayerPlan(ctx, p.id, false)).toEqual({ kind: "cut", message: `Test A has ${limit} QBs and the limit is ${limit}. Cut a QB to add ${p.name}.`, cutIds });
  const rb = await context((d) => { d.tables.ModelContext[0].RBLimit = d.tables.ModelPlayers.filter((p) => p.OnTeamID === 1 && p.Position === "RB").length; });
  const add = free(rb, "RB"), n = positionLimit(rb.projected, "RB");
  expect(addPlayerPlan(rb, add.id, true)).toMatchObject({ kind: "cut", message: `You have ${n} RBs and the limit is ${n}. Cut an RB to add ${add.name}.` });
});
it("puts an INJURY_RESERVE free agent in an open IR spot on a full roster", async () => {
  const ctx = await context((d) => { setInjury(d, d.tables.ModelPlayers.find((p) => p.OnTeamID === 0 && p.Position === "WR")!.PlayerID as number); });
  const p = free(ctx, "WR");
  expect(addPlayerPlan(ctx, p.id, true)).toEqual({ kind: "add", ir: true, moves: [{ kind: "move", player: p.id, from: "0", to: "1" }] });
});
it("treats the reserve free agent like any other add when the IR spot is taken", async () => {
  const ctx = await context((d) => {
    d.tables.ModelContext[0].BenchSlots = 6;
    setInjury(d, 16);
    setInjury(d, d.tables.ModelPlayers.find((p) => p.OnTeamID === 0 && p.Position === "WR")!.PlayerID as number);
  });
  const p = free(ctx, "WR");
  expect(irAssignments(ctx.projected, roster(ctx.projected, "1"))).toEqual(["16"]);
  expect(addPlayerPlan(ctx, p.id, true)).toMatchObject({ kind: "cut", message: `Roster is full (15/15). Cut one player to add ${p.name}.` });
});
it("sorts rest, week, expected and ids with the specified null orders", async () => {
  const ctx = await context();
  ctx.projected.byId.get("1")!.expected = null;
  ctx.projected.byId.get("2")!.expected = null;
  ctx.projected.byId.get("3")!.expected = 10;
  ctx.projected.byId.get("4")!.expected = 20;
  const row = (cutId: string, rest: number | null, week: number | null): SwapRow => ({ cutId, addId: "1000", mppg: null, eppg: null, eppgDiff: null, rest, week });
  const rows = [row("4", 1, 2), row("3", 1, 2), row("2", 1, 2), row("1", 1, 2), row("5", 2, null), row("6", 1, null), row("7", null, 100)];
  expect(sortCutRows(ctx, rows).map((r) => r.cutId)).toEqual(["5", "1", "2", "3", "4", "6", "7"]);
  expect(rows[0].cutId).toBe("4");
});
it("filters illegal positions before the pool cutoff, preserving QB candidates for QB cuts", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].QBLimit = d.tables.ModelPlayers.filter((p) => p.OnTeamID === 1 && p.Position === "QB").length; });
  const bench = candidatePlan(ctx, "16").toScore.filter((id): id is string => id !== null);
  expect(bench.length).toBeGreaterThan(0);
  expect(bench.every((id) => ctx.projected.byId.get(id)!.pos !== "QB")).toBe(true);
  const qbs = candidatePlan(ctx, "1").toScore.filter((id): id is string => id !== null);
  expect(qbs).toHaveLength(7);
  expect(qbs.every((id) => ctx.projected.byId.get(id)!.pos === "QB")).toBe(true);
  expect(candidatePlan(ctx, "16").toScore.at(-1)).toBeNull();
});
it("allows a like-for-like swap when the roster is already over a limit", async () => {
  const ctx = await context((d) => { d.tables.ModelContext[0].QBLimit = 1; });
  expect(rosterExcess(ctx.projected, roster(ctx.projected, "1"))).toBeGreaterThan(0);
  expect(candidatePlan(ctx, "1").toScore.filter((id) => id !== null).length).toBe(7);
});
it("labels an added modeled reserve IR after the other bench rows, without a Start action", async () => {
  const ctx = await context((d) => { setInjury(d, d.tables.ModelPlayers.find((p) => p.OnTeamID === 0 && p.Position === "WR")!.PlayerID as number); });
  const p = free(ctx, "WR");
  const scenario = appendScenarioMove(ctx.scenario, { kind: "move", player: p.id, from: "0", to: "1" });
  const projected = applyRosterScenario(ctx.real, scenario);
  const rows = swapFinderView({ ...ctx, scenario, projected, lineupsRaw: projected.simulation?.lineupsRaw }).rows;
  expect(rows.at(-1)).toMatchObject({ player: { id: p.id }, added: true, label: "IR", canAct: false, starter: false });
  expect(rows.filter((r) => r.label === "BN").length).toBeGreaterThan(0);
});
