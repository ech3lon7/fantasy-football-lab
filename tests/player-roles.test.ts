import { beforeAll, describe, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import type { Dataset } from "../src/domain/contracts";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { playerRoles, roleLabel, roleText, type PlayerRoles } from "../src/domain/player-roles";
import { mppgOf, playerVerdicts, setLineup, startCheck, type CheckData } from "../src/domain/start-check";
import type { NflverseData } from "../src/storage/nflverse-data";

const NOW = Date.parse("2026-11-12T12:00:00Z");
let source: Dataset;
beforeAll(async () => { source = await swapFinderFixture(20); });

// A small team, so only the players a case names play for it.
type Work = Record<number, Record<number, number>>;
function setup(pos: string, work: Work, options: { out?: number[]; chart?: number[]; season?: number; noUsage?: boolean } = {}) {
  const d = structuredClone(source), ids = Object.keys(work).map(Number);
  const people = d.tables.ModelPlayers.filter((p) => p.Position === pos).slice(0, ids.length);
  expect(people.length).toBe(ids.length);
  const idOf = new Map(ids.map((key, i) => [key, String(people[i].PlayerID)]));
  people.forEach((p, i) => { p.NFLTeam = "TST"; p.InjuryStatus = options.out?.includes(ids[i]) ? "OUT" : "ACTIVE"; });
  const m = evaluate(d, d.settings), week = m.current;
  // A synthetic model has few fields a role needs, so the team and status are set on the players themselves.
  for (const key of ids) Object.assign(m.byId.get(idOf.get(key)!)!, { nfl: "TST", out: !!options.out?.includes(key) });
  const usage = ids.flatMap((key) => Object.entries(work[key]).map(([ago, carries]) => ({
    gsis: `g${key}`, week: week - Number(ago), team: "TST", opp: "OPP", targets: 0, carries, receptions: 0, snapPct: null,
  })));
  const data = {
    manifest: { season: options.season ?? Number(d.tables.ModelContext[0].Season) },
    players: ids.map((key) => ({ espn: idOf.get(key)!, gsis: `g${key}`, pfr: null, name: `P${key}`, pos, team: "TST" })),
    usage: options.noUsage ? null : usage,
    depth: { asOf: "", rows: (options.chart ?? []).map((key, i) => ({ team: "TST", pos, rank: i + 1, espn: idOf.get(key)!, gsis: `g${key}`, name: "" })) },
  } as unknown as NflverseData;
  const roles = playerRoles(data, m);
  return { m, roles, label: (key: number) => roleLabel(roles, m, m.byId.get(idOf.get(key)!)!), role: (key: number) => roles!.get(idOf.get(key)!)! };
}
const four = (n: number) => ({ 1: n, 2: n, 3: n, 4: n });

describe("role labels", () => {
  it("calls a lead back RB and splits the work at 30%", () => {
    const lead = setup("RB", { 1: four(71), 2: four(29) }), split = setup("RB", { 1: four(70), 2: four(30) });
    expect([lead.label(1), lead.label(2)]).toEqual(["RB", "RB backup"]);
    expect([split.label(1), split.label(2)]).toEqual(["RB 1", "RB 2"]);
  });
  it("always numbers the first tight end and every receiver", () => {
    const te = setup("TE", { 1: four(8), 2: four(1) }), wr = setup("WR", { 1: four(9), 2: four(5), 3: four(3) });
    expect([te.label(1), te.label(2)]).toEqual(["TE 1", "TE backup"]);
    expect([1, 2, 3].map(wr.label)).toEqual(["WR 1", "WR 2", "WR 3"]);
  });
  it("does not call a fill-in a split back", () => {
    const x = setup("RB", { 1: { 1: 18, 2: 18 }, 2: { 1: 2, 2: 2, 3: 20, 4: 20 } });
    expect([x.label(1), x.label(2)]).toEqual(["RB", "RB backup"]);
    expect(roleText(x.role(2))).toMatch(/^RB backup: 10% of TST's RB work when .+ plays$/);
  });
  it("lets the depth chart settle a close call only", () => {
    const close = { 1: four(9), 2: four(8), 3: four(3) }, clear = { 1: four(9), 2: four(4), 3: four(3) };
    expect(setup("WR", close, { chart: [2, 1, 3] }).label(1)).toBe("WR 2");
    expect(setup("WR", clear, { chart: [2, 1, 3] }).label(1)).toBe("WR 1");
    expect(setup("WR", close).label(1)).toBe("WR 1");
  });
  it("moves everyone up when a player is out", () => {
    const x = setup("WR", { 1: four(9), 2: four(5), 3: four(3) }, { out: [1] });
    expect([1, 2, 3].map(x.label)).toEqual(["WR", "WR 1", "WR 2"]);
    expect(roleText(x.role(2))).toMatch(/ while .+ is out$/);
    // The chart had the missing player first in a close call, so the text still names him.
    const close = setup("WR", { 1: four(9), 2: four(8) }, { out: [2], chart: [2, 1] });
    expect(close.label(1)).toBe("WR 1");
    expect(roleText(close.role(1))).toMatch(/ while .+ is out$/);
  });
  it("uses only the team's last four games before this week", () => {
    const x = setup("RB", { 1: { ...four(20), 5: 0, 0: 0 }, 2: { ...four(2), 5: 90, 0: 90 } });
    expect([x.label(1), x.label(2)]).toEqual(["RB", "RB backup"]);
  });
  it("marks an active player with no recent game, and shows plain positions without usable data", () => {
    const x = setup("RB", { 1: four(20), 2: { 6: 5 } });
    expect(x.label(2)).toBe("RB ?");
    for (const bad of [setup("RB", { 1: four(20) }, { noUsage: true }), setup("RB", { 1: four(20) }, { season: 2020 })]) {
      expect(bad.roles).toBeNull();
      expect(bad.label(1)).toBe("RB");
    }
  });
});

describe("role advice", () => {
  const role = (p: Player, label: string, order: number) => [p.id, { label, pos: p.pos, nfl: "TST", order, split: / [12]$/.test(label) && p.pos !== "WR", share: 0.3, when: null, without: null }] as const;
  const check = (roles: PlayerRoles): CheckData => ({ fundamentals: null, weather: null, roles });
  let m: Model, starter: Player, bench: Player;
  // The weaker RB starter and the best RB on the bench are 0.2 apart in this league.
  beforeAll(() => {
    const d = structuredClone(source);
    // Free agents are left out here, so the only better option can be on the bench.
    d.tables.ModelPlayers = d.tables.ModelPlayers.filter((p) => p.OnTeamID !== 0);
    m = evaluate(d, d.settings);
    const rows = setLineup(m, "1", undefined).rows, started = new Set(rows.map((r) => r.player?.id));
    starter = rows.filter((r) => r.slot === "RB").map((r) => r.player!).sort((a, b) => mppgOf(m, a).value! - mppgOf(m, b).value!)[0];
    bench = m.players.filter((p) => p.owner === "1" && p.pos === "RB" && !started.has(p.id)).sort((a, b) => mppgOf(m, b).value! - mppgOf(m, a).value!)[0];
  });
  const slotOf = (data: CheckData) => startCheck(m, data, "1", setLineup(m, "1", undefined).slots, NOW).slots.find((s) => s.playerId === starter.id)!;

  it("checks an RB 2 in an RB spot only when a stronger role is close on the bench", () => {
    const slot = slotOf(check(new Map([role(starter, "RB 2", 2), role(bench, "RB", 1)])));
    expect(slot.verdict).toBe("check");
    expect(slot.swap).toBeNull();
    expect(slot.reasons[0].text).toBe(`RB 2 in TST's split, better as a flex. ${bench.name} leads TST's backfield and is at ${mppgOf(m, bench).value!.toFixed(1)}.`);
    expect(slotOf(check(new Map([role(starter, "RB 2", 2), role(bench, "RB 2", 2)]))).verdict).toBe("ok");
    expect(slotOf(check(new Map([role(starter, "RB 1", 1), role(bench, "RB", 1)]))).verdict).toBe("ok");
    expect(slotOf({ fundamentals: null, weather: null }).verdict).toBe("ok");
  });
  it("words a pickup by his role and changes nothing without one", () => {
    const m = evaluate(source, source.settings);
    const adds = m.players.filter((p) => p.owner === "0").map((p) => ({ p, v: playerVerdicts(m, { fundamentals: null, weather: null }, "1", undefined, p.id, NOW)! }));
    const add = adds.find((x) => x.p.pos === "RB" && x.v.roster.word === "Yes, for depth" && x.v.start.tone === "bad")!.p;
    const verdict = (label: string, order: number) => playerVerdicts(m, check(new Map([role(add, label, order)])), "1", undefined, add.id, NOW)!;
    expect(verdict("RB 2", 2).roster).toMatchObject({ word: "Yes, as a flex", chip: "Pick up, as a flex", tone: "good" });
    expect(verdict("RB 2", 2).roster.short).toMatch(/^RB 2: 30% of TST's RB work\. Better than /);
    expect(verdict("RB backup", 2).roster).toMatchObject({ word: "No", chip: "Small role", tone: "bad" });
    expect(verdict("RB", 1).roster.word).toBe("Yes, for depth");
    expect(verdict("RB 2", 2).start).toEqual(verdict("RB", 1).start);
  });
});
