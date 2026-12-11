import { z } from "zod";
import {
  cmpId,
  num,
  positions,
  str,
  type AppState,
  type Dataset,
  type Draft,
} from "./contracts";
import type { Model, Player } from "./valuation";
import {
  capacity,
  irAssignments,
  lineup,
  makeLegal,
  roster,
  rosterExcess,
  forHypotheticalScoring,
  available,
} from "./lineups";
import {
  dropDepartedStarters,
  directStarterImpact,
  readStarterLineup,
  saveStarterLineup,
  starterTemplate,
  starterAssignmentsSchema,
  starterLineupsKey,
} from "./starter-lineups";

// Reserved simulation names that would cause confusion with the live roster.
export function isReservedSimulationName(name: string): boolean {
  const norm = name.trim().toLowerCase();
  return norm === "live" || norm === "live roster";
}

export type SimulationIssueRule =
  | "capacity"
  | "position_limit"
  | "ir_ineligible";

export interface RosterSimulationIssue {
  team: string;
  teamName: string;
  rule: SimulationIssueRule;
  ruleDescription: string;
  countOver: number;
  activeCount: number;
  capacity: number;
  position?: string;
  positionLimit?: number;
  playersInvolved: Player[];
  suggestedDrop?: Player;
  message: string;
}

const posLimitField: Record<string, string> = {
  QB: "QBLimit",
  RB: "RBLimit",
  WR: "WRLimit",
  TE: "TELimit",
  K: "KLimit",
  "D/ST": "DSTLimit",
};

// Store compact move recipes in existing private settings; never retain another workbook or mutate the live snapshot.
export const rosterScenariosKey = "rosterScenarios";
export const scenarioMoveSchema = z.discriminatedUnion("kind", [
  // A complete exchange is one undoable step, so replay can never apply only half of a forced trade.
  z
    .object({
      kind: z.literal("trade"),
      group: z.string().optional(),
      teamA: z.string(),
      teamB: z.string(),
      give: z.array(z.string()).min(1).max(5),
      get: z.array(z.string()).min(1).max(5),
    })
    .strict(),
  z
    .object({
      kind: z.literal("move"),
      group: z.string().optional(),
      player: z.string(),
      from: z.string(),
      to: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("lineup"),
      group: z.string().optional(),
      team: z.string(),
      ids: z.array(z.string()).max(100),
      // Optional exact slot IDs keep existing saved recipes compatible without reranking new card edits.
      assignments: starterAssignmentsSchema.optional(),
    })
    .strict(),
]);
export const rosterScenarioSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(120),
    season: z.number().int(),
    team: z.string(),
    sourceHash: z.string().max(100),
    // Freeze the original app starter plans with a saved recipe; later live lineup edits cannot change a restored checkpoint.
    baseLineups: z.string().max(32000).optional(),
    // Saved chain prerequisites preserve live availability and the exact marked lineup carried into each future week.
    retainLiveAvailability: z.boolean().optional(),
    weeklyLineupCursor: z.number().int().min(0).max(100).optional(),
    weeklyLineups: z
      .array(
        z
          .object({
            week: z.number().int().min(1).max(18),
            team: z.string(),
            ids: z.array(z.string()).max(100),
            assignments: starterAssignmentsSchema,
          })
          .strict(),
      )
      .max(1800)
      .optional(),
    // Compact ownership/IR-slot tuples freeze the roster baseline without copying player statistics or a dataset.
    baseRoster: z
      .array(z.tuple([z.string(), z.string(), z.number().nullable()]))
      .max(5000)
      .optional(),
    moves: z.array(scenarioMoveSchema).max(100),
    cursor: z.number().int().min(0).max(100),
  })
  .strict()
  .refine((s) => s.cursor <= s.moves.length);
// Each scenario supports up to 10 independent save slot checkpoints containing recipes only, never another dataset or recursive snapshots.
export const rosterSaveSlots = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export type RosterSaveSlot = (typeof rosterSaveSlots)[number];
// Validates a slot number from 1 to 10.
export const rosterSaveSlotSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
  z.literal(8),
  z.literal(9),
  z.literal(10),
]);
// Validates an individual snapshot payload ensuring slot index is between 1 and 10 and UTC timestamp is valid.
const snapshotSchema = z
  .object({
    slot: rosterSaveSlotSchema,
    savedUTC: z.string().datetime(),
    scenario: rosterScenarioSchema,
  })
  .strict();
