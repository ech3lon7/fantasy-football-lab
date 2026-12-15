import { cmpId, str } from "./contracts";
import { capacity, irAssignments, makeLegal, positionLimit, roster, rosterExcess } from "./lineups";
import type { ScenarioMove } from "./roster-scenarios";
import { bestSwapCutIds, type SwapContext, type SwapRow } from "./swap-finder";

export type AddPlan =
  | { kind: "mine" }
  | { kind: "trade"; owner: string; message: string }
  | { kind: "denied"; message: string }
  | { kind: "add"; ir: boolean; moves: ScenarioMove[] }
  | { kind: "cut"; message: string; cutIds: string[] };

export function addPlayerPlan(ctx: SwapContext, addId: string, mine: boolean): AddPlan {
  const { projected, team } = ctx;
  const p = projected.byId.get(addId);
  const teamName = (id: string) => str(ctx.real.dataset.tables.ModelTeams.find((row) => str(row.TeamID) === id)?.TeamName) || id;
  if (!p) return { kind: "denied", message: "That player is no longer in the import." };
  if (p.owner === team) return { kind: "mine" };
  if (p.owner !== "0") return { kind: "trade", owner: p.owner, message: `${p.name} is on ${teamName(p.owner)}. You'd need to trade for him.` };
  const ids = roster(projected, team);
  const excess = rosterExcess(projected, ids);
  if (excess > 0) return { kind: "denied", message: `${mine ? "Your roster" : "This roster"} is already over the limit. Cut ${makeLegal(projected, ids).drops.length || excess} first.` };
  const withAdd = [...ids, addId];
  if (rosterExcess(projected, withAdd) === 0) return {
    kind: "add", ir: irAssignments(projected, withAdd).includes(addId),
    moves: [{ kind: "move", player: addId, from: "0", to: team }],
  };
  const cutIds = bestSwapCutIds(ctx).filter((id) => rosterExcess(projected, withAdd.filter((value) => value !== id)) === 0);
  if (cutIds.length === 0) return { kind: "denied", message: `No single cut makes room for ${p.name}.` };
  const ir = new Set(irAssignments(projected, withAdd));
  const active = withAdd.filter((id) => !ir.has(id));
  const count = active.filter((id) => projected.byId.get(id)?.pos === p.pos).length - 1;
  const limit = positionLimit(projected, p.pos);
  const message = limit > 0 && count + 1 > limit
    ? `${mine ? "You have" : `${teamName(team)} has`} ${count} ${p.pos}s and the limit is ${limit}. Cut ${p.pos === "RB" ? "an" : "a"} ${p.pos} to add ${p.name}.`
    : `Roster is full (${ids.filter((id) => !irAssignments(projected, ids).includes(id)).length}/${capacity(projected)}). Cut one player to add ${p.name}.`;
  return { kind: "cut", message, cutIds };
}

export function sortCutRows(ctx: SwapContext, rows: SwapRow[]): SwapRow[] {
  const descending = (a: number | null, b: number | null) => a === null ? b === null ? 0 : 1 : b === null ? -1 : b - a;
  const expected = (id: string) => ctx.projected.byId.get(id)?.expected ?? null;
  const ascending = (a: number | null, b: number | null) => a === null ? b === null ? 0 : -1 : b === null ? 1 : a - b;
  return [...rows].sort((a, b) => descending(a.rest, b.rest) || descending(a.week, b.week) || ascending(expected(a.cutId), expected(b.cutId)) || cmpId(a.cutId, b.cutId));
}
