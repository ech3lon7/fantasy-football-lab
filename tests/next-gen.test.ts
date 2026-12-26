import { expect, it } from "vitest";
import { nextGenLine, nextGenStats, type NextGenStats } from "../src/domain/view/next-gen";
import type { Model, Player } from "../src/domain/valuation";
import type { NflverseData } from "../src/storage/nflverse-data";

type Spec = [id: string, pos: string, owner: string, stats?: NextGenStats];
function league(specs: Spec[]) {
  const players = specs.map(([id, pos, owner]) => ({ id, pos, owner, name: id }) as unknown as Player);
  const m = { players, byId: new Map(players.map((p) => [p.id, p])) } as unknown as Model;
  const stats = new Map(specs.flatMap(([id, , , s]) => (s ? [[id, s] as const] : [])));
  return (id: string) => nextGenLine(m, m.byId.get(id)!, stats);
}
const wr = (id: string, depth: number, yacx: number, owner = "1", xyac = 4): Spec => [id, "WR", owner, { receiving: { depth, xyac, yacx } }];
const rb = (id: string, ypc: number, ryoe: number): Spec => [id, "RB", "1", { rushing: { ypc, ryoe } }];
const qb = (id: string, cpoe: number, ttt: number, depth = 8): Spec => [id, "QB", "1", { passing: { depth, cpoe, ttt } }];

it("reads each player's season totals and never treats a missing number as zero", () => {
  const file = { version: 1, season: 2026, week: 16, runUTC: "", credit: "",
    receiving: [{ gsis: "a", depth: 0, xyac: 4, yacx: 0 }, { gsis: "b", depth: null, xyac: 4, yacx: 1 }], rushing: [{ gsis: "a", ypc: 5, ryoe: 1 }], passing: [{ gsis: "x", depth: 8, cpoe: 1, ttt: 3 }] };
  const data = { nextGen: file, players: [{ espn: "1", gsis: "a" }, { espn: "2", gsis: "b" }] } as unknown as NflverseData;
  expect([...nextGenStats(data, 2026)!]).toEqual([["1", { receiving: { depth: 0, xyac: 4, yacx: 0 }, rushing: { ypc: 5, ryoe: 1 } }]]);
  expect(nextGenStats(data, 2025)).toBeNull();
  expect(nextGenStats({ ...data, nextGen: undefined }, 2026)).toBeNull();
  expect(nextGenStats(null, 2026)).toBeNull();
});

it("says how a receiver is used and what he adds after the catch", () => {
  const line = league([wr("a", 14, 3), wr("b", 12, 2), wr("c", 10, 1.5), wr("d", 9, 1), wr("e", 7, 0.5), wr("f", 5, 0.2), ["none", "WR", "1"]]);
  expect(line("a")).toMatchObject({ text: "Deep target, extra yards after catch", tone: "good" });
  expect(line("c")).toMatchObject({ text: "Average after the catch", tone: "middle" });
  expect(line("f")).toMatchObject({ text: "Short target, little extra after catch", tone: "low" });
  expect(line("a")!.spoken).toBe("Next Gen Stats this season: Deep target, extra yards after catch. Targets 14.0 yards downfield and 3.0 yards after the catch over expected, 1st of 6 WRs on teams in your league.");
  expect(line("none")).toBeNull();
});

it("never calls a receiver under expected average, and counts a free agent among the league's players", () => {
  const line = league([wr("a", 10, -0.1, "0"), wr("b", 10, 1), wr("c", 10, -1), wr("d", 10, -2), wr("e", 10, -3), wr("f", 10, -4), wr("free", 10, 5, "0")]);
  expect(line("a")).toMatchObject({ tone: "low" });
  expect(line("a")!.spoken).toContain("2nd of 6 WRs");
});

it("matches a back's colour to the words over and under", () => {
  const line = league([rb("a", 5, 1.1), rb("b", 4.8, 0.8), rb("c", 4.5, 0.3), rb("d", 4.2, 0.04), rb("e", 4.1, -0.1), rb("f", 4, -0.3)]);
  expect(line("a")).toMatchObject({ text: "1.1 yards a carry over expected", tone: "good" });
  expect(line("c")).toMatchObject({ text: "0.3 yards a carry over expected", tone: "middle" });
  expect(line("d")).toMatchObject({ text: "As many yards a carry as expected", tone: "middle" });
  expect(line("e")).toMatchObject({ text: "0.1 yards a carry under expected", tone: "low" });
});

it("calls a quarterback within a point of expected average, whatever his rank", () => {
  const line = league([qb("a", 6, 3.3), qb("b", 3, 3.1), qb("c", 0.9, 3), qb("d", 0.2, 2.9), qb("e", -0.5, 2.7), qb("f", -3, 2.6)]);
  expect(line("a")!.text).toBe("Accurate, holds the ball");
  expect(line("d")!.text).toBe("Average accuracy");
  expect(line("e")).toMatchObject({ text: "Average accuracy, throws quickly", tone: "middle" });
  expect(line("f")).toMatchObject({ text: "Inaccurate, throws quickly", tone: "low" });
});

it("shows nothing for other positions or with too few players to judge against", () => {
  const five = [rb("a", 5, 1), rb("b", 5, 0.8), rb("c", 4, 0.1), rb("d", 4, -0.1), rb("e", 4, -0.2)];
  expect(league(five)("a")).toBeNull();
  expect(league([...five, ["k", "K", "1", { rushing: { ypc: 5, ryoe: 1 } }], rb("f", 4, -1)])("k")).toBeNull();
});

it("places every shape to scale", () => {
  const line = league([wr("a", 14, 1.5), wr("b", 6, -1), wr("c", 10, 1), wr("d", 9, 1), wr("e", 7, 0.5), wr("deep", 24, 3, "1", 6),
    rb("over", 5, 1), rb("under", 4, -0.5), rb("h", 5, 0.4), rb("i", 4, 0.1), rb("j", 4, -0.2), rb("long", 7, 1),
    qb("q", 2, 3), qb("r", 1, 3), qb("s", 0, 3), qb("t", -1, 3), qb("u", -2, 3), qb("v", -3, 3)]);
  expect(line("a")!.play).toEqual({ kind: "catch", catchX: 48, dots: [54.5, 58.5], runX: 60, endX: 64.5, tip: { x: 60, width: 4.5, from: "left" } });
  expect(line("b")!.play).toEqual({ kind: "catch", catchX: 24, dots: [30.5, 34.5], runX: 36, endX: 36, tip: { x: 33, width: 3, from: "right" } });
  expect(line("over")!.play).toEqual({ kind: "run", lineX: 54, markX: 54, endX: 66, tip: { x: 54, width: 12, from: "left" } });
  expect(line("under")!.play).toEqual({ kind: "run", lineX: 54, markX: 60, endX: 54, tip: { x: 54, width: 6, from: "right" } });
  expect(line("q")!.play).toEqual({ kind: "pass", path: "M6 21Q25.6 -9 45.2 21", targetX: 45.2 });
  // Long plays shrink to stay inside the box.
  expect(line("deep")!.play).toMatchObject({ endX: 80 });
  expect(line("long")!.play).toMatchObject({ endX: 80 });
});