// Validates the scenario collection structure with up to 10 scenarios and up to 100 snapshot checkpoints.
const collectionSchema = z
  .object({
    version: z.literal(1),
    active: z.string(),
    // Tracks the currently selected active save slot (1-10) across "My team" and the Trade Analyzer.
    activeSlot: rosterSaveSlotSchema.optional(),
    scenarios: z.array(rosterScenarioSchema).max(10),
    snapshots: z.array(snapshotSchema).max(100).optional(),
  })
  .strict()
  .refine(
    (c) =>
      new Set(c.scenarios.map((s) => s.id)).size === c.scenarios.length &&
      (!c.active || c.scenarios.some((s) => s.id === c.active)) &&
      new Set((c.snapshots ?? []).map((s) => `${s.scenario.id}/${s.slot}`))
        .size === (c.snapshots ?? []).length &&
      (c.snapshots ?? []).every((snapshot) =>
        c.scenarios.some((s) => s.id === snapshot.scenario.id),
      ),
  );
export type RosterScenario = z.infer<typeof rosterScenarioSchema>;
export type ScenarioMove = z.infer<typeof scenarioMoveSchema>;

// Why `move` cannot be applied to the current projected model, or null.
export function scenarioMoveBlocker(m: Model, move: ScenarioMove): string | null {
  if (move.kind !== "move") return null;
  const p = m.byId.get(move.player);
  if (!p) return "That player is no longer in the import.";
  if (p.owner !== move.from) {
    if (p.owner === move.to && move.to === "0")
      return `${p.name} is already cut in this simulation.`;
    if (p.owner === move.to)
      return `${p.name} is already on that team in this simulation.`;
    return `${p.name} is no longer on that team in this simulation.`;
  }
  if (move.to === "0" && !p.droppable)
    return `${p.name} is undroppable in ESPN, so he can't be cut.`;
  return null;
}
export type ScenarioCollection = z.infer<typeof collectionSchema>;

// Invalid saved recipes remain recoverable rather than silently replacing existing private state.
export function readRosterScenarios(raw?: string): {
  collection: ScenarioCollection;
  issue: string;
} {
  try {
    return {
      collection: raw
        ? collectionSchema.parse(JSON.parse(raw))
        : { version: 1, active: "", scenarios: [] },
      issue: "",
    };
  } catch {
    return {
      collection: { version: 1, active: "", scenarios: [] },
      issue:
        "Saved roster simulations could not be read. Their stored data is preserved; explicitly clear simulations to recover.",
    };
  }
}
export function writeRosterScenarios(
  state: AppState,
  collection: ScenarioCollection,
) {
  // Keep capacity errors actionable while preserving all existing saved scenarios.
  if (collection.scenarios.length > 10)
    throw Error(
      "Ten roster simulations are already saved. Delete an unused simulation before adding or restoring another.",
    );
  // Compact snapshots to strip redundant bulk baselines that are already owned by the parent scenario.
  const compacted = {
    ...collection,
    snapshots: collection.snapshots?.map((s) => ({
      ...s,
      scenario: {
        ...s.scenario,
        baseLineups: undefined,
        baseRoster: undefined,
      },
    })),
  };
  const raw = JSON.stringify(collectionSchema.parse(compacted));
  if (
    new TextEncoder().encode(
      JSON.stringify({
        ...state,
        filters: { ...state.filters, [rosterScenariosKey]: raw },
      }),
    ).length > 64000
  )
    throw Error(
      "Workspace sync storage is full. Remove an unused simulation or saved trade before continuing.",
    );
  return raw;
}
export function activeRosterScenario(raw?: string) {
  const read = readRosterScenarios(raw);
  return read.collection.scenarios.find((s) => s.id === read.collection.active);
}
// Store only roster identity and slots; player forecasts, scoring history and valuation inputs continue to come from the current import.
export const scenarioRosterBase = (
  m: Model,
): NonNullable<RosterScenario["baseRoster"]> =>
  m.players
    .filter((p) => p.owner !== "0")
    .map((p) => [p.id, p.owner, p.slot ?? null]);

// Draft comparisons ignore navigation and slot metadata; only changed recipes need an explicit save.
export function rosterScenarioDirty(
  savedRaw: string | undefined,
  workingRaw: string | undefined,
  id?: string,
) {
  const saved = readRosterScenarios(savedRaw),
    working = readRosterScenarios(workingRaw);
  if (saved.issue || working.issue) return false;
  const ids = id
    ? [id]
    : [
        ...new Set(
          [...saved.collection.scenarios, ...working.collection.scenarios].map(
            (s) => s.id,
          ),
        ),
      ];
  return ids.some(
    (key) =>
      JSON.stringify(saved.collection.scenarios.find((s) => s.id === key)) !==
      JSON.stringify(working.collection.scenarios.find((s) => s.id === key)),
  );
}

