import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { type AvailabilityEntry, type AvailabilitySnapshot } from "../src/domain/availability";
import { formatLinesTime } from "../src/domain/betting-lines";
import { fixture, formationFixture } from "./fixtures";
import { mppgRange } from "../src/domain/mppg-range";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { defaults } from "../src/domain/contracts";
import type { DefensePositionStat } from "../src/domain/matchups";
import {
  calculateMppg,
  MPPG_CAP,
  MPPG_METHOD_NOTE,
  MPPG_EARLY_GAMES,
  MPPG_EFFECT_CAP,
  MPPG_EARLY_RELIABILITY,
  MPPG_ESPN_SHARE,
  MPPG_STREAK_FADE,
  MPPG_STREAK_THRESHOLD,
} from "../src/domain/mppg";

import type { LinesSnapshot } from "../src/domain/betting-lines";
const fetchedUTC = "2026-12-08T20:05:00.000Z";
const withLines = (m: Model, p: Player, spread = 7, total = 48) => {
  const snapshot: LinesSnapshot = { version: 1, season: 2026, fetchedUTC, games: [
    { week: m.current, home: p.nfl, away: "CLE", spread, total, kickoffET: "2026-11-22 13:00" },
    { week: m.current, home: "LA", away: "SEA", spread: 0, total: 44, kickoffET: null },
    { week: m.current, home: "WAS", away: "DAL", spread: -4, total: 40, kickoffET: null },
  ] }; m.lines = snapshot; m.linesRaw = JSON.stringify(snapshot);
};
const round1 = (x: number) => Math.round(x * 10) / 10;
// The fixture's opponent is "OTHER". A defence that allows (1 + raw) times the league average over `games` games.
const defence = (pos: string, raw: number, games = 8) =>
  new Map<string, DefensePositionStat>([[`OTHER/${pos}`, { defenseTeam: "OTHER", pos, gamesPlayed: games, allowedPerGameRaw: (1 + raw) * 100, leagueAverageRaw: 100 } as DefensePositionStat]]);
const noMatchup = new Map<string, DefensePositionStat>();
function withAvailability(m: Model, p: Player, entry: Partial<AvailabilityEntry> = {}) {
  const snapshot: AvailabilitySnapshot = {
    version: 1, season: 2026, week: m.current, injuriesUTC: fetchedUTC, rostersUTC: fetchedUTC,
    entries: { [p.id]: { report: null, dnp: false, reserve: false, team: null, ...entry } },
  };
  m.availability = snapshot;
  m.availabilityRaw = JSON.stringify(snapshot);
}

// One fixture player with exactly the inputs a case states.
async function setup(inputs: { pos: string; eppg: number; weekly: number | null; recent?: number | null; actual?: number | null }): Promise<{ m: Model; p: Player }> {
  const m = evaluate(await fixture([20, 20]), defaults), p = m.players[0];
  p.pos = inputs.pos as Player["pos"]; p.blendedExpected = inputs.eppg; p.weekly = inputs.weekly;
  p.recent = inputs.recent ?? null; p.actual = inputs.actual ?? null;
  return { m, p };
}

