import { beforeAll, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import { evaluate, type Model } from "../src/domain/valuation";
import type { Dataset } from "../src/domain/contracts";
import { fundamentalsSchema, weatherSchema } from "../src/storage/nflverse-data";
import type { FundamentalsRow } from "../src/domain/fundamentals";
import { headToHead, shortName } from "../src/domain/fundamentals";
import { saveStarterLineup } from "../src/domain/starter-lineups";
import { formationLineup } from "../src/domain/view/formation";
import { thingsToKnow } from "../src/domain/view/things-to-know";
import {
  addSummary, easternTime, hasStarted, playerVerdicts, setLineup, signsFor, startCheck, usableWeather, weatherSign,
  type CheckData, type FormLine, type Sign, type WeatherData,
  mppgOf,
} from "../src/domain/start-check";

// The synthetic team: QB 21.6 (bench 12.0), RB 13.5 and 11.4 (bench 11.2, 3.2), WR 11.0 and 10.2 (bench 6.4, 4.1), TE 14.6, FLEX 9.3.
// Everyone plays for MNE or RIV. Free agents beyond the ones a case keeps are removed.
const NOW = Date.parse("2026-11-12T12:00:00Z");
const NONE: CheckData = { fundamentals: null, weather: null };
let source: Dataset;
beforeAll(async () => { source = await swapFinderFixture(20); });

function model(keep: number[] = [], change: Record<number, Record<string, unknown>> = {}): Model {
  const d = structuredClone(source);
  d.tables.ModelPlayers = d.tables.ModelPlayers.filter((p) => p.OnTeamID !== 0 || keep.includes(Number(p.PlayerID)))
    .map((p) => {
      const next = { ...p, ...change[Number(p.PlayerID)] } as typeof p, shift = Number(next.Actual_PPG) - Number(p.Actual_PPG);
      // His weekly scores move with his average, so he keeps a scoring range.
      if (shift) for (const h of d.tables.ModelHistory) if (h.PlayerID === p.PlayerID) h.Points = Number(h.Points) + shift;
      return next;
    });
  return evaluate(d, d.settings);
}
// Every input to MPPG and Expected PPG at the same number, so both come out as that number.
const projected = (points: number) => ({ Current_Week_Projection: points, ESPN_Projected_PPG: points, ActualPoints: points * 9, Actual_PPG: points, Last3_PPG: points });
const lineupOf = (m: Model) => formationLineup(m, "1").lineup;

const defs = [
  { key: "tshare", group: "Role", label: "Target share, season", format: "pct", ranked: true, helps: true },
  { key: "r_tshare", group: "Role", label: "Target share, last 3", format: "pct", ranked: true, helps: true },
  { key: "cshare", group: "Role", label: "Carry share, season", format: "pct", ranked: true, helps: true },
  { key: "r_cshare", group: "Role", label: "Carry share, last 3", format: "pct", ranked: true, helps: true },
  { key: "snap_season", group: "Role", label: "Snap share, season", format: "pct", ranked: true, helps: true },
  { key: "r_snap", group: "Role", label: "Snap share, last 3", format: "pct", ranked: true, helps: true },
  { key: "exp_opp", group: "Role", label: "Workload, adjusted for the betting line", format: "num1", ranked: true, helps: true },
  { key: "total", group: "Game", label: "Game total", format: "num1", ranked: false, helps: true },
  { key: "ret_car", group: "Depends on", label: "Returning", format: "pct", ranked: false, helps: false },
  { key: "vac_car", group: "Depends on", label: "Carries out", format: "pct", ranked: false, helps: true },
];
type Stats = Record<string, [number | null, number | null, number]>;
function fundamentals(m: Model, rows: { id: string; pos: string; signs?: Sign[]; form?: FormLine[]; volume?: FundamentalsRow["volume"]; stash?: string; stats?: Stats; situations?: FundamentalsRow["situations"] }[]): CheckData {
  return {
    weather: null,
    fundamentals: fundamentalsSchema.parse({
      version: 1, season: 2026, week: m.current, runUTC: "2026-11-12T09:00:00Z", credit: "test", trainingRows: 1, base: {},
      stats: Object.fromEntries(["QB", "RB", "WR", "TE"].map((pos) => [pos, defs])), playRates: {},
      rows: rows.map((r) => ({
        gsis: `g${r.id}`, espn: r.id, name: m.byId.get(r.id)!.name, pos: r.pos, team: "DEN", opp: "LV", total: 10,
        groups: { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 },
        stats: defs.map((d) => r.stats?.[d.key] ?? [null, null, 0]), plays: { text: "Active", rate: null },
        situations: r.situations ?? [], since: null, signs: r.signs ?? [], ...(r.form ? { form: r.form } : {}), ...(r.volume ? { volume: r.volume } : {}), stash: r.stash ?? null,
      })),
    }),
  };
}
const strong: Sign = { key: "fill_in", level: "strong", title: "Lead Back is back", detail: "20.0 points a game in the 3 games Lead Back missed, 5.0 with him playing" };
const light: Sign = { key: "no_status", level: "light", title: "No game status yet", detail: "Limited in practice in the latest report" };
function weather(m: Model, game: Partial<WeatherData["games"][number]>): WeatherData {
  return weatherSchema.parse({
    version: 1, season: 2026, week: m.current, runUTC: "2026-11-12T09:00:00Z", credit: "test",
    games: [{ home: "MNE", away: "RIV", kickoffUTC: "2026-11-15T18:00:00Z", roof: "outdoors", temp: 50, wind: 5, gust: 8, snow: 0, rain: 0, ...game }],
  });
}

it("says nothing when no one is 2.0 better and there are no signs", () => {
  const m = model(), check = startCheck(m, NONE, "1", lineupOf(m), NOW);
  expect(check).toMatchObject({ flagged: [], gain: 0, headline: "No warnings.", clear: null });
  expect(check.slots.map((s) => s.verdict)).toEqual(Array(9).fill("ok"));
});

it("finds the swaps worth the most in total and never uses a player twice", () => {
  // Dunn (RB) at 14.0 helps RB2 by 2.6 and FLEX by 4.7; Osei (WR) at 13.0 helps WR2 by 2.8 and FLEX by 3.7.
  const m = model([], { 10: projected(14), 11: projected(13) }), check = startCheck(m, NONE, "1", lineupOf(m), NOW);
  expect(check.flagged.map((s) => [s.label, s.swap?.name, s.swap?.gain, s.swap?.source])).toEqual([
    ["FLEX", "Marquise Dunn", 4.7, "bench"], ["WR2", "Kofi Osei", 2.8, "bench"],
  ]);
  expect(check.headline).toBe("2 of your starters have a better option on your bench. Fixing both adds 7.5 points.");
  expect(check.clear).toBe("No warnings: Mercer, Whitfield, Vance, Okafor, Lamb, Sandoval, Summit Hawks.");
  // 1.9 is not enough.
  const close = model([], { 15: projected(23.5) });
  expect(startCheck(close, NONE, "1", lineupOf(close), NOW).flagged).toEqual([]);
});

it("offers a free agent only where the bench can't help, and counts a missing starter as zero", () => {
  const m = model([1007], { 1007: projected(14), 1: { InjuryStatus: "OUT" } });
  const check = startCheck(m, NONE, "1", lineupOf(m), NOW);
  expect(check.flagged.map((s) => [s.label, s.swap?.name, s.swap?.gain, s.swap?.source])).toEqual([
    ["QB", "Nico Reyes", 12, "bench"], ["FLEX", "Free RB 7", 4.7, "free agent"],
  ]);
  expect(check.flagged[0].reasons).toEqual([{ who: "Mercer", text: "Out." }]);
  expect(check.headline).toContain("on your bench or in free agency");
});

it("separates risky starters from ones to check, strongest first", () => {
  const m = model(), data = fundamentals(m, [{ id: "3", pos: "RB", signs: [light, strong] }, { id: "4", pos: "WR", signs: [light] }, { id: "6", pos: "TE", signs: [{ ...light, level: "good" }] }]);
  const check = startCheck(m, data, "1", lineupOf(m), NOW);
  expect(check.flagged.map((s) => [s.name, s.verdict, s.reasons.length])).toEqual([["Avery Whitfield", "risky", 2], ["Dante Okafor", "check", 1]]);
  expect(check.flagged[0].reasons[0]).toEqual({ who: null, text: "Lead Back is back. 20.0 points a game in the 3 games Lead Back missed, 5.0 with him playing." });
  expect(check.headline).toBe("One starter is risky. One to check before kickoff.");
});

it("names the next option when the suggested player may sit", () => {
  const m = model([], { 10: projected(14), 11: projected(10) }), data = fundamentals(m, [{ id: "10", pos: "RB", signs: [light] }]);
  const [flex] = startCheck(m, data, "1", lineupOf(m), NOW).flagged;
  expect(flex).toMatchObject({ label: "FLEX", swap: { name: "Marquise Dunn" } });
  expect(flex.reasons).toEqual([{ who: "Dunn", text: "No game status yet. Limited in practice in the latest report. If he sits, Kofi Osei is next at 10.0." }]);
  const alone = model([], { 10: projected(14) });
  expect(startCheck(alone, fundamentals(alone, [{ id: "10", pos: "RB", signs: [light] }]), "1", lineupOf(alone), NOW).flagged[0].reasons[0].text).toMatch(/If he sits, keep Cole Brannigan\.$/);
});

it("leaves out players whose games have started", () => {
  const m = model([], { 10: projected(14) }), started = { fundamentals: null, weather: weather(m, { away: "OTH", kickoffUTC: "2026-11-12T01:15:00Z" }) };
  const check = startCheck(m, started, "1", lineupOf(m), NOW);
  // Dunn has played, so he is not suggested; only the RIV starters can still change.
  expect(check.flagged).toEqual([]);
  expect(check.slots.filter((s) => s.verdict === "ok").map((s) => s.name)).toEqual(["Avery Whitfield", "Felipe Andrade"]);
  expect(check.clear).toMatch(/^Already played: Mercer/);
  expect(playerVerdicts(m, started, "1", undefined, "10", NOW)!.start.word).toBe("Already played");
  expect(hasStarted(m, null, m.byId.get("1")!, NOW)).toBe(false);
  expect(easternTime("2026-09-13 13:00")).toBe(Date.parse("2026-09-13T17:00:00Z"));
  expect(easternTime("2026-12-20 13:00")).toBe(Date.parse("2026-12-20T18:00:00Z"));
});

it("warns about cold and wind outdoors, and softens it when the roof may be closed", () => {
  const m = model(), qb = m.byId.get("1")!, rb = m.byId.get("2")!, wr = m.byId.get("4")!;
  const at = (game: Partial<WeatherData["games"][number]>, p = qb) => { const s = weatherSign(weather(m, game), p); return s && [s.level, s.title]; };
  expect(at({ temp: 25 })).toEqual(["strong", "Freezing game"]);
  expect(at({ temp: 26 })).toBeNull();
  expect(at({ temp: 20 }, wr)).toEqual(["light", "Freezing game"]);
  expect(at({ wind: 15 })).toEqual(["light", "Windy game"]);
  expect(at({ wind: 25 }, wr)).toEqual(["strong", "Very windy game"]);
  expect(at({ wind: 30, temp: 10 }, rb)).toBeNull();
  expect(at({ temp: 10, roof: "indoors" })).toBeNull();
  expect(at({ wind: 25, roof: "retractable" })).toEqual(["light", "Very windy game"]);
  expect(usableWeather(weather(m, {}), m)).not.toBeNull();
  expect(usableWeather({ ...weather(m, {}), week: m.current + 1 }, m)).toBeNull();
  expect(signsFor(model([], { 1: { InjuryStatus: "OUT" } }), { ...NONE, weather: weather(m, { temp: 10 }) }, model([], { 1: { InjuryStatus: "OUT" } }).byId.get("1")!)).toEqual([]);
});

it("opens on the ESPN lineup when the saved one is old or no longer fits the team", () => {
  const m = model(), ids = lineupOf(m).map((s) => s.playerId!).filter((id) => id !== "7").concat("10");
  const saved = JSON.parse(saveStarterLineup(m, "1", ids));
  expect(formationLineup(m, "1", JSON.stringify(saved))).toMatchObject({ source: "Your saved lineup", note: null });
  const old = structuredClone(saved); old.teams["1"].week = 9;
  expect(formationLineup(m, "1", JSON.stringify(old))).toMatchObject({ source: "Your ESPN lineup", errors: [], note: "Your saved lineup is from Week 9, so this shows your ESPN lineup." });
  const gone = model([], { 10: { OnTeamID: 2 } });
  expect(formationLineup(gone, "1", JSON.stringify(saved))).toMatchObject({ source: "Your ESPN lineup", errors: [], note: "Your saved lineup no longer fits your roster, so this shows your ESPN lineup." });
  const shown = setLineup(m, "1", JSON.stringify(saved));
  expect([shown.source, shown.rows.find((r) => r.slot === "FLEX")!.player!.name, shown.rows.length]).toEqual(["Your saved lineup", "Marquise Dunn", 9]);
});

it("judges starting and picking up separately", () => {
  const m = model([1001, 1007, 1013]);
  const of = (id: string, data = NONE) => playerVerdicts(m, data, "1", undefined, id, NOW)!;
  // Starts: 14.0 beats Dunn, who would be the FLEX in the best lineup.
  expect(of("1013")).toMatchObject({ start: { tone: "good", word: "Yes" }, roster: { question: "Pick up", tone: "good", chip: "Pick up, for depth" } });
  expect(of("1013").start.text).toBe("14.0, ahead of Marquise Dunn at 11.2.");
  // Depth only: 8.0 expected against Boyd at 3.2.
  expect(of("1007").start).toMatchObject({ tone: "bad", text: "Marquise Dunn gives you 11.2, against 8.0." });
  expect(of("1007").roster).toMatchObject({ word: "Yes, for depth", short: "Better than Ty Boyd, your weakest bench RB, at 3.2." });
  expect(of("1007").roster.text).toMatch(/^8\.0 a game expected from here\. Ty Boyd, .+ is at 3\.2\. Seven weeks left after this one\.$/);
  // Neither, unless he has a tested breakout sign.
  expect(of("1001").roster).toMatchObject({ tone: "bad", chip: "Not an upgrade", short: "No better than Ty Boyd at 3.2." });
  expect(of("1001", fundamentals(m, [{ id: "1001", pos: "RB", signs: [strong] }])).roster.short).toBe("Lead Back is back.");
  expect(of("1001", fundamentals(m, [{ id: "1001", pos: "RB", signs: [light] }])).roster.short).toBe("No better than Ty Boyd at 3.2.");
  expect(of("1001", fundamentals(m, [{ id: "1001", pos: "RB", stash: "His share of the carries is up: 40% lately" }])).roster).toMatchObject({ tone: "good", chip: "Worth a stash" });
  expect(of("1013", fundamentals(m, [{ id: "1013", pos: "RB", signs: [strong] }])).start.word).toBe("Yes, but risky");
  // Your own players: "No" only when a free agent at the position is at least 1.0 better (14.0 here).
  expect(of("2").roster).toMatchObject({ question: "Keep", tone: "bad", word: "No" });
  // Both players are named, so "he" never reads as the free agent.
  const two = m.byId.get("2")!, last = shortName(two.name);
  expect(of("2").roster.text).toMatch(new RegExp(`^[^.]+, a free agent, should score more: 14\\.0 a game against ${last}'s \\d+\\.\\d\\. `));
  const stashed = of("2", fundamentals(m, [{ id: "2", pos: two.pos, stash: "His share of the targets is up: 20% lately" }])).roster;
  expect(stashed).toMatchObject({ tone: "good", word: "Yes" });
  expect(stashed.text).toMatch(new RegExp(`^As a stash\\. [^.]+, a free agent, should score more: 14\\.0 a game against ${last}'s \\d+\\.\\d\\. Keep ${last} because his share of the targets is up: 20% lately\\. `));
  expect(of("3").roster).toMatchObject({ question: "Keep", tone: "good", word: "Yes" });
  const gap = (points: number) => playerVerdicts(model([1013], { 3: projected(points) }), NONE, "1", undefined, "3", NOW)!.roster.word;
  expect([gap(13), gap(13.1)]).toEqual(["No", "Yes"]);
  expect(of("4").roster).toMatchObject({ question: "Keep", tone: "good", word: "Yes" });
  // Not on an NFL team: no MPPG with that reason, and "No" whoever owns him. His Expected PPG is unchanged.
  for (const id of ["2", "1013"]) {
    const p = m.byId.get(id)!, nfl = p.nfl, eppg = p.blendedExpected;
    p.nfl = "FA";
    const fresh = { ...m, byId: new Map(m.byId) } as Model, verdicts = playerVerdicts(fresh, NONE, "1", undefined, id, NOW)!;
    expect(verdicts.roster).toMatchObject({ tone: "bad", word: "No", text: "Not on an NFL team.", chip: "No NFL team" });
    expect(mppgOf(fresh, p)).toMatchObject({ value: null, reason: "Not on an NFL team" });
    expect(p.blendedExpected).toBe(eppg);
    p.nfl = nfl;
  }
  const theirs = m.players.find((p) => p.owner === "2")!;
  expect(of(theirs.id).roster.question).toBe("Trade for");
  expect(playerVerdicts(m, NONE, "", undefined, "1", NOW)).toBeNull();
});

it("gives an injured free agent no yes or no, and never recommends him over your player", () => {
  const m = model([1013], { 1013: { InjuryStatus: "OUT" } });
  expect(playerVerdicts(m, NONE, "1", undefined, "1013", NOW)!.roster).toMatchObject({ tone: "none", word: "Out" });
  expect(playerVerdicts(m, NONE, "1", undefined, "2", NOW)!.roster.tone).toBe("good");
});

it("summarises an add in one colour", () => {
  const m = model([1001, 1013]), data = fundamentals(m, [{ id: "1001", pos: "RB", signs: [strong] }]);
  const bad = addSummary(m, data, "1", undefined, "1001", NOW)!;
  expect(bad.tone).toBe("bad");
  expect(bad.lines).toHaveLength(3);
  expect(bad.lines[0]).toBe("He wouldn't start for you: Marquise Dunn gives you 11.2, against 2.0.");
  expect(bad.short).toBe("Not an upgrade. Lead Back is back.");
  expect(addSummary(m, data, "1", undefined, "1013", NOW)!.tone).toBe("good");
});

it("lists warnings, then what moves his score by 0.3 or more, once per stat", () => {
  const m = model(), back: Sign = { key: "teammate_back", level: "light", title: "Lead Back may return", detail: "Usually gets 54% of the carries", stat: "ret_car", points: -1.47 };
  const stats: Stats = {
    tshare: [0.18, 3, 2], r_tshare: [0.17, 6, 0.9], cshare: [0.15, 60, -0.6], r_cshare: [0.1, 80, -0.4], snap_season: [0.37, 50, -0.2], r_snap: [0.29, 62, -0.3],
    total: [48.5, null, 0.2], ret_car: [0.54, null, -1.47], vac_car: [0.3, null, 1],
  };
  const situations: FundamentalsRow["situations"] = [{ key: "car_out", label: "Lead RB out", effect: 24, who: ["Other Back (30% of carries)"], chip: true }];
  const lines = thingsToKnow(m, fundamentals(m, [{ id: "2", pos: "RB", signs: [back], stats, situations }]), "2");
  expect(lines.map((l) => [l.tone, l.title, l.detail, l.points])).toEqual([
    ["bad", "Lead Back may return", "Usually gets 54% of the carries", -1.47],
    ["good", "18% of Denver's targets", "3rd among RBs", 2.9],
    ["bad", "Only 10% of carries lately", "80th among RBs", -1],
    ["good", "Other Back is out", "30% of the carries are up for grabs", 1],
    ["bad", "Snaps are slipping", "29% in his last 3 games, 37% for the season", -0.5],
  ]);
  expect(thingsToKnow(m, NONE, "2")).toEqual([]);
});

const form = (key: string, tone: "good" | "bad", title: string, detail: string): FormLine => ({ key, tone, title, detail });
const slump = form("scoring_down", "bad", "Scoring is down", "10.5 points a game in his last 3, 17.4 for the season. 14% of targets lately, 21% for the season");
const surge = form("scoring_up", "good", "Scoring is up", "19.2 points a game in his last 3, 12.4 for the season. His role is the same");
const missed = form("missed", "bad", "Missed Weeks 12 and 13", "One game since");

it("shows each swap's win chance and the case against it, without changing the swap", () => {
  const m = model([], { 10: projected(14) }), plain = startCheck(m, NONE, "1", lineupOf(m), NOW).flagged[0], starter = plain.playerId!;
  const data = fundamentals(m, [{ id: "10", pos: "RB", form: [slump, missed, { ...surge, key: "role_up" }] }, { id: starter, pos: "WR", form: [surge, missed] }]);
  const [swap] = startCheck(m, data, "1", lineupOf(m), NOW).flagged;
  expect(plain.against).toEqual([]);
  expect({ ...swap, against: [] }).toEqual(plain);
  expect(swap.against).toEqual([
    { who: "Dunn", text: `${slump.title}. ${slump.detail}.` }, { who: "Dunn", text: "Missed Weeks 12 and 13. One game since." },
    { who: "Brannigan", text: `${surge.title}. ${surge.detail}.` },
  ]);
  // The same figure as the head-to-head.
  const odds = headToHead(m, null, "10", starter)!.mppg.odds!;
  expect(odds).toBe(`${swap.swap!.chance}% chance Dunn outscores Brannigan`);
  expect(swap.swap!.close).toBe(swap.swap!.chance! < 60);
  // A starter who is out has no case for staying in.
  const out = model([], { 10: projected(14), [starter]: { InjuryStatus: "OUT" } });
  const gone = startCheck(out, fundamentals(out, [{ id: starter, pos: "WR", form: [surge] }]), "1", lineupOf(out), NOW).flagged.find((s) => s.playerId === starter)!;
  expect(gone).toMatchObject({ verdict: "swap", against: [] });
});

it("shows no win chance for an empty spot or a starter who is out", () => {
  const m = model([], { 1: { InjuryStatus: "OUT" } });
  expect(startCheck(m, NONE, "1", lineupOf(m), NOW).flagged[0].swap).toMatchObject({ name: "Nico Reyes", chance: null, close: false });
});

it("keeps form as information: no verdict changes", () => {
  const m = model(), data = fundamentals(m, [{ id: "3", pos: "RB", form: [slump, missed] }]);
  expect(startCheck(m, data, "1", lineupOf(m), NOW)).toEqual(startCheck(m, NONE, "1", lineupOf(m), NOW));
  expect(playerVerdicts(m, data, "1", undefined, "3", NOW)).toEqual(playerVerdicts(m, NONE, "1", undefined, "3", NOW));
});

it("lists form after the warnings, and a workload that matches his own games", () => {
  const m = model(), stats: Stats = { tshare: [0.2, 5, 1.2], exp_opp: [9.6, 10, 2.8] };
  const of = (extra: object) => thingsToKnow(m, fundamentals(m, [{ id: "4", pos: "WR", stats, ...extra }]), "4").map((x) => [x.tone, x.title, x.detail]);
  const lines = of({ signs: [light], form: [slump, missed], volume: { targets: 7 } });
  expect(lines.map((x) => x[1])).toEqual(["No game status yet", "Scoring is down", "Missed Weeks 12 and 13", "About 7 targets expected", "20% of Denver's targets"]);
  expect(lines[3][2]).toBe("His points here also count the betting line");
  expect(of({ volume: { carries: 20, targets: 1 } })[0][1]).toBe("About 20 carries and 1 target expected");
  // A file from before v2.3.0 has no such number, so none is shown.
  expect(of({})[0][1]).toBe("A big workload is expected");
  // "His hot streak may cool off" already says that his scoring is up.
  const streak: Sign = { key: "breakout", level: "light", title: "His hot streak may cool off", detail: "x" };
  expect(of({ signs: [streak], form: [surge] }).map((x) => x[1])).not.toContain("Scoring is up");
  expect(of({ form: [surge] })[0]).toEqual(["good", surge.title, surge.detail]);
});
