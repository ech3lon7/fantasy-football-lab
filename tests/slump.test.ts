import { beforeAll, describe, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import type { Dataset } from "../src/domain/contracts";
import { optimizeLineup } from "../src/domain/lineup-optimizer";
import { weeklyLineup } from "../src/domain/lineups";
import { calculateMppg } from "../src/domain/mppg";
import { isTossUp, slumpFrom, slumpOf, slumpText } from "../src/domain/slump";
import { playerVerdicts, startCheck, type CheckData } from "../src/domain/start-check";
import { evaluate, type Model } from "../src/domain/valuation";
import { formationLineup } from "../src/domain/view/formation";
import { thingsToKnow } from "../src/domain/view/things-to-know";
import { versusBoard } from "../src/domain/view/versus";

// Rashad Vance (2) starts at RB2 on 11.4; Marquise Dunn (10) is on the bench at 11.2. The three WR starters are at 12.0, so the two
// compete for one spot. There are no free agents.
const NOW = Date.parse("2026-11-12T12:00:00Z");
const NONE: CheckData = { fundamentals: null, weather: null };
const COLD = [40, 5, 5, 5, 5, 5, 5, 5, 5];
let source: Dataset;
const WRS = [4, 5, 7];
beforeAll(async () => { source = await swapFinderFixture(20); });

const at = (points: number) => ({ Current_Week_Projection: points, ESPN_Projected_PPG: points, ActualPoints: points * 9, Actual_PPG: points, Last3_PPG: points });
function model(cold: number[], change: Record<number, Record<string, unknown>> = {}): Model {
  const d = structuredClone(source);
  const receivers = Object.fromEntries(WRS.map((id) => [id, at(12)]));
  d.tables.ModelPlayers = d.tables.ModelPlayers.filter((p) => p.OnTeamID !== 0).map((p) => ({ ...p, ...receivers[Number(p.PlayerID)], ...change[Number(p.PlayerID)] }) as typeof p);
  for (const id of cold) d.tables.ModelHistory.filter((h) => h.PlayerID === id).sort((a, b) => Number(a.Week) - Number(b.Week)).forEach((h, i) => { h.Points = COLD[i]; });
  return evaluate(d, d.settings);
}
const lineupOf = (m: Model) => formationLineup(m, "1").lineup;
const best = (m: Model, pins: string[] = []) => optimizeLineup(m, "1", { current: lineupOf(m), pins });
const running = (m: Model, pins: string[] = []) => best(m, pins).slots.filter((s) => s.slot === "RB").map((s) => s.playerId);
const mppg = (m: Model, id: string) => calculateMppg(m, m.byId.get(id)!).value;

describe("who is in a slump", () => {
  it("needs 7 of the last 8 games below his average then, and 30% less in total", () => {
    // Sam LaPorta after Week 15 of 2026, and a week before the flag came on.
    const laporta = [9.8, 17.2, 7.4, 22.4, 19.8, 2.8, 6.5, 7.2, 2.6, 9.2, 14.4, 5.3, 5.8, 6.3];
    expect(slumpFrom(laporta)).toMatchObject({ low: 7, good: 0 });
    expect(slumpText(slumpFrom(laporta)!)).toBe("Below his average in 7 of his last 8 games. 7.2 points a game, 36% under. Two good games clear this");
    expect(slumpFrom(laporta.slice(0, 12))).toBeNull();
    // Eight games are not enough: the first has no average to be set against.
    expect(slumpFrom(COLD.slice(0, 8))).toBeNull();
    expect(slumpFrom(COLD)).toMatchObject({ low: 8 });
    // Low every week, but only slightly.
    expect(slumpFrom([12, 11, 11, 11, 11, 11, 11, 11, 11])).toBeNull();
  });
  it("lasts until he has two good games, in a row or not", () => {
    expect(slumpFrom([...COLD, 30])).toMatchObject({ good: 1 });
    expect(slumpText(slumpFrom([...COLD, 30])!)).toMatch(/One more good game clears this$/);
    expect(slumpFrom([...COLD, 30, 1])).toMatchObject({ good: 1 });
    expect(slumpFrom([...COLD, 30, 1, 30])).toBeNull();
    expect(slumpFrom([...COLD, 30, 30])).toBeNull();
  });
  it("reads this season's played games and leaves MPPG and Expected PPG alone", () => {
    const before = model([]), m = model([2, 8]);
    expect(slumpOf(before, before.byId.get("2")!)).toBeNull();
    expect(slumpOf(m, m.byId.get("2")!)).toMatchObject({ low: 8 });
    // Kickers are never flagged.
    expect(m.byId.get("8")!.pos).toBe("K");
    expect(slumpOf(m, m.byId.get("8")!)).toBeNull();
    expect(mppg(m, "2")).toBe(mppg(before, "2"));
    expect(m.byId.get("2")!.blendedExpected).toBe(before.byId.get("2")!.blendedExpected);
    // A game he didn't play and a game from another season don't count.
    const d = structuredClone(m.dataset), rows = d.tables.ModelHistory.filter((h) => h.PlayerID === 2);
    rows[4].Games = 0;
    expect(slumpOf(evaluate(d, d.settings), m.byId.get("2")!)).toBeNull();
  });
});

describe("what a slump does", () => {
  it("starts the unflagged player 2.0 or less behind, unless the flagged one is pinned", () => {
    expect(running(model([]))).toEqual(["3", "2"]);
    const m = model([2]), slots = weeklyLineup(m, "1").slots.filter((s) => s.slot === "RB").map((s) => s.playerId);
    expect(running(m)).toEqual(["3", "10"]);
    expect(slots).toEqual(["3", "10"]);
    expect(running(m, ["2"])).toEqual(["3", "2"]);
    expect(running(model([2], { 10: at(9.4) }))).toEqual(["3", "10"]);
    expect(running(model([2], { 10: at(9.3) }))).toEqual(["3", "2"]);
    // Two flagged players go by MPPG.
    expect(running(model([2, 10]))).toEqual(["3", "2"]);
  });
  it("tells you to change the starter, says why, and never counts it as points gained", () => {
    const m = model([2]), check = startCheck(m, NONE, "1", lineupOf(m), NOW), slot = check.slots.find((s) => s.playerId === "2")!;
    expect(slot).toMatchObject({ verdict: "swap", swap: { id: "10", gain: -0.2, source: "bench", slump: true } });
    expect(slot.reasons[0]).toEqual({ who: "Vance", text: "In a slump: below his average in 8 of his last 8 games." });
    expect(check.gain).toBe(0);
    expect(check.headline).toBe("Rashad Vance is in a slump. Start Marquise Dunn instead.");
    // Nobody close: he keeps the spot and is marked.
    const alone = model([2], { 10: at(5) }), kept = startCheck(alone, NONE, "1", lineupOf(alone), NOW).slots.find((s) => s.playerId === "2")!;
    expect(kept).toMatchObject({ verdict: "check", swap: null, reasons: [{ who: null, text: "In a slump: below his average in 8 of his last 8 games." }] });
  });
  it("only suggests a flagged bench player who is more than 2.0 better", () => {
    const swap = (points: number, cold: number[]) => { const m = model(cold, { 10: at(points) }); return startCheck(m, NONE, "1", lineupOf(m), NOW).flagged.map((s) => [s.label, s.swap?.id]); };
    expect(swap(13.4, [])).toEqual([["RB2", "10"]]);
    expect(swap(13.4, [10])).toEqual([]);
    expect(swap(13.5, [10])).toEqual([["RB2", "10"]]);
  });
  it("keeps a flagged starter who still makes the best lineup at another spot", () => {
    const m = model([2], { [WRS[2]]: at(9.3) }), slot = startCheck(m, NONE, "1", lineupOf(m), NOW).slots.find((s) => s.playerId === "2")!;
    expect(best(m).slots.find((s) => s.slot === "FLEX")!.playerId).toBe("2");
    expect(slot).toMatchObject({ verdict: "check", swap: null });
  });
  it("answers on both cards, and gives the slump line in place of the nightly one", () => {
    const m = model([2]), start = (id: string) => playerVerdicts(m, NONE, "1", undefined, id, NOW)!.start;
    expect(start("2")).toEqual({ tone: "bad", word: "No", text: "In a slump, and Marquise Dunn is close at 11.2." });
    expect(start("10")).toMatchObject({ tone: "good", word: "Yes" });
    const lines = thingsToKnow(m, NONE, "2");
    expect(lines[0]).toMatchObject({ key: "slump", tone: "bad", title: "In a slump" });
  });
  it("lists him behind the others in Versus and never names him over them", () => {
    const m = model([2]), board = versusBoard(m, null, ["2", "10"])!;
    expect(board.players.map((p) => [p.id, !!p.slump])).toEqual([["10", false], ["2", true]]);
    expect(board.beat).toBe("10");
    expect(board.banner).toEqual({ kind: "start", title: "Start Dunn", why: "MPPG has Vance ahead by 0.2, but he's in a slump." });
    const third = versusBoard(m, null, ["2", "10", "3"])!.banner;
    expect(third.why).not.toContain("Vance ahead");
  });
});

describe("toss-ups", () => {
  it("are unflagged players less than 1.0 apart who can fill the same spot", () => {
    const m = model([]), p = (id: string) => m.byId.get(id)!;
    expect(isTossUp(m, { player: p("2"), value: 11.4 }, { player: p("10"), value: 10.5 })).toBe(true);
    expect(isTossUp(m, { player: p("2"), value: 11.4 }, { player: p("10"), value: 10.4 })).toBe(false);
    expect(isTossUp(m, { player: p("2"), value: 11.4 }, { player: p("1"), value: 11.4 })).toBe(false);
    expect(isTossUp(m, { player: p("8"), value: 8 }, { player: p("8"), value: 8 })).toBe(false);
    const cold = model([2]);
    expect(isTossUp(cold, { player: cold.byId.get("2")!, value: 11.4 }, { player: cold.byId.get("10")!, value: 11.2 })).toBe(false);
  });
  it("name nobody in Versus or on the cards, and show under the starter without a warning", () => {
    const m = model([]), banner = versusBoard(m, null, ["2", "10"])!.banner;
    expect(banner.title).toBe("Toss-up");
    expect(banner.why).toBe("MPPG has Vance and Dunn within 0.2. Leads this small are right about 52 times in 100. No fundamentals this week.");
    expect(playerVerdicts(m, NONE, "1", undefined, "2", NOW)!.start).toEqual({ tone: "none", word: "Toss-up", text: "11.4, against Marquise Dunn at 11.2. Too close to call." });
    const check = startCheck(m, NONE, "1", lineupOf(m), NOW);
    expect(check.slots.find((s) => s.playerId === "2")).toMatchObject({ verdict: "ok", tossUps: [{ id: "10", short: "Dunn", mppg: 11.2 }] });
    expect(check.headline).toBe("No warnings.");
  });
});
