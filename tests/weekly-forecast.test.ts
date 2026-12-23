import { describe, expect, it } from "vitest";
import { buildAvailability } from "../src/domain/availability";
import { calculateMppg, MPPG_FORECAST_NOTE, MPPG_METHOD_NOTE, mppgMethodNote } from "../src/domain/mppg";
import { evaluate } from "../src/domain/valuation";
import { mppgWarnings } from "../src/domain/view/mppg-bar";
import { addForecast, forecastReasons, forecastUse, readWeeklyNumber } from "../src/domain/weekly-forecast";
import { forecastData, matchupFixture } from "./matchup-fixture";

const HOUR = 3_600_000;

describe("new weekly number", () => {
  it("is 30% forecast and 70% ESPN for an RB, WR or TE, keeps the old value, and changes nothing else", async () => {
    const d = await matchupFixture(), before = evaluate(d, d.settings);
    const m = evaluate(d, d.settings, { availability: addForecast("", forecastData(["1", "2"], 10), 2026, 10, "new") });
    const r = calculateMppg(m, m.byId.get("2")!), old = calculateMppg(before, before.byId.get("2")!);
    // Rashad Vance: ESPN 11.4, forecast 10.
    expect(r).toMatchObject({ value: 11, forecast: { oldValue: old.value } });
    expect(m.byId.get("2")!.mppg).toBe(11);
    expect(r.buildLine).toContain("30% forecast 10.0 + 70% ESPN 11.4");
    expect(mppgMethodNote(m)).toBe(MPPG_FORECAST_NOTE);
    // A kicker keeps today's formula; a player without a forecast keeps it too and is marked.
    expect(calculateMppg(m, m.byId.get("8")!)).toEqual(calculateMppg(before, before.byId.get("8")!));
    const missing = calculateMppg(m, m.byId.get("3")!);
    expect(missing.value).toBe(calculateMppg(before, before.byId.get("3")!).value);
    expect(mppgWarnings(missing, "RB").map((w) => w.id)).toContain("old-formula");
    expect(mppgWarnings(r, "RB").map((w) => w.id)).not.toContain("lines");
    expect(mppgWarnings(calculateMppg(m, m.byId.get("1")!), "QB").map((w) => w.id)).toContain("qb-unconfirmed");
    const season = (x: typeof m) => x.players.map((p) => ({ ...p, mppg: null }));
    expect(season(m)).toEqual(season(before));
  });
  it("counts a Questionable player without practice at 25% and keeps an ESPN 0 at 0", async () => {
    const d = await matchupFixture();
    const raw = addForecast(JSON.stringify({ version: 1, season: 2026, week: 10, injuriesUTC: null, rostersUTC: null,
      entries: { 2: { report: "Questionable", dnp: true, reserve: false, team: null } } }), forecastData(["2", "3"], 10), 2026, 10, "new");
    const m = evaluate(d, d.settings, { availability: raw });
    expect(calculateMppg(m, m.byId.get("2")!).value).toBe(2.7);
    const zero = m.byId.get("3")!;
    zero.weekly = 0;
    expect(calculateMppg(m, zero)).toMatchObject({ value: 0, buildLine: expect.stringContaining("ESPN projects 0") });
  });
  it("returns the old numbers exactly when switched off, for another week, or without a forecast", async () => {
    const data = forecastData(["1", "2"], 10), raw = buildAvailability(data, 2026, 10);
    expect(addForecast(raw, data, 2026, 10, "old")).toBe(raw);
    expect(addForecast(raw, data, 2026, 11, "new")).toBe(raw);
    expect(addForecast(raw, { ...data, forecast: null }, 2026, 10, "new")).toBe(raw);
    expect(addForecast("", null, 2026, 10, "new")).toBe("");
    const d = await matchupFixture();
    expect(mppgMethodNote(evaluate(d, d.settings, { availability: raw }))).toBe(MPPG_METHOD_NOTE);
    expect([readWeeklyNumber(undefined), readWeeklyNumber(""), readWeeklyNumber("old")]).toEqual(["new", "new", "old"]);
  });
  it("lists up to three reasons of at least half a point, then the role change", () => {
    const entry = { model: 10, contrib: { history: 3, usage: 1.2, lines: -0.6, qb: 0.4, other: 0.5 }, depthMove: "promoted to starter", depthMultiplier: 1.07, qbUnconfirmed: false };
    expect(forecastReasons(entry)).toEqual(["Scoring history +3.0", "Usage +1.2", "Betting lines −0.6", "Promoted to starter: ×1.07"]);
    expect(forecastReasons({ ...entry, contrib: { history: 0.4, usage: 0, lines: 0, qb: 0, other: 0 }, depthMultiplier: 1 })).toEqual([]);
  });
  it("says which formula is in use and only raises a notice when needed", () => {
    const now = Date.now(), data = forecastData(["1"], 10, 10, new Date(now - HOUR).toISOString());
    expect(forecastUse(data, 2026, 10, "new", now)).toEqual({ text: "MPPG uses this forecast for Week 10.", notice: null });
    expect(forecastUse(data, 2026, 10, "new", now + 40 * HOUR).notice).toMatch(/^The MPPG forecast is from .+, more than 36 hours ago\.$/);
    expect(forecastUse(data, 2026, 11, "new", now).notice).toBe("No forecast for Week 11, so MPPG uses the old formula.");
    expect(forecastUse(null, 2026, 10, "new", now).notice).toBe("No forecast for Week 10, so MPPG uses the old formula.");
    expect(forecastUse(data, 2026, 10, "old", now).notice).toBeNull();
  });
});