// Evaluates whether a save slot snapshot matches the current scenario's moves, cursor, and custom lineups.
export function snapshotMatchesScenario(
  snapshotScenario: RosterScenario,
  current: RosterScenario,
): boolean {
  if (snapshotScenario.id !== current.id) return false;
  if (snapshotScenario.cursor !== current.cursor) return false;
  if (snapshotScenario.moves.length !== current.moves.length) return false;
  if (JSON.stringify(snapshotScenario.moves) !== JSON.stringify(current.moves))
    return false;
  if (
    (snapshotScenario.weeklyLineupCursor ?? 0) !==
    (current.weeklyLineupCursor ?? 0)
  )
    return false;
  if (
    JSON.stringify(snapshotScenario.weeklyLineups ?? []) !==
    JSON.stringify(current.weeklyLineups ?? [])
  )
    return false;
  return true;
}

// Saving commits only the selected scenario and one slot; unsaved work in another scenario remains a draft.
export function saveRosterSnapshot(
  state: AppState,
  workingRaw: string,
  slot: RosterSaveSlot,
  savedUTC = new Date().toISOString(),
  baseRoster?: RosterScenario["baseRoster"],
) {
  const saved = readRosterScenarios(state.filters[rosterScenariosKey]),
    working = readRosterScenarios(workingRaw);
  if (saved.issue || working.issue) throw Error(saved.issue || working.issue);
  const current = working.collection.scenarios.find(
    (s) => s.id === working.collection.active,
  );
  if (!current)
    throw Error("Select a roster scenario before saving a snapshot.");
  if (isReservedSimulationName(current.name))
    throw Error(
      "‘Live’ and ‘Live roster’ are reserved for the real roster. Choose another name for your simulation.",
    );
  const scenario = rosterScenarioSchema.parse({
    ...current,
    baseLineups: current.baseLineups ?? state.filters.startingLineups ?? "",
    baseRoster: current.baseRoster ?? baseRoster,
  });
  // Compact snapshot: do not duplicate bulky baselines when the parent scenario owns them.
  const snapshotScenario = rosterScenarioSchema.parse({
    ...scenario,
    baseLineups: undefined,
    baseRoster: undefined,
  });
  const snapshot = snapshotSchema.parse({
    slot,
    savedUTC,
    scenario: snapshotScenario,
  });
  const snapshots = [
    ...(saved.collection.snapshots ?? []).filter(
      (s) => s.scenario.id !== scenario.id || s.slot !== slot,
    ),
    snapshot,
  ];
  const replace = (scenarios: RosterScenario[]) =>
    scenarios.some((s) => s.id === scenario.id)
      ? scenarios.map((s) => (s.id === scenario.id ? scenario : s))
      : [...scenarios, scenario];
  const persisted = {
    ...saved.collection,
    active: scenario.id,
    activeSlot: slot,
    scenarios: replace(saved.collection.scenarios),
    snapshots,
  };
  const draft = {
    ...working.collection,
    activeSlot: slot,
    scenarios: replace(working.collection.scenarios),
    snapshots,
  };
  return {
    saved: writeRosterScenarios(state, persisted),
    working: writeRosterScenarios(state, draft),
  };
}

// Loading changes only the working recipe, including exact assignments, both teams' trades and the undo cursor.
export function loadRosterSnapshot(
  state: AppState,
  workingRaw: string,
  id: string,
  slot: RosterSaveSlot,
) {
  const read = readRosterScenarios(workingRaw);
  if (read.issue) throw Error(read.issue);
  const snapshot = read.collection.snapshots?.find(
    (s) => s.scenario.id === id && s.slot === slot,
  );
  if (!snapshot) throw Error("This save slot is empty.");
  const existing = read.collection.scenarios.find((s) => s.id === id);
  return writeRosterScenarios(state, {
    ...read.collection,
    active: id,
    activeSlot: slot,
    scenarios: read.collection.scenarios.map((s) =>
      s.id === id
        ? {
            ...structuredClone(snapshot.scenario),
            baseLineups:
              snapshot.scenario.baseLineups ??
              existing?.baseLineups ??
              state.filters[starterLineupsKey] ??
              "",
            baseRoster: snapshot.scenario.baseRoster ?? existing?.baseRoster,
          }
        : s,
    ),
  });
}

