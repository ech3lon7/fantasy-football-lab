import { beforeAll, describe, expect, it } from "vitest";
import { calculateMppg, type MppgResult } from "../src/domain/mppg";
import { mppgBar, mppgBarGeometry, mppgBarScale, mppgWarnings, type MppgBar } from "../src/domain/view/mppg-bar";
import type { MppgRange } from "../src/domain/mppg-range";
import { evaluate } from "../src/domain/valuation";
import { fixture } from "./fixtures";

const range: MppgRange = { low: -2, lowerMiddle: 5, typical: 10, upperMiddle: 15, high: 20, games: 30, group: "level" };
let base: MppgResult;
beforeAll(async () => {
  const data = await fixture();
  const m = evaluate(data, data.settings);
  base = { ...calculateMppg(m, m.players[0]), value: 10, range, matchupEffect: 0, availability: null, espnWeekly: 10 };
});

// The retired function, kept only as an independent reference for scale parity.
function swapRangeScale(ranges: (MppgRange | null)[]): { low: number; high: number } {
  const usable = ranges.filter((r): r is MppgRange => r !== null);
  return { low: Math.min(0, ...usable.map((r) => r.low)), high: usable.length ? Math.max(...usable.map((r) => r.high)) : 0 };
}

describe("MPPG range-bar display", () => {
  it("passes range points and the forecast through unchanged", () => {
    expect(mppgBar(base)).toEqual({ low: -2, lowerMiddle: 5, upperMiddle: 15, high: 20, value: 10 });
  });
  it("explains the old formula when the ESPN weekly projection is missing", () => {
    expect(mppgWarnings({ ...base, forecast: null, espnWeekly: null }, "RB")).toEqual([
      { id: "old-formula", label: "Old formula", detail: "No ESPN weekly projection for this player, so MPPG uses the old formula." },
    ]);
  });
  it.each([{ value: null }, { value: 0 }, { range: null }])("has no bar for %j", (edit) => {
    expect(mppgBar({ ...base, ...edit })).toBeNull();
  });
  it.each([{ ranges: [] }, { ranges: [null] }, { ranges: [range] }, { ranges: [null, range, { ...range, low: 1, high: 40 }] }])("matches the retired scale on $ranges", ({ ranges }) => {
    const old = swapRangeScale(ranges);
    expect(mppgBarScale(ranges.map((r) => r ? { ...r, value: 10 } : null))).toEqual({ min: old.low, max: old.high });
  });
  it("places and clamps geometry, including a zero-width scale", () => {
    const bar: MppgBar = { low: -10, lowerMiddle: 5, upperMiddle: 15, high: 30, value: 10 };
    expect(mppgBarGeometry(bar, { min: 0, max: 20 })).toEqual({ line: [0, 100], band: [25, 75], tick: 50 });
    expect(mppgBarGeometry(bar, { min: 2, max: 2 })).toEqual({ line: [0, 0], band: [0, 0], tick: 0 });
  });
  const questionable = { status: "Questionable" as const, dnp: true, teamNow: null, sourceUTC: null, factor: .25 };
  const cases: [Partial<MppgResult>, string, string, string][] = [
    [{ matchupEffect: null }, "lines", "Betting lines unavailable", "No sportsbook line for this game, so MPPG has no matchup adjustment."],
    [{ availability: questionable }, "questionable", "Questionable, no practice: counted at 25%", "Listed Questionable without practising, so MPPG counts a quarter of his forecast."],
    [{ espnWeekly: 0 }, "espn-zero", "ESPN projects 0", "ESPN's weekly projection is 0, so MPPG is 0."],
    [{ range: { ...range, group: "position" } }, "range-position", "Range from all RBs games", "Too few games at his forecast level, so the range uses every RBs game this season."],
  ];
  it.each(cases)("shows only the warning for %j", (edit, id, label, detail) => {
    expect(mppgWarnings({ ...base, ...edit }, "RB")).toEqual([{ id, label, detail }]);
  });
  it("keeps all four warnings in order and suppresses them for null values", () => {
    const all = { ...base, matchupEffect: null, availability: questionable, espnWeekly: 0, range: { ...range, group: "position" as const } };
    expect(mppgWarnings(all, "RB").map((w) => w.id)).toEqual(["lines", "questionable", "espn-zero", "range-position"]);
    expect(mppgWarnings({ ...all, value: null }, "RB")).toEqual([]);
    expect(mppgWarnings(base, "RB")).toEqual([]);
    expect(mppgWarnings({ ...base, range: { ...range, group: "position" } }, "D/ST")[0].label).toBe("Range from all D/ST games");
  });
});
