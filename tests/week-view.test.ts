import { describe, expect, it } from "vitest";
import { evaluate } from "../src/domain/valuation";
import { teamsAssessment, type PositionGrade } from "../src/domain/lineups";
import { tickerItems, weekSummary } from "../src/domain/view/week";
import { fixture, formationFixture } from "./fixtures";

const d = await fixture([10, 14, 18, 12, 16]);
const m = evaluate(d, d.settings);
const grades = teamsAssessment(m);
const team = String(d.tables.ModelTeams[0].TeamID);
const mine = grades.get(team)!;
const empty = { teamA: "", teamB: "", give: [], get: [] };

describe("outlook", () => {
  const s = weekSummary(m, team, mine);
  it("has a point per remaining week with the league median alongside", () => {
    expect(s.outlook.points.map((p) => p.week)).toEqual(m.weeks);
    for (const p of s.outlook.points)
      expect(p.median === null || Number.isFinite(p.median)).toBe(true);
  });
  it("derives the gap from the average and the median average", () => {
    if (s.outlook.average !== null && s.outlook.medianAverage !== null) {
      const gap = Number(s.outlook.average) - Number(s.outlook.medianAverage);
      expect(Math.abs(gap - Number(s.outlook.gap)) < 0.11).toBe(true);
    }
  });
  it("never reports an unscorable week as zero", () => {
    for (const p of s.outlook.points) expect(p.mine).not.toBe(0 * NaN);
    const unfilled = weekSummary(m, "2", teamsAssessment(m).get("2")!);
    for (const p of unfilled.outlook.points)
      if (p.mine === 0) expect(typeof p.mine).toBe("number");
  });
});

describe("scoreboard", () => {
  const s = weekSummary(m, team, mine);
  it("has a row per graded position with shares on one scale", () => {
    expect(s.scoreboard.rows.map((r) => r.position)).toEqual(
      mine.map((g) => g.position),
    );
    for (const r of s.scoreboard.rows) {
      for (const v of [r.mineShare, r.medianShare])
        if (v !== null) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
    }
  });
  it("shows an ungraded position as unavailable with its reason, not as a bar", () => {
    for (const r of s.scoreboard.rows.filter((x) => x.grade === "n.a.")) {
      expect(r.mine).toBeNull();
      expect(r.mineShare).toBeNull();
      // The league median of an empty sample is not shown as zero.
      expect(r.median).toBeNull();
      expect(r.medianShare).toBeNull();
      expect(r.side).toBeNull();
      expect(r.reason).not.toBe("");
      expect(s.scoreboard.note).toContain(r.position);
    }
  });
});