// Clears all hypothetical moves and customized starter assignments from the active scenario, restores baseline live roster state, and deletes the slot checkpoint.
export function clearRosterSlot(
  state: AppState,
  workingRaw: string,
  slot: RosterSaveSlot,
  baseRoster?: RosterScenario["baseRoster"],
) {
  const saved = readRosterScenarios(state.filters[rosterScenariosKey]),
    working = readRosterScenarios(workingRaw);
  if (saved.issue || working.issue) throw Error(saved.issue || working.issue);
  const current = working.collection.scenarios.find(
    (s) => s.id === working.collection.active,
  );
  if (!current) throw Error("Select a roster scenario before clearing a slot.");
  // Revert scenario to an unedited baseline with empty moves and live starting lineups
  const resetScenario: RosterScenario = {
    ...current,
    moves: [],
    cursor: 0,
    baseLineups: state.filters[starterLineupsKey] ?? "",
    baseRoster: current.baseRoster ?? baseRoster,
  };
  // Filter out the checkpoint for this specific scenario and slot from both persisted and working snapshots
  const filterSnapshots = (snapshots?: typeof saved.collection.snapshots) =>
    (snapshots ?? []).filter(
      (s) => !(s.scenario.id === current.id && s.slot === slot),
    );
  // Replace active scenario with the cleaned baseline scenario
  const replace = (scenarios: RosterScenario[]) =>
    scenarios.map((s) => (s.id === current.id ? resetScenario : s));
  const persisted = {
    ...saved.collection,
    activeSlot: slot,
    scenarios: replace(saved.collection.scenarios),
    snapshots: filterSnapshots(saved.collection.snapshots),
  };
  const draft = {
    ...working.collection,
    activeSlot: slot,
    scenarios: replace(working.collection.scenarios),
    snapshots: filterSnapshots(working.collection.snapshots),
  };
  return {
    saved: writeRosterScenarios(state, persisted),
    working: writeRosterScenarios(state, draft),
  };
}

// Explicit deletion removes only that scenario and its slots from saved and working collections.
export function deleteRosterScenario(
  state: AppState,
  workingRaw: string,
  id: string,
) {
  const saved = readRosterScenarios(state.filters[rosterScenariosKey]),
    working = readRosterScenarios(workingRaw);
  if (saved.issue || working.issue) throw Error(saved.issue || working.issue);
  const remove = (collection: ScenarioCollection): ScenarioCollection => ({
    ...collection,
    active: collection.active === id ? "" : collection.active,
    scenarios: collection.scenarios.filter((s) => s.id !== id),
    snapshots: collection.snapshots?.filter((s) => s.scenario.id !== id),
  });
  return {
    saved: writeRosterScenarios(state, remove(saved.collection)),
    working: writeRosterScenarios(state, remove(working.collection)),
  };
}

// Undo/redo moves a cursor; making a new move discards only the abandoned redo branch.
export function appendScenarioMove(
  s: RosterScenario,
  move: ScenarioMove,
): RosterScenario {
  if (s.cursor >= 100)
    throw Error(
      "This simulation has reached its 100-move limit. Create another simulation to continue.",
    );
  return rosterScenarioSchema.parse({
    ...s,
    moves: [...s.moves.slice(0, s.cursor), move],
    cursor: s.cursor + 1,
  });
}

// Legacy moves remain individual steps; only equal non-empty group ids move together.
export function scenarioUndoCursor(s: RosterScenario): number {
  if (!s.cursor) return 0;
  let cursor = s.cursor - 1;
  const group = s.moves[cursor].group;
  while (group && cursor > 0 && s.moves[cursor - 1].group === group) cursor--;
  return cursor;
}

export function scenarioRedoCursor(s: RosterScenario): number {
  if (s.cursor === s.moves.length) return s.cursor;
  let cursor = s.cursor + 1;
  const group = s.moves[s.cursor].group;
  while (group && cursor < s.moves.length && s.moves[cursor].group === group) cursor++;
  return cursor;
}

