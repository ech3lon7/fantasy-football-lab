import { describe, expect, it } from "vitest";
import type { LeagueMatchup } from "../src/domain/contracts";
import { mppgRatios } from "../src/domain/mppg-range";
import { saveStarterLineup } from "../src/domain/starter-lineups";
import { evaluate } from "../src/domain/valuation";
import { winChance, winPercent } from "../src/domain/win-chance";
import { matchup, matchupFixture } from "./matchup-fixture";

const league = async (...matchups: LeagueMatchup[]) => {
  const d = await matchupFixture(matchups);
  return evaluate(d, d.settings);
};
const shown = (m: Awaited<ReturnType<typeof league>>, ...rest: [string, string[]?, string?]) => {
  const result = winChance(m, ...rest);
  if (result?.kind !== "chance") throw Error(`no chance: ${JSON.stringify(result)}`);
  return result;
};

describe("win chance", () => {
  it("gives both teams complementary, repeatable percentages from their best lineups", async () => {
    const m = await league(matchup()), mine = shown(m, "1"), theirs = shown(m, "2");
    expect(mine.chance + theirs.chance).toBeCloseTo(1, 10);
    expect(shown(m, "1")).toEqual(mine);
    expect(mine.mine.starters).toHaveLength(9);
    expect(mine.mine).toMatchObject({ teamId: "1", recorded: null, later: [] });
    expect(mine.mine.expected).toBeCloseTo(mine.mine.starters.reduce((t, x) => t + x.value, 0), 5);
    expect(mine.mine.low).toBeLessThan(mine.mine.expected);
    expect(mine.mine.high).toBeGreaterThan(mine.mine.expected);
  });
  it("adds recorded weeks and later weeks of the round", async () => {
    const weeks = [9, 10, 11], round = { stage: "Playoffs", weeks };
    const m = await league(
      matchup({ ...round, week: 9, status: "recorded", homePoints: 100, awayPoints: 140.5 }), matchup(round), matchup({ ...round, week: 11 }),
    );
    const behind = shown(m, "1"), even = shown(await league(matchup()), "1");
    expect([behind.mine.recorded, behind.theirs.recorded, behind.weeks]).toEqual([100, 140.5, weeks]);
    expect(behind.mine.later).toHaveLength(1);
    expect(behind.mine.later[0].week).toBe(11);
    expect(behind.mine.expected).toBeGreaterThan(200);
    expect(behind.chance).toBeLessThan(even.chance);
  });
  it.each<[string, LeagueMatchup[]]>([
    ["a bye", [matchup({ status: "bye", awayId: null })]],
    ["an undecided opponent", [matchup({ status: "awaiting", awayId: null })]],
    ["a week in progress", [matchup({ status: "provisional" })]],
    ["an unfinished earlier week", [matchup({ week: 9, weeks: [9, 10], status: "provisional" }), matchup({ weeks: [9, 10] })]],
  ])("shows nothing for %s", async (_name, matchups) => {
    expect(winChance(await league(...matchups), "1")).toBeNull();
  });
  it("uses a lineup saved for this week, otherwise the best one with locked players", async () => {
    const m = await league(matchup()), ids = (x: ReturnType<typeof shown>) => x.mine.starters.map((s) => s.id);
    const best = shown(m, "1");
    // Marquise Dunn (10) belongs in the best lineup; the saved one keeps Cole Brannigan (7) at FLEX.
    expect(ids(best)).toContain("10");
    const raw = saveStarterLineup(m, "1", ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    const saved = shown(m, "1", [], raw);
    expect([saved.saved, ids(saved).includes("7"), ids(saved).includes("10")]).toEqual([true, true, false]);
    const stale = raw.replace('"week":10', '"week":9');
    expect(stale).not.toBe(raw);
    expect(shown(m, "1", [], stale)).toEqual(best);
    expect(ids(shown(m, "1", ["12"]))).toContain("12");
  });
  it("explains a lineup that cannot be filled, and never rounds to certainty", async () => {
    const m = await league(matchup());
    for (const id of ["8", "16"]) m.byId.get(id)!.out = true;
    expect(winChance(m, "1")).toEqual({ kind: "unavailable", reason: "Test A can't fill a lineup in Week 10" });
    expect([0.001, 0.437, 0.999].map(winPercent)).toEqual(["<1%", "44%", ">99%"]);
  });
  it("scales the score ratios to average 1", async () => {
    const m = await league(matchup()), ratios = mppgRatios(m, "RB", 10)!;
    expect(ratios.reduce((t, x) => t + x, 0) / ratios.length).toBeCloseTo(1, 10);
  });
});