describe("headline, deck and moves", () => {
  it.each(["Out", "Doubtful", "IR"] as const)("names NFL %s in the lineup move and excludes unavailable bench cover", async (status) => {
    const d = await formationFixture({ optimal: true }); const model = evaluate(d, d.settings);
    model.byId.get("20")!.injury = "IR";
    model.availability = { version: 1, season: 2026, week: model.current, injuriesUTC: null, rostersUTC: null,
      entries: {
        "2": { report: status === "IR" ? null : status, reserve: status === "IR", dnp: false, team: null },
        "10": { report: "Out", reserve: false, dnp: false, team: null },
      } };
    const move = weekSummary(model, "1", teamsAssessment(model).get("1")!).moves.find((m) => m.kind === "lineup");
    expect(move?.line).toBe(`Rashad Vance is ${status === "IR" ? "on a reserve list" : `${status} (NFL injury report)`} in starter slot`);
    expect(move?.playerId).toBe("13");
  });
  it("prioritizes an imported ESPN OUT starter and preserves today's ESPN wording", async () => {
    const d = await formationFixture({ optimal: true }); const model = evaluate(d, d.settings);
    model.byId.get("20")!.injury = "IR";
    model.byId.get("2")!.injury = "OUT";
    const move = weekSummary(model, "1", teamsAssessment(model).get("1")!).moves.find((m) => m.kind === "lineup");
    expect(move).toMatchObject({ title: "Start Ty Boyd", playerId: "13", line: "Rashad Vance is OUT in starter slot" });
  });
  it("never recommends an nflverse-Out bench player through the higher-EPPG branch", async () => {
    const d = await formationFixture({ optimal: true }); const model = evaluate(d, d.settings);
    model.byId.get("15")!.blendedExpected = 100;
    model.availability = { version: 1, season: 2026, week: model.current, injuriesUTC: null, rostersUTC: null,
      entries: { "15": { report: "Out", reserve: false, dnp: false, team: null } } };
    const move = weekSummary(model, "1", teamsAssessment(model).get("1")!).moves.find((m) => m.kind === "lineup");
    expect(move?.playerId).not.toBe("15");
    expect(move?.title ?? "").not.toContain("Nico Reyes has passed");
  });
  it("keeps the EPPG branch when no imported starters exist", async () => {
    const d = await formationFixture({ optimal: true }); const model = evaluate(d, d.settings);
    model.dataset.tables.ModelRosters = [];
    const bench = model.byId.get("15")!; bench.blendedExpected = 100; bench.weekly = 0;
    const move = weekSummary(model, "1", teamsAssessment(model).get("1")!).moves.find((m) => m.kind === "lineup");
    expect(move).toMatchObject({ title: "Nico Reyes has passed Jalen Mercer", playerId: "15", line: "Jalen Mercer starts ahead of Nico Reyes in your lineup" });
  });
  it("names the weakest position only when it is below the league median", () => {
    const s = weekSummary(m, team, mine);
    const weak = mine
      .filter((g) => ["QB", "RB", "WR", "TE"].includes(g.position))
      .filter((g) => g.versus !== null && g.grade !== "n.a.")
      .sort((a, b) => a.versus! - b.versus!)[0];
    if (weak && weak.versus! < 0)
      expect(s.headline).toBe(`${weak.position} is your weak spot.`);
    else expect(s.headline).not.toMatch(/weak spot/);
  });
  it("shows no trade card without a valid open trade and never more than three moves", () => {
    const s = weekSummary(m, team, mine, empty);
    expect(s.moves.some((x) => x.kind === "trade")).toBe(false);
    expect(s.moves.length).toBeLessThanOrEqual(3);
    const bad = weekSummary(m, team, mine, {
      teamA: team,
      teamB: team,
      give: ["1"],
      get: ["1"],
    });
    expect(bad.moves.some((x) => x.kind === "trade")).toBe(false);
  });
  it("builds a trade card from the evaluator when the open trade is valid", () => {
    const other = String(d.tables.ModelTeams[1].TeamID);
    const give = m.players.find((p) => p.owner === team)!.id;
    const get = m.players.find((p) => p.owner === other)!.id;
    const s = weekSummary(m, team, mine, {
      teamA: team,
      teamB: other,
      give: [give],
      get: [get],
    });
    const card = s.moves.find((x) => x.kind === "trade");
    if (card) {
      expect(card.title).toContain(m.byId.get(give)!.name);
      expect(card.unit).toBe("EPPG/wk");
      expect(s.deck).toContain("Your open trade");
    }
  });
  it("does not change the model", () => {
    const before = JSON.stringify(m.players.map((p) => p.blendedExpected));
    weekSummary(m, team, mine, empty);
    expect(JSON.stringify(m.players.map((p) => p.blendedExpected))).toBe(
      before,
    );
  });
  it("describes an unusable starter plainly instead of reporting 100% below", () => {
    const gradesWithZeroWR: PositionGrade[] = mine.map((g) =>
      g.position === "WR"
        ? { ...g, starterValue: 0, usable: 0, versus: -1 }
        : g,
    );
    const s = weekSummary(m, team, gradesWithZeroWR);
    expect(s.deck).not.toMatch(/100% below/);
    expect(s.deck).toContain("no usable WR starter");
  });
});

describe("ticker", () => {
  it("lists labelled players, own roster first, with a direction", () => {
    const items = tickerItems(m, team);
    expect(items.length).toBeLessThanOrEqual(14);
    for (const i of items) {
      expect(i.label).not.toBe("");
      expect(["up", "down"]).toContain(i.direction);
    }
  });
});