// Force bypasses price and lineup verdicts, but still requires two real fantasy teams and distinct currently owned players.
export function scenarioTradeErrors(m: Model, draft: Draft) {
  const teams = new Set(m.dataset.tables.ModelTeams.map((t) => str(t.TeamID)));
  const selected = [...draft.give, ...draft.get];
  const errors: string[] = [];
  if (
    !teams.has(draft.teamA) ||
    !teams.has(draft.teamB) ||
    draft.teamA === draft.teamB
  )
    errors.push("Choose two different fantasy teams.");
  if (
    ![draft.give, draft.get].every((ids) => ids.length >= 1 && ids.length <= 5)
  )
    errors.push("Choose one to five players on each side.");
  if (new Set(selected).size !== selected.length)
    errors.push("A player cannot appear twice in the trade.");
  if (
    draft.give.some((id) => m.byId.get(id)?.owner !== draft.teamA) ||
    draft.get.some((id) => m.byId.get(id)?.owner !== draft.teamB)
  )
    errors.push(
      "Trade selections must match current simulated ownership. No players were moved.",
    );
  return errors;
}

// Store an explicitly completed trade without evaluating acceptance or making automatic drops/waiver additions.
export function appendScenarioTrade(
  m: Model,
  scenario: RosterScenario,
  draft: Draft,
) {
  const errors = scenarioTradeErrors(m, draft);
  if (scenario.season !== num(m.dataset.tables.ModelContext[0].Season))
    errors.push(
      "Create a simulation for the current season before forcing a trade.",
    );
  if (errors.length) throw Error(errors.join(" "));
  return appendScenarioMove(scenario, {
    kind: "trade",
    teamA: draft.teamA,
    teamB: draft.teamB,
    give: [...draft.give],
    get: [...draft.get],
  });
}
export const sourceDataset = (m: Model): Dataset =>
  m.simulation?.sourceDataset ?? m.dataset;

// Compare live and simulated lineups with their own ownership/IR state, using the same per-week Expected PPG optimizer.
export function scenarioTeamImpact(
  real: Model,
  projected: Model,
  team: string,
) {
  const before = roster(real, team),
    after = roster(projected, team);
  // Ignore byes and temporary absences on both sides, so an unchanged scenario cannot create a scoring gain.
  const baseline = projected.ignoreTemporaryAbsences
    ? forHypotheticalScoring(real)
    : real;
  // Excluded IR players cannot invalidate potential totals; usable candidates with missing forecasts still block scoring.
  const incomplete = (model: Model, ids: string[]) =>
    ids.some((id) => {
      const p = model.byId.get(id);
      return (
        !p ||
        ((p.expected === null || p.value === null) &&
          model.weeks.some((week) => available(model, p, week)))
      );
    });
  const missing = incomplete(baseline, before) || incomplete(projected, after);
  const weekly = real.weeks.map((week) => ({
    week,
    before: lineup(baseline, before, week, false, false, "expected").expected,
    after: lineup(projected, after, week, false, false, "expected").expected,
  }));
  if (missing || !weekly.length)
    return { before: null, after: null, gain: null };
  const live = weekly.reduce((total, w) => total + w.before, 0) / weekly.length;
  const simulated =
    weekly.reduce((total, w) => total + w.after, 0) / weekly.length;
  return { before: live, after: simulated, gain: simulated - live };
}

// Both visual boards use the existing scoring engines; marked cards retain assigned roles even on a bye.
export function scenarioLineupBoard(
  m: Model,
  team: string,
  week: number,
  mode: "optimized" | "marked",
  raw?: string,
) {
  const owned = roster(m, team);
  const selected =
    mode === "marked" ? directStarterImpact(m, team, owned, [], raw) : null;
  const marked = selected?.weekly.find((w) => w.week === week);
  const best = lineup(m, owned, week, false, false, "expected");
  // Display saved assignments independently of weekly availability: a bye cannot silently bench a chosen starter.
  // Scoring still uses the availability-aware marked result below; edits retain other unavailable starters too.
  const assigned = selected
    ? starterTemplate(
        m,
        selected.marked,
        readStarterLineup(m, team, raw).assignments,
      )
    : best;
  const ids = assigned.ids;
  const slots = assigned.slots;
  const used = new Set(ids.filter(Boolean));
  const counts = new Map<string, number>();
  const roles = slots.map((slot, i) => {
    const ordinal = (counts.get(slot) ?? 0) + 1;
    counts.set(slot, ordinal);
    return { key: `${slot}-${ordinal}`, slot, ordinal, id: ids[i] ?? null };
  });
  const issues = selected
    ? [...selected.errors, ...selected.warnings]
    : owned.some(
          // An excluded IR card has no scoring contribution; missing data for an eligible player remains unavailable.
          (id) =>
            available(m, m.byId.get(id)!, week) &&
            (m.byId.get(id)?.expected == null || m.byId.get(id)?.value == null),
        )
      ? ["Incomplete roster scoring data; optimized score is unavailable."]
      : [];
  return {
    roles,
    ids: ids.filter((id): id is string => !!id),
    reserves: owned
      .filter((id) => !used.has(id))
      .sort(
        (a, b) =>
          m.byId.get(a)!.pos.localeCompare(m.byId.get(b)!.pos) ||
          (m.byId.get(b)!.expected ?? -Infinity) -
            (m.byId.get(a)!.expected ?? -Infinity) ||
          a.localeCompare(b),
      ),
    expected: selected
      ? (marked?.beforeExpected ?? null)
      : issues.length
        ? null
        : best.expected,
    issues,
    markedIds: readStarterLineup(m, team, raw).ids,
  };
}