// MPPG by Design T (docs/mppg-threshold-proposal.md): the ESPN rule, the position mix, the hot-streak fade, the thresholded matchup
// and the scoring level.
describe("MPPG formula (betting lines)", () => {
  it("preserves every existing field for every formation fixture player, apart from the range suffix", async () => {
    const d = await formationFixture(); d.sourceUTC = "2026-12-09T09:00:00Z";
    const m = evaluate(d, d.settings);
    const results = m.players.map((p) => calculateMppg(m, p));
    expect(results.some((r) => r.range !== null)).toBe(true);
    const prior = results.map(({ range: _range, ...result }) => ({ ...result, buildLine: result.buildLine.split(" · Range from ")[0] }));
    expect(createHash("sha256").update(JSON.stringify(prior)).digest("hex"))
      .toBe("65dc62ca3f49e097d165c2c18c018a1336ec54a4009ea782f940f39f4588bd07");
  });
  it("adds the level and position range explanations and uses the final availability-adjusted value", async () => {
    const d = await fixture();
    d.tables.ModelHistory = Array.from({ length: 30 }, (_, i) => {
      const id = String(1000 + i);
      d.tables.ModelPlayers.push({ ...d.tables.ModelPlayers[0], PlayerID: id, OnTeamID: 0 });
      return [10, 10, 10, 20].map((Points, j) => ({ PlayerID: id, Week: j + 1, Games: 1, Points }));
    }).flat();
    const m = evaluate(d, d.settings), p = m.players[0];
    p.blendedExpected = 10; p.weekly = 10; p.recent = 10; p.actual = 10;
    expect(calculateMppg(m, p)).toMatchObject({ range: { group: "level", games: 30, typical: 20 } });
    expect(calculateMppg(m, p).buildLine).toBe("Base 10.0 = 55% EPPG 10.0 + 45% ESPN 10.0 · betting lines unavailable · Range from 30 games by RBs at this forecast level this season");
    withAvailability(m, p, { report: "Questionable", dnp: true });
    const quarter = calculateMppg(m, p);
    expect(quarter.range).toEqual(mppgRange(m, p.pos, quarter.value));
    expect(quarter.range).toMatchObject({ group: "position", typical: 5 });
    expect(quarter.buildLine).toBe(`Base 10.0 = 55% EPPG 10.0 + 45% ESPN 10.0 · betting lines unavailable · × 0.25: Questionable, did not practise (NFL injury report, updated ${formatLinesTime(fetchedUTC)}) · Range from 30 RB games this season`);
    p.weekly = 0;
    expect(calculateMppg(m, p).range?.typical).toBe(0);
    expect(calculateMppg(m, p).buildLine).not.toContain("Range from");
    p.injury = "OUT";
    expect(calculateMppg(m, p).range).toBeNull();
  });
  it("writes D/ST without a plural s in the level explanation and returns null below thirty games", async () => {
    const small = await fixture(), original = evaluate(small, small.settings);
    expect(calculateMppg(original, original.players[0]).range).toBeNull();
    const d = await fixture();
    d.tables.ModelPlayers[0].Position = "D/ST";
    d.tables.ModelHistory = Array.from({ length: 30 }, (_, i) => {
      const id = String(1000 + i);
      d.tables.ModelPlayers.push({ ...d.tables.ModelPlayers[0], PlayerID: id, OnTeamID: 0 });
      return [10, 10, 10, 10].map((Points, j) => ({ PlayerID: id, Week: j + 1, Games: 1, Points }));
    }).flat();
    const m = evaluate(d, d.settings), p = m.players[0];
    p.blendedExpected = 10; p.weekly = 10; p.recent = 10; p.actual = 10;
    const result = calculateMppg(m, p);
    expect(result.buildLine).toContain(" · Range from 30 games by D/ST at this forecast level this season");
  });
  it.each(["Out", "Doubtful", "IR"] as const)("NFL %s has no MPPG with the exact source reason and factor zero", async (status) => {
    const { m, p } = await setup({ pos: "WR", eppg: 18, weekly: 16 });
    withAvailability(m, p, status === "IR" ? { reserve: true } : { report: status });
    const result = calculateMppg(m, p);
    const reason = status === "IR" ? `On a reserve list (nflverse roster, updated ${formatLinesTime(fetchedUTC)})`
      : `${status} on the NFL injury report (nflverse, updated ${formatLinesTime(fetchedUTC)})`;
    expect(result).toMatchObject({ value: null, reason, availability: { status, factor: 0, sourceUTC: fetchedUTC } });
    m.availability!.injuriesUTC = null; m.availability!.rostersUTC = null;
    expect(calculateMppg(m, p).reason).toBe(reason.replace(`, updated ${formatLinesTime(fetchedUTC)}`, ""));
  });
  it("quarters Questionable DNP after rounding, recomputes the range and retains the same spread", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 18, weekly: 16 });
    withLines(m, p);
    const before = calculateMppg(m, p);
    withAvailability(m, p, { report: "Questionable", dnp: true });
    const result = calculateMppg(m, p), value = Math.max(0, round1(before.value! * 0.25));
    expect(result).toMatchObject({ value, spread: before.spread, availability: { status: "Questionable", dnp: true, factor: 0.25 } });
    expect(result.floor).toBe(before.spread === null ? null : Math.max(0, round1(value - before.spread)));
    expect(result.ceiling).toBe(before.spread === null ? null : round1(value + before.spread));
    expect(result.buildLine).toBe(`${before.buildLine} · × 0.25: Questionable, did not practise (NFL injury report, updated ${formatLinesTime(fetchedUTC)})`);
    p.weekly = 0;
    expect(calculateMppg(m, p)).toMatchObject({ value: 0, buildLine: `ESPN projects 0 this week · × 0.25: Questionable, did not practise (NFL injury report, updated ${formatLinesTime(fetchedUTC)})` });
  });
  it("labels other Questionable players without changing MPPG, including ESPN zero", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 18, weekly: 16 });
    const before = calculateMppg(m, p);
    withAvailability(m, p, { report: "Questionable" });
    expect(calculateMppg(m, p)).toMatchObject({ value: before.value, availability: { factor: 1 }, buildLine: `${before.buildLine} · Questionable on the NFL injury report (updated ${formatLinesTime(fetchedUTC)})` });
    p.weekly = 0;
    expect(calculateMppg(m, p)).toMatchObject({ value: 0, buildLine: `ESPN projects 0 this week · Questionable on the NFL injury report (updated ${formatLinesTime(fetchedUTC)})` });
  });
  it("labels a changed team without changing the betting-line matchup", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 18, weekly: 16 });
    withLines(m, p); const before = calculateMppg(m, p);
    withAvailability(m, p, { team: "MIN" });
    expect(calculateMppg(m, p)).toEqual({ ...before, buildLine: `${before.buildLine} · Now with MIN (nflverse roster)`, availability: { status: null, dnp: false, factor: 1, teamNow: "MIN", sourceUTC: null } });
  });
  it("preserves ESPN Out, bye and missing-EPPG precedence", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 18, weekly: 16 });
    withAvailability(m, p, { report: "Out" });
    p.injury = "OUT";
    expect(calculateMppg(m, p)).toMatchObject({ value: null, reason: "Out", availability: null });
    p.bye = m.current;
    expect(calculateMppg(m, p)).toMatchObject({ reason: "Bye week", availability: null });
    p.bye = 0; p.injury = "ACTIVE"; p.blendedExpected = null;
    expect(calculateMppg(m, p)).toMatchObject({ reason: "No Expected PPG", availability: null });
  });
  it("ignores another week's snapshot and preserves every fixture result without availability", async () => {
    const d = await fixture(); d.sourceUTC = "2026-12-09T09:00:00Z";
    const m = evaluate(d, d.settings);
    const results = m.players.map((p) => calculateMppg(m, p));
    expect(results.every((r) => r.availability === null)).toBe(true);
    const prior = results.map(({ availability: _availability, range: _range, ...result }) => result);
    expect(createHash("sha256").update(JSON.stringify(prior)).digest("hex"))
      .toBe("fd39a3d50095acc8931671e1e0bb89603e91d3e0706315bd2e0115425d2845d3");
    withAvailability(m, m.players[0], { report: "Out" }); m.availability!.week++;
    expect(m.players.map((p) => calculateMppg(m, p))).toEqual(results);
  });
  it("uses the approved named constants", () => {
    expect([MPPG_CAP, MPPG_EARLY_GAMES, MPPG_EARLY_RELIABILITY]).toEqual([0.5, 3, 0.5]);
    expect(MPPG_ESPN_SHARE).toEqual({ QB: 0.75, RB: 0.45, WR: 0.55, TE: 0, K: 1, "D/ST": 0.6 });
    expect(MPPG_EFFECT_CAP).toBe(0.5);
    expect([MPPG_STREAK_THRESHOLD, MPPG_STREAK_FADE]).toEqual([2, 0.55]);
  });

  // a. ESPN zero.
  it("ESPN projecting 0 gives MPPG 0 and says so, with the matchup effect 0 when matchup data is usable and null otherwise", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 18, weekly: 0 });
    withLines(m, p);
    const usable = calculateMppg(m, p, m.current, defence("WR", 0.3));
    expect(usable).toMatchObject({ value: 0, espnZero: true, matchupEffect: 0, source: "matchup", reason: "" });
    expect(usable.buildLine).toBe("ESPN projects 0 this week");
    m.lines = null;
    const none = calculateMppg(m, p, m.current, noMatchup);
    expect(none).toMatchObject({ value: 0, espnZero: true, matchupEffect: null, source: "eppg-only", reason: "Betting lines unavailable" });
    expect(none.buildLine).toBe("ESPN projects 0 this week");
    expect(calculateMppg(m, p, m.current, defence("WR", 0.3)).base).toBeCloseTo(0.45 * 18, 5);
  });

  // b. The ESPN share by position.
  it.each(Object.entries({ QB: 0.75, RB: 0.45, WR: 0.55, TE: 0, K: 1, "D/ST": 0.6 }))("%s takes %s of its base from ESPN, and none when ESPN has no projection", async (pos, share) => {
    const { m, p } = await setup({ pos, eppg: 15, weekly: 10 });
    const result = calculateMppg(m, p, m.current, noMatchup);
    expect(result.espnShare).toBe(share);
    expect(result.value).toBeCloseTo(round1((1 - share) * 15 + share * 10), 5);
    p.weekly = null;
    const missing = calculateMppg(m, p, m.current, noMatchup);
    expect(missing).toMatchObject({ espnShare: 0, espnWeekly: null, value: 15 });
    // A missing projection with a hot streak: the streak term still applies, and nothing is filled in.
    p.recent = 22; p.actual = 15;
    expect(calculateMppg(m, p, m.current, noMatchup).value).toBeCloseTo(round1(15 - 0.55 * (22 - 15 - 2)), 5);
  });
  it("a position that is not in the tables has no ESPN share and still uses lines", async () => {
    const { m, p } = await setup({ pos: "XX", eppg: 15, weekly: 10, recent: 20, actual: 15 });
    withLines(m, p);
    const result = calculateMppg(m, p, m.current, defence("XX", 0.4));
    expect(result).toMatchObject({ espnShare: 0, matchupEffect: 0.125 });
    expect(result.value).toBeCloseTo(round1((15 - 0.55 * 3) * 1.125), 5);
  });

  // c. The hot-streak fade.
  it("trims 0.55 of a hot streak above 2 points, and does nothing when either average is missing", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 20.26, weekly: 16.16, recent: 20 + 8.19, actual: 20 });
    expect(calculateMppg(m, p, m.current, noMatchup).streakFade).toBeCloseTo(0.55 * 6.19, 6);
    p.recent = null; expect(calculateMppg(m, p, m.current, noMatchup).streakFade).toBe(0);
    p.recent = 28; p.actual = null; expect(calculateMppg(m, p, m.current, noMatchup).streakFade).toBe(0);
    p.recent = 21; p.actual = 20; expect(calculateMppg(m, p, m.current, noMatchup).streakFade).toBe(0);
  });

  it("keeps informational defence fields without using them for MPPG", async () => {
    const { m, p } = await setup({ pos: "TE", eppg: 14, weekly: 14 });
    expect(calculateMppg(m, p, m.current, defence("TE", 0.8))).toMatchObject({ matchupPct: 0.5, capped: true, value: 14, matchupEffect: null, scoringLevel: 1, matchupIgnored: false, matchupUnweighted: false });
    expect(calculateMppg(m, p, m.current, defence("TE", 0.8)).rawMatchupPct).toBeCloseTo(0.8, 6);
    expect(calculateMppg(m, p, m.current, defence("TE", 0.1, 3)).matchupPct).toBeCloseTo(0.05, 10);
  });
  it("uses half-strength lines and explains the exact base and implied points", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 14, weekly: 15.8 }); withLines(m, p);
    const result = calculateMppg(m, p);
    expect(result).toMatchObject({ value: 16.9, lineTeam: p.nfl, lineImplied: 27.5, lineAverage: 22, linePct: 0.25, linesUTC: fetchedUTC, matchupEffect: 0.125, source: "matchup", reason: "" });
    expect(result.buildLine).toMatch(new RegExp("^Base 15\\.0 = 45% EPPG 14\\.0 [+] 55% ESPN 15\\.8 · × \\(1 \\+ 13%\\) · " + p.nfl + " expected 27\\.5 pts vs 22\\.0 average \\(lines as of \\d{1,2}:\\d{2} (AM|PM)\\)$"));
  });
  it("uses and reverses the opponent's implied points for D/ST", async () => {
    const { m, p } = await setup({ pos: "D/ST", eppg: 12, weekly: 6 }); withLines(m, p);
    const result = calculateMppg(m, p);
    expect(result.lineTeam).toBe("CLE"); expect(result.lineImplied).toBe(20.5);
    expect(result.linePct).toBeCloseTo(-(20.5 / 22 - 1), 10);
    expect(result.value).toBe(round1(8.4 * (1 + 0.5 * -(20.5 / 22 - 1))));
    expect(result.buildLine).toMatch(/^Base 8\.4 = 40% EPPG 12\.0 \+ 60% ESPN 6\.0 · × \(1 \+ 3%\) · opponent CLE expected 20\.5 pts vs 22\.0 average \(lines as of \d{1,2}:\d{2} (AM|PM)\)$/);
  });
  it("limits a line effect beyond 50% and labels the limit", async () => {
    const { m, p } = await setup({ pos: "TE", eppg: 14, weekly: 12 }); withLines(m, p, 150);
    const result = calculateMppg(m, p);
    expect(result).toMatchObject({ value: 21, matchupEffect: 0.5, effectCapped: true });
    expect(result.buildLine).toMatch(/^Base 14\.0 = EPPG 14\.0 · × \(1 \+ 50%, limited\) · .+ expected 99\.0 pts vs 22\.0 average \(lines as of \d{1,2}:\d{2} (AM|PM)\)$/);
    withLines(m, p, -150);
    expect(calculateMppg(m, p)).toMatchObject({ value: 7, matchupEffect: -0.5, effectCapped: true });
  });
  it("applies lines to kickers", async () => {
    const { m, p } = await setup({ pos: "K", eppg: 9, weekly: 10.9 }); withLines(m, p);
    expect(calculateMppg(m, p)).toMatchObject({ value: 12.3, matchupEffect: 0.125, matchupUnweighted: false });
  });
  it("explains a hot streak and unavailable lines without a defence fallback", async () => {
    const { m, p } = await setup({ pos: "WR", eppg: 20.26, weekly: 16.16, recent: 28.19, actual: 20 });
    expect(calculateMppg(m, p, m.current, defence("WR", -0.024)).buildLine).toBe("Base 14.6 = 45% EPPG 20.3 + 55% ESPN 16.2 − hot streak 3.4 · betting lines unavailable");
    p.weekly = null; p.recent = null;
    expect(calculateMppg(m, p).buildLine).toBe("Base 20.3 = EPPG 20.3 (no ESPN projection) · betting lines unavailable");
    expect(calculateMppg(m, p)).toMatchObject({ value: 20.3, source: "eppg-only", reason: "Betting lines unavailable", lineTeam: null, linePct: null, lineImplied: null, lineAverage: null, linesUTC: null });
    const kicker = await setup({ pos: "K", eppg: 8, weekly: 9 });
    expect(calculateMppg(kicker.m, kicker.p).buildLine).toBe("Base 9.0 = ESPN 9.0 · betting lines unavailable");
  });
  it("uses the exact method note", () => {
    expect(MPPG_METHOD_NOTE).toBe("MPPG is this week's starter forecast. It starts from a mix of your Expected PPG and ESPN's weekly projection (the mix depends on position) and trims part of any hot streak more than 2 points above the season average. It then adjusts for the betting lines: how many points the sportsbooks expect the player's team to score compared with the week's average (for defences, how many their opponent is expected to score, reversed), counted at half strength and limited to 50% either way. If ESPN projects 0, MPPG is 0. Ranges show what a player usually scores: they compare every game this season with the player's earlier average, grouped by position and forecast level, so half of weeks land inside \"usually\" and 8 in 10 inside the wider range. It exists only for the imported week and only picks weekly starters; trades and grades use Expected PPG. Players listed Out or Doubtful on the NFL injury report, or on a reserve list, have no MPPG; Questionable players who did not practise count at 25%. Injury reports and rosters update nightly. Betting lines, schedules, injury reports and rosters: nflverse (CC-BY 4.0).");
  });
  it("validates the snapshot and preserves its raw input on evaluate", async () => {
    const d = await fixture([20, 20]); const m = evaluate(d, defaults); withLines(m, m.players[0]);
    expect(evaluate(d, defaults, { lines: m.linesRaw }).lines).toEqual(m.lines);
    for (const lines of ["", "not json", JSON.stringify({ version: 2 })]) {
      expect(evaluate(d, defaults, { lines })).toMatchObject({ linesRaw: lines, lines: null });
    }
  });

  // h. The unavailable cases are unchanged.
  it("floors negative expected values at zero", async () => {
    // ESPN's weekly projection is cleared: with one, the mix with it would no longer be negative.
    const m = evaluate(await fixture([5, 5]), defaults), p = m.players[0];
    p.blendedExpected = -5; p.weekly = null; expect(calculateMppg(m, p).value).toBe(0);
  });
  it("bye week returns null with 'Bye week', and never 0", async () => {
    const m = evaluate(await fixture([20, 20]), defaults), p = m.players[0]; p.bye = m.current;
    expect(calculateMppg(m, p)).toMatchObject({ value: null, reason: "Bye week", espnShare: 0, streakFade: 0, base: 0, scoringLevel: 0, matchupEffect: null, matchupIgnored: false, espnZero: false });
  });
  it.each(["OUT", "IR", "SUSPENDED"])("%s returns null with 'Out'", async (injury) => {
    const m = evaluate(await fixture([20, 20]), defaults), p = m.players[0]; p.injury = injury;
    expect(calculateMppg(m, p)).toMatchObject({ value: null, reason: "Out" });
  });
  it("missing ESPN weekly does not make MPPG unavailable", async () => {
    const m = evaluate(await fixture([20, 20]), defaults), p = m.players[0]; p.blendedExpected = 20; p.weekly = null;
    expect(calculateMppg(m, p).value).not.toBeNull();
  });
  it("null EPPG returns null even if ESPN weekly exists", async () => {
    const m = evaluate(await fixture([20, 20]), defaults), p = m.players[0]; p.blendedExpected = null; p.weekly = 16.5;
    expect(calculateMppg(m, p)).toMatchObject({ value: null, source: "unavailable", reason: "No Expected PPG", espnWeekly: 16.5 });
  });
  it("a future week returns null", async () => {
    const m = evaluate(await fixture([20, 20]), defaults);
    expect(calculateMppg(m, m.players[0], m.current + 1)).toMatchObject({ value: null, source: "unavailable" });
  });
});
