import { describe, expect, it } from "vitest";
import { defaults, type Dataset } from "../src/domain/contracts";
import { evaluate } from "../src/domain/valuation";
import { levelOf, mppgRange, mppgRangeTable, MPPG_RANGE_LEVELS, MPPG_RANGE_MIN_PRIOR_GAMES, MPPG_RANGE_MIN_BASELINE, MPPG_RANGE_MIN_GROUP, MPPG_RANGE_QUANTILES, MPPG_SWAP_WIDEN } from "../src/domain/mppg-range";
import { fixture } from "./fixtures";

async function synthetic(scores: number[][], pos = "RB", edit?: (d: Dataset) => void) {
  const d = await fixture();
  d.tables.ModelContext[0].CurrentWeek = 6;
  d.tables.ModelHistory = [];
  const base = d.tables.ModelPlayers[0];
  scores.forEach((points, i) => {
    const id = String(1000 + i);
    d.tables.ModelPlayers.push({ ...base, PlayerID: id, Position: pos, OnTeamID: 0 });
    points.forEach((Points, j) => d.tables.ModelHistory.push({ PlayerID: id, Week: j + 1, Games: 1, Points }));
  });
  edit?.(d);
  return evaluate(d, defaults);
}
const samples = (n: number, baseline = 10, last = baseline) => Array.from({ length: n }, () => [baseline, baseline, baseline, last]);

describe("MPPG ranges", () => {
  it("uses the approved constants and exact level boundaries", () => {
    expect([MPPG_RANGE_LEVELS, MPPG_RANGE_MIN_PRIOR_GAMES, MPPG_RANGE_MIN_BASELINE, MPPG_RANGE_MIN_GROUP, MPPG_RANGE_QUANTILES, MPPG_SWAP_WIDEN])
      .toEqual([[8, 14], 3, 3, 30, [0.1, 0.25, 0.5, 0.75, 0.9], 1.2]);
    expect([7.9, 8, 13.9, 14].map(levelOf)).toEqual([0, 1, 1, 2]);
  });
  it("needs three earlier played games and a baseline of at least three", async () => {
    const m = await synthetic([[10, 10, 10], [2, 2, 2, 100], [3, 3, 3, 6]]);
    expect(mppgRangeTable(m).positions.get("RB")).toEqual({ n: 1, quantiles: [2, 2, 2, 2, 2] });
  });
  it("interpolates the five quantiles on a known sorted ratio list", async () => {
    const m = await synthetic([0, 1, 2, 3].map((ratio) => [10, 10, 10, ratio * 10]));
    expect(mppgRangeTable(m).levels.get("RB/1")).toEqual({ n: 4, quantiles: [0.30000000000000004, 0.75, 1.5, 2.25, 2.7] });
  });
  it("selects the level at thirty samples, otherwise the position at thirty, otherwise null", async () => {
    const below = await synthetic(samples(29));
    expect(mppgRange(below, "RB", 10)).toBeNull();
    const fallback = await synthetic([...samples(29), ...samples(1, 20, 40)]);
    expect(mppgRange(fallback, "RB", 10)).toMatchObject({ games: 30, group: "position" });
    const grouped = await synthetic([...samples(30), ...samples(30, 20, 40)]);
    expect(mppgRange(grouped, "RB", 10)).toEqual({ low: 10, lowerMiddle: 10, typical: 10, upperMiddle: 10, high: 10, games: 30, group: "level" });
    expect(mppgRange(grouped, "RB", 20)).toMatchObject({ typical: 40, group: "level" });
  });
  it.each(["RB", "D/ST"])("rounds ratios and allows negative scores only for D/ST (%s)", async (pos) => {
    const m = await synthetic(samples(30, 10, -3), pos);
    expect(mppgRange(m, pos, 10.4)).toEqual({ low: pos === "D/ST" ? -3.1 : 0, lowerMiddle: pos === "D/ST" ? -3.1 : 0, typical: pos === "D/ST" ? -3.1 : 0, upperMiddle: pos === "D/ST" ? -3.1 : 0, high: pos === "D/ST" ? -3.1 : 0, games: 30, group: "level" });
  });
  it("sorts games, excludes current/future weeks and unplayed rows, and skips unknown ids", async () => {
    const m = await synthetic([[10, 10, 10, 20]], "RB", (d) => {
      d.tables.ModelContext[0].CurrentWeek = 5;
      d.tables.ModelHistory.push({ PlayerID: "1000", Week: 0, Games: 0, Points: 1000 }, { PlayerID: "1000", Week: 5, Games: 1, Points: 1000 }, { PlayerID: "1000", Week: 6, Games: 1, Points: 1000 }, { PlayerID: "unknown", Week: 1, Games: 1, Points: 10 });
      d.tables.ModelHistory.reverse();
    });
    expect(mppgRangeTable(m).positions.get("RB")).toEqual({ n: 1, quantiles: [2, 2, 2, 2, 2] });
  });
  it("returns null for a null forecast and reuses the same table only for the same model", async () => {
    const m = await synthetic(samples(30));
    expect(mppgRange(m, "RB", null)).toBeNull();
    expect(mppgRangeTable(m)).toBe(mppgRangeTable(m));
    expect(mppgRangeTable({ ...m })).not.toBe(mppgRangeTable(m));
  });
});