// This small non-security stamp identifies projected UI caches; full recipe text also participates in analysis identity.
function stamp(text: string) {
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}

// Apply ownership and starter changes after valuation: actuals, forecasts, indices and live replacement pools stay fixed.
export function applyRosterScenario(
  real: Model,
  input?: RosterScenario,
  lineupsRaw?: string,
): Model {
  if (!input) return real;
  const scenario = rosterScenarioSchema.parse(input),
    issues: string[] = [],
    blocking: string[] = [];
  const m: Model = {
    // Ordinary hypotheticals retain their existing policy; saved live-chain prerequisites keep their scheduled-week assumptions.
    ...(scenario.retainLiveAvailability
      ? { ...real, ignoreByeWeeks: false, ignoreTemporaryAbsences: false }
      : forHypotheticalScoring(real)),
    players: real.players.map((p) => ({ ...p, raw: { ...p.raw } })),
    dataset: { ...real.dataset, tables: { ...real.dataset.tables } },
  };
  m.byId = new Map(m.players.map((p) => [p.id, p]));
  const teams = new Set(
    real.dataset.tables.ModelTeams.map((t) => str(t.TeamID)),
  );
  // Restore the saved ownership baseline before replaying moves, so a fresh import cannot silently change a saved roster point.
  if (
    scenario.baseRoster &&
    scenario.season === num(real.dataset.tables.ModelContext[0].Season)
  ) {
    const baseline = new Map(
      scenario.baseRoster.map(([id, owner, slot]) => [id, { owner, slot }]),
    );
    for (const [id, entry] of baseline) {
      if (!m.byId.has(id) || !teams.has(entry.owner))
        issues.push(
          `Saved roster player ${id} or team is missing from the current import; the snapshot cannot be fully restored.`,
        );
    }
    for (const player of m.players) {
      const entry = baseline.get(player.id);
      player.owner = entry && teams.has(entry.owner) ? entry.owner : "0";
      player.slot = entry?.slot ?? 20;
      player.raw.OnTeamID = player.owner;
    }
    m.dataset.tables.ModelRosters = m.players
      .filter((p) => p.owner !== "0")
      .map((p) => ({ TeamID: p.owner, PlayerID: p.id, LineupSlotID: p.slot }));
  }
  let plans = scenario.baseLineups ?? lineupsRaw ?? "";
  if (scenario.season !== num(real.dataset.tables.ModelContext[0].Season)) {
    issues.push(
      "This simulation belongs to a different season. Its moves were not applied.",
    );
    blocking.push(issues[issues.length - 1]);
  }
  else
    for (const [i, move] of scenario.moves
      .slice(0, scenario.cursor)
      .entries()) {
      if (move.kind === "move") {
        const p = m.byId.get(move.player);
        if (!p || (move.to !== "0" && !teams.has(move.to))) {
          issues.push(`Move ${i + 1}: player or destination no longer exists.`);
          blocking.push(issues[issues.length - 1]);
          continue;
        }
        if (p.owner === move.to) continue;
        if (p.owner !== move.from) {
          issues.push(
            `Move ${i + 1}: ${p.name} changed ownership in the latest import. Move skipped; review it.`,
          );
          blocking.push(issues[issues.length - 1]);
          continue;
        }
        // Intermediate plans can be illegal, but cutting a protected player must remain an explicit warning.
        if (move.to === "0" && !p.droppable)
          issues.push(
            `Move ${i + 1}: ${p.name} is undroppable; this cut is hypothetical and cannot be executed as shown.`,
          );
        p.owner = move.to;
        p.slot = 20;
        p.raw.OnTeamID = move.to;
        if (move.from !== "0") {
          try {
            plans = dropDepartedStarters(m, move.from, plans) ?? plans;
          } catch (error) {
            issues.push(`Move ${i + 1}: ${error instanceof Error ? error.message : "Review starter assignments."}`);
            blocking.push(issues[issues.length - 1]);
          }
        }
      } else if (move.kind === "trade") {
        // A fully reflected refreshed trade is idempotent; conflicting/partial ownership skips the whole exchange.
        const completed = !scenarioTradeErrors(m, {
          ...move,
          teamA: move.teamB,
          teamB: move.teamA,
        }).length;
        const invalid = scenarioTradeErrors(m, move);
        if (!completed && invalid.length) {
          issues.push(`Trade ${i + 1}: ${invalid.join(" ")}`);
          blocking.push(issues[issues.length - 1]);
          continue;
        }
        if (!completed) {
          for (const [ids, destination] of [
            [move.give, move.teamB],
            [move.get, move.teamA],
          ] as const)
            for (const id of ids) {
              const player = m.byId.get(id)!;
              player.owner = destination;
              player.raw.OnTeamID = destination;
              player.slot = 20;
            }
        }
        // New arrivals stay on the bench. Illegal intermediate roster sizes are reported below, never silently repaired.
        for (const team of [move.teamA, move.teamB]) {
          try {
            plans = dropDepartedStarters(m, team, plans) ?? plans;
          } catch (error) {
            issues.push(
              `Trade ${i + 1}: ${error instanceof Error ? error.message : "Review starter assignments."}`,
            );
          }
        }
      } else {
        try {
          plans = saveStarterLineup(
            m,
            move.team,
            move.ids,
            plans,
            move.assignments,
          );
        } catch (error) {
          issues.push(
            `Lineup ${i + 1}: ${error instanceof Error ? error.message : "Invalid starters"}`,
          );
          blocking.push(issues[issues.length - 1]);
        }
      }
    }
  // Rebuild only projected ownership/roster rows; the real tables and recorded evidence remain untouched.
  m.dataset.tables.ModelPlayers = m.players.map((p) => p.raw);
  m.dataset.tables.ModelRosters = m.players
    .filter((p) => p.owner !== "0")
    .map((p) => ({
      TeamID: p.owner,
      PlayerID: p.id,
      LineupSlotID: p.slot ?? null,
    }));
  const structuredIssues: RosterSimulationIssue[] = [];
  const ctx = m.dataset.tables.ModelContext[0];
  const cap = capacity(m);
  const irSlot = 21;
  for (const team of teams) {
    const ids = roster(m, team),
      excess = rosterExcess(m, ids);
    if (excess > 0) {
      const teamName =
        str(
          real.dataset.tables.ModelTeams.find((t) => str(t.TeamID) === team)
            ?.TeamName,
        ) || team;
      const irSet = new Set(irAssignments(m, ids));
      const activeIds = ids.filter((id) => !irSet.has(id));
      const legal = makeLegal(m, ids);
      const suggestedDrop = legal.drops[0]
        ? m.byId.get(legal.drops[0])
        : undefined;

      let foundSpecific = false;

      // 1. Capacity issue
      const capExcess = Math.max(0, activeIds.length - cap);
      if (capExcess > 0) {
        foundSpecific = true;
        const involved = activeIds
          .map((id) => m.byId.get(id))
          .filter((p): p is Player => !!p)
          .sort(
            (a, b) =>
              (a.blendedExpected ?? 0) - (b.blendedExpected ?? 0) ||
              (a.index ?? Infinity) - (b.index ?? Infinity) ||
              cmpId(a.id, b.id),
          );
        const issue: RosterSimulationIssue = {
          team,
          teamName,
          rule: "capacity",
          ruleDescription: "roster over capacity",
          countOver: capExcess,
          activeCount: activeIds.length,
          capacity: cap,
          playersInvolved: involved.slice(0, capExcess),
          suggestedDrop,
          message: `In your simulation ‘${scenario.name}’, ${teamName} has ${activeIds.length} active players but room for ${cap}. Suggested drop: ${suggestedDrop ? `${suggestedDrop.name} (${suggestedDrop.pos})` : "a bench player"}. Analysis that involves this team is conditional until it's fixed.`,
        };
        structuredIssues.push(issue);
        issues.push(
          `${teamName} has an unresolved roster/position limit (${excess}): roster over capacity by ${capExcess}.`,
        );
      }

      // 2. Position limit issues
      for (const pos of positions) {
        const fieldName = posLimitField[pos];
        const lim = fieldName ? num(ctx[fieldName]) : 0;
        if (lim > 0) {
          const posActive = activeIds
            .map((id) => m.byId.get(id))
            .filter((p): p is Player => !!p && p.pos === pos);
          if (posActive.length > lim) {
            foundSpecific = true;
            const countOver = posActive.length - lim;
            posActive.sort(
              (a, b) =>
                (a.blendedExpected ?? 0) - (b.blendedExpected ?? 0) ||
                (a.index ?? Infinity) - (b.index ?? Infinity) ||
                cmpId(a.id, b.id),
            );
            const issue: RosterSimulationIssue = {
              team,
              teamName,
              rule: "position_limit",
              ruleDescription: `too many ${pos}s`,
              countOver,
              activeCount: activeIds.length,
              capacity: cap,
              position: pos,
              positionLimit: lim,
              playersInvolved: posActive.slice(0, countOver),
              suggestedDrop,
              message: `In your simulation ‘${scenario.name}’, ${teamName} has ${posActive.length} ${pos}s but the position limit is ${lim}. Suggested drop: ${suggestedDrop ? `${suggestedDrop.name} (${suggestedDrop.pos})` : `a ${pos}`}. Analysis that involves this team is conditional until it's fixed.`,
            };
            structuredIssues.push(issue);
            issues.push(
              `${teamName} has an unresolved roster/position limit (${excess}): too many ${pos}s (${posActive.length} vs limit ${lim}).`,
            );
          }
        }
      }

      // 3. IR-ineligible players in IR slot
      const irIneligible = ids
        .map((id) => m.byId.get(id))
        .filter(
          (p): p is Player => !!p && p.slot === irSlot && !p.irEligible,
        );
      if (irIneligible.length > 0) {
        foundSpecific = true;
        const issue: RosterSimulationIssue = {
          team,
          teamName,
          rule: "ir_ineligible",
          ruleDescription: "ineligible player in IR",
          countOver: irIneligible.length,
          activeCount: activeIds.length,
          capacity: cap,
          playersInvolved: irIneligible,
          suggestedDrop,
          message: `In your simulation ‘${scenario.name}’, ${teamName} has ${irIneligible.map((p) => p.name).join(", ")} in an IR slot who is no longer IR-eligible. Suggested drop: ${suggestedDrop ? `${suggestedDrop.name} (${suggestedDrop.pos})` : "a bench player"}. Analysis that involves this team is conditional until it's fixed.`,
        };
        structuredIssues.push(issue);
        issues.push(
          `${teamName} has an unresolved roster/position limit (${excess}): ineligible player in IR slot.`,
        );
      }

      if (!foundSpecific) {
        const issue: RosterSimulationIssue = {
          team,
          teamName,
          rule: "capacity",
          ruleDescription: "roster limit",
          countOver: excess,
          activeCount: activeIds.length,
          capacity: cap,
          playersInvolved: [],
          suggestedDrop,
          message: `In your simulation ‘${scenario.name}’, ${teamName} has an unresolved roster/position limit (${excess}). Analysis that involves this team is conditional until it's fixed.`,
        };
        structuredIssues.push(issue);
        issues.push(
          `${teamName} has an unresolved roster/position limit (${excess}).`,
        );
      }
    }
  }
  const signature = JSON.stringify(scenario);
  // Stay within the existing hash-field limit even for an unusually long imported source identifier.
  m.dataset.hash =
    real.dataset.hash.slice(0, 84) +
    ":s:" +
    stamp(real.dataset.hash + signature);
  m.analysisVersion += ":hypothetical-potential-2:simulation:" + signature;
  m.simulation = {
    blocking,
    scenario,
    // Nested chain previews must keep the true imported source, rather than treating projected ownership as a new import.
    sourceDataset: real.simulation?.sourceDataset ?? real.dataset,
    issues,
    structuredIssues,
    lineupsRaw: plans,
    rebased: scenario.sourceHash !== real.dataset.hash,
  };
  return m;
}

// One explicit My team selection drives your roster and outgoing side; browsing opponents never calls this helper.
export function selectMyTeam(
  state: AppState,
  dataset: Dataset,
  team: string,
): AppState {
  if (!dataset.tables.ModelTeams.some((t) => str(t.TeamID) === team))
    return state;
  const teamB =
    state.draft.teamB !== team
      ? state.draft.teamB
      : str(
          dataset.tables.ModelTeams.find((t) => str(t.TeamID) !== team)?.TeamID,
        );
  return {
    ...state,
    preferredTeam: team,
    draft: {
      ...state.draft,
      teamA: team,
      teamB,
      give: state.draft.teamA === team ? state.draft.give : [],
      get: state.draft.teamB === teamB ? state.draft.get : [],
    },
  };
}
