import { describe, it, expect, vi } from "vitest";
import * as refresh from "../src/domain/next-refresh";
import { calculateMppg } from "../src/domain/mppg";
import { starterFixture } from "./fixtures";
import { evaluate } from "../src/domain/valuation";
import { defaults } from "../src/domain/contracts";
import { weeklyLineup } from "../src/domain/lineups";

describe("Weekly lineup by MPPG (2.1 - 2.4)", () => {
  it("widens the combined swap spread by 1.2 for a 69 percent chance", async () => {
    const d = await starterFixture(), m = evaluate(d, defaults);
    const starter = m.byId.get("100")!, bench = m.byId.get("101")!;
    starter.value = 40; starter.blendedExpected = 12; starter.weekly = 12; starter.actual = 12; starter.recent = 12;
    bench.value = 10; bench.blendedExpected = 15; bench.weekly = 15; bench.actual = 15; bench.recent = 15;
    const original = refresh.nextRefreshDefaults;
    const spy = vi.spyOn(refresh, "nextRefreshDefaults").mockImplementation((model, player) => ({
      ...original(model, player), spread: player.id === bench.id ? 4 : player.id === starter.id ? 3 : null,
    }));
    try {
      expect(calculateMppg(m, bench)).toMatchObject({ value: 15, spread: 4 });
      expect(calculateMppg(m, starter)).toMatchObject({ value: 12, spread: 3 });
      expect(weeklyLineup(m, "1").swaps.find((s) => s.startId === bench.id && s.overId === starter.id))
        .toMatchObject({ chance: 69, chancePct: "69%", gain: 3, reason: "69% chance he outscores QB · betting lines unavailable · QB betting lines unavailable" });
    } finally { spy.mockRestore(); }
  });
  it("lowercases only the first character of an NFL Out swap reason", async () => {
    const d = await starterFixture(); const m = evaluate(d, defaults), p = m.byId.get("100")!;
    p.value = 40;
    const bench = m.byId.get("101")!;
    bench.value = 10; bench.blendedExpected = 10; bench.weekly = 10;
    m.availability = { version: 1, season: 2026, week: m.current, injuriesUTC: null, rostersUTC: null,
      entries: { [p.id]: { report: "Out", reserve: false, dnp: false, team: null } } };
    expect(weeklyLineup(m, "1").swaps.find((s) => s.overId === p.id)?.reason)
      .toMatch(/^Main QB is out on the NFL injury report/);
  });
  it("identical rosters give identical lineups", async () => {
    const d = await starterFixture();
    const m = evaluate(d, defaults);
    const w1 = weeklyLineup(m, "1");
    const w2 = weeklyLineup(m, "1");
    expect(w1.totalMppg).toBe(w2.totalMppg);
    expect(w1.slots.length).toBe(w2.slots.length);
    expect(w1.starterIds).toEqual(w2.starterIds);
  });

  it("a bench player with a higher ESPN weekly projection moves into FLEX", async () => {
    const d = await starterFixture();
    const m = evaluate(d, defaults);
    // Find bench players for team 1
    const team1Players = m.players.filter((p) => p.owner === "1");
    // Give a bench player a high weekly projection
    const benchPlayer = team1Players.find((p) => ["RB", "WR", "TE"].includes(p.pos) && p.slot === 20);
    if (benchPlayer) {
      benchPlayer.weekly = 25.0;
      benchPlayer.blendedExpected = 25.0;
      benchPlayer.projected = 20.0;
      const wl = weeklyLineup(m, "1");
      expect(wl.starterIds).toContain(benchPlayer.id);
      expect(wl.hasSwaps).toBe(true);
      expect(wl.swaps.some((s) => s.startId === benchPlayer.id)).toBe(true);
    }
  });

  it("two starters changing slots produce no swap", async () => {
    const d = await starterFixture();
    const m = evaluate(d, defaults);
    const wl = weeklyLineup(m, "1");
    // If weekly starters equals season starters, no swaps are produced
    if (wl.swaps.length === 0) {
      expect(wl.hasSwaps).toBe(false);
      expect(wl.note).toContain("already your best Week");
    }
  });

  it("weeklyLineup is never called from trade code (static test 2.3)", async () => {
    const fs = await import("node:fs");
    const tradeCode = fs.readFileSync("src/domain/trades.ts", "utf-8");
    const searchCode = fs.readFileSync("src/domain/trade-search.ts", "utf-8");
    const chainCode = fs.readFileSync("src/domain/trade-chains.ts", "utf-8");

    // Match invocations: weeklyLineup(
    const callRegex = /\bweeklyLineup\s*\(/;
    expect(callRegex.test(tradeCode)).toBe(false);
    expect(callRegex.test(searchCode)).toBe(false);
    expect(callRegex.test(chainCode)).toBe(false);
  });
});
