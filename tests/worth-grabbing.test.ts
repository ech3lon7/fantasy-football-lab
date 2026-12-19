import { beforeAll, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import { evaluate, type Model } from "../src/domain/valuation";
import { decodeGemFilters, defaultGemDraft, gemQuerySummary, screenGems, validateGemDraft, type GemDraft } from "../src/domain/gem-screening";
import { facetCounts, filtersPatch } from "../src/domain/view/scouting";
import { playerVerdicts } from "../src/domain/start-check";
import { worthGroups, worthOptions, type WorthGroup } from "../src/domain/worth-grabbing";

const NONE = { fundamentals: null, weather: null }, NOW = Date.parse("2026-11-12T12:00:00Z");
let m: Model;
beforeAll(async () => { const d = await swapFinderFixture(20); m = evaluate(d, d.settings); });
const query = (patch: Partial<GemDraft> = {}) => validateGemDraft({ ...defaultGemDraft("1"), pool: "All", position: "All", injured: true, ...patch }, ["1", "2"]);

it("sorts every yes into one group that agrees with the player card, and leaves out your own players", () => {
  const groups = worthGroups(m, NONE, "1", undefined, NOW);
  expect(groups.size).toBeGreaterThan(0);
  for (const p of m.players) {
    const verdicts = playerVerdicts(m, NONE, "1", undefined, p.id, NOW), group = groups.get(p.id);
    if (p.owner === "1" || verdicts?.roster.tone !== "good") { expect(group).toBeUndefined(); continue; }
    expect(group).toBe(verdicts.start.tone === "good" ? "Starter upgrade" : verdicts.roster.word === "Yes, worth a stash" ? "Stash" : "Depth");
  }
});

it("shows players from any chosen group, counts each option, and changes nothing when none is chosen", () => {
  const ids = m.players.slice(0, 6).map((p) => p.id), groups = new Map<string, WorthGroup>([[ids[0], "Starter upgrade"], [ids[1], "Depth"], [ids[2], "Depth"], [ids[3], "Stash"]]);
  const found = (worth?: string[]) => screenGems(m.players, query({ worth }).query!, groups).matches.map((r) => r.player.id).sort();
  expect(found(["Depth"])).toEqual([ids[1], ids[2]].sort());
  expect(found(["Depth", "Stash"])).toEqual([ids[1], ids[2], ids[3]].sort());
  expect(found([])).toHaveLength(m.players.length);
  expect(found()).toHaveLength(m.players.length);
  expect(screenGems(m.players, query({ worth: ["Depth"] }).query!).matches).toEqual([]);
  expect(facetCounts(m.players, query({ worth: ["Stash"] }).query!, groups)).toMatchObject({ total: 1, worth: { "Starter upgrade": 1, Depth: 2, Stash: 1 } });
});

it("survives saving, clears with a preset, ignores unknown saved groups and reads in the summary", () => {
  const saved = filtersPatch(query({ worth: ["Stash", "Starter upgrade"] }).query!);
  expect(saved.gemWorth).toBe("Starter upgrade,Stash");
  expect(decodeGemFilters(saved, "1").draft.worth).toEqual(["Starter upgrade", "Stash"]);
  expect(decodeGemFilters({ ...saved, gemWorth: "Nope,Depth" }, "1").draft.worth).toEqual(["Depth"]);
  expect(decodeGemFilters({ ...saved, ...filtersPatch(query().query!) }, "1").draft.worth).toBeUndefined();
  expect(gemQuerySummary(query({ worth: ["Depth", "Stash"] }).query!)).toContain("(Depth OR Stash)");
  expect(query({ worth: ["Nope"] }).errors.worth).toBeTruthy();
  expect(worthOptions).toEqual(["Starter upgrade", "Depth", "Stash"]);
});

it("drops a player once the nightly injury report rules him out, as the player card does", () => {
  const [id] = [...worthGroups(m, NONE, "1", undefined, NOW)].find(([x]) => m.byId.get(x)!.pos !== "D/ST")!;
  const entry = { report: "Out" as const, dnp: false, reserve: false, team: null };
  const hurt: Model = { ...m, availability: { version: 1, season: 2026, week: m.current, entries: { [id]: entry }, injuriesUTC: null, rostersUTC: null } };
  expect(playerVerdicts(hurt, NONE, "1", undefined, id, NOW)?.roster.word).toBe("Out");
  expect(worthGroups(hurt, NONE, "1", undefined, NOW).has(id)).toBe(false);
});
