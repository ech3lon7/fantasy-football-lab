import { afterEach, expect, it, vi } from "vitest";
import { loadNflverseData, type NflverseData } from "../src/storage/nflverse-data";

const time = "2026-12-08T20:00:00Z";
function files(): Record<string, unknown> {
  return {
    "manifest.json": {
      version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5",
      files: Object.fromEntries(["players", "injuries", "rosters", "usage", "depth"].map((name) =>
        [`${name}.json`, { status: "fresh", rows: 1, sourceUTC: time }])),
    },
    "players.json": [{ espn: "1", gsis: "g1", pfr: null, name: "Synthetic", pos: "K", team: null }],
    "injuries.json": [{ gsis: "g1", week: 11, team: "TEST", report: null, practice: null, injury: null }],
    "rosters.json": [{ gsis: "g1", week: 11, team: "TEST", status: "ACT" }],
    "usage.json": [{ gsis: "g1", week: 11, team: "TEST", opp: "OTHER", targets: 0, carries: null, receptions: 0, snapPct: null }],
    "depth.json": { asOf: time, rows: [{ team: "TEST", pos: "K", rank: 1, espn: null, gsis: null, name: "Synthetic" }] },
  };
}
function serve(data: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
    ok: url.split("/").at(-1)! in data,
    json: async () => {
      const value = data[url.split("/").at(-1)!];
      if (value instanceof Error) throw value;
      return value;
    },
  })));
}
afterEach(() => vi.unstubAllGlobals());

it("returns null when the manifest is missing, invalid, or unfetchable", async () => {
  serve({});
  expect(await loadNflverseData()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  serve({ "manifest.json": { version: 2 } });
  expect(await loadNflverseData()).toBeNull();
  vi.mocked(fetch).mockRejectedValue(Error("offline"));
  expect(await loadNflverseData()).toBeNull();
});

it("loads all five files from BASE_URL and preserves null, zero and timestamps", async () => {
  const data = files();
  serve(data);
  const loaded = await loadNflverseData();
  expect(loaded).toEqual({
    manifest: data["manifest.json"], players: data["players.json"], injuries: data["injuries.json"],
    rosters: data["rosters.json"], usage: data["usage.json"], depth: data["depth.json"], forecast: null,
  });
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(fetch).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}nflverse/manifest.json`);
});

it("does not request a missing file and still loads carried-over files", async () => {
  const data = files();
  const manifest = data["manifest.json"] as NflverseData["manifest"];
  manifest.files["injuries.json"] = { status: "missing", rows: 0, sourceUTC: null };
  manifest.files["players.json"].status = "carried over";
  serve(data);
  const loaded = await loadNflverseData();
  expect(loaded?.injuries).toBeNull();
  expect(loaded?.players).toEqual(data["players.json"]);
  expect(fetch).not.toHaveBeenCalledWith(`${import.meta.env.BASE_URL}nflverse/injuries.json`);
});

it.each(["players", "injuries", "rosters", "usage", "depth"] as const)(
  "isolates invalid JSON and invalid shapes in %s from the other files", async (name) => {
    for (const invalid of [new SyntaxError("invalid JSON"), { invalid: true }]) {
      const data = files();
      data[`${name}.json`] = invalid;
      serve(data);
      const loaded = await loadNflverseData();
      expect(loaded?.[name]).toBeNull();
      for (const other of ["players", "injuries", "rosters", "usage", "depth"] as const)
        if (other !== name) expect(loaded?.[other]).toEqual(data[`${other}.json`]);
    }
  },
);

function withForecast() {
  const data = files();
  const manifest = data["manifest.json"] as NflverseData["manifest"];
  manifest.files["forecast.json"] = { status: "fresh", rows: 2, sourceUTC: time };
  const row = { gsis: "g1", espn: "1", name: "Synthetic QB", pos: "QB" as const, team: "TEST", opp: "OTHER", report: null,
    raw: 10, calibration: 1, depthMove: "unchanged" as const, depthMultiplier: 1, model: 10,
    contrib: { base: 5, history: 1, usage: 1, lines: 1, qb: 1, other: 1 } };
  data["forecast.json"] = { version: 1, season: 2026, week: 14, runUTC: time, lightgbm: "4.7.0", trainingRows: 66278,
    calibration: { QB: [0.709, 1.134, 1.001] }, depthMultipliers: { unchanged: 1 }, credit: "Synthetic forecast",
    teams: [{ team: "TEST", expectedQB: "g1", previousQB: "g1", qbStatus: "expected" }],
    rows: [{ ...row, qb: { expectedStarter: true, start: 12, bench: 2 } }, { ...row, gsis: "g2", espn: "2", name: "Synthetic WR", pos: "WR" }] };
  return data;
}

it("accepts older manifests without a forecast and does not fetch it", async () => {
  serve(files());
  expect((await loadNflverseData())?.forecast).toBeNull();
  expect(fetch).not.toHaveBeenCalledWith(`${import.meta.env.BASE_URL}nflverse/forecast.json`);
});

it("loads a valid two-row forecast with an optional QB block", async () => {
  const data = withForecast(); serve(data);
  expect((await loadNflverseData())?.forecast).toEqual(data["forecast.json"]);
});

it("isolates a forecast with a kicker position as null", async () => {
  const data = withForecast();
  (data["forecast.json"] as { rows: { pos: string }[] }).rows[0].pos = "K";
  serve(data);
  const loaded = await loadNflverseData();
  expect(loaded?.forecast).toBeNull();
  expect(loaded?.players).toEqual(data["players.json"]);
});

it("does not fetch a missing forecast", async () => {
  const data = withForecast();
  (data["manifest.json"] as NflverseData["manifest"]).files["forecast.json"] = { status: "missing", rows: 0, sourceUTC: null };
  serve(data);
  expect((await loadNflverseData())?.forecast).toBeNull();
  expect(fetch).not.toHaveBeenCalledWith(`${import.meta.env.BASE_URL}nflverse/forecast.json`);
});

it("loads the fundamentals file only when the manifest lists it", async () => {
  const data = files();
  serve(data);
  expect(await loadNflverseData()).not.toHaveProperty("fundamentals");
  const manifest = data["manifest.json"] as NflverseData["manifest"];
  manifest.files["fundamentals.json"] = { status: "fresh", rows: 1, sourceUTC: time };
  const doc = {
    version: 1, season: 2026, week: 15, runUTC: time, credit: "test", trainingRows: 10, base: { RB: 9.5 },
    stats: { RB: [{ key: "tshare", group: "Role", label: "Target share, season", format: "pct", ranked: true }] }, playRates: { Full: 92 },
    rows: [{
      gsis: "g1", espn: "1", name: "Synthetic", pos: "RB", team: "TEST", opp: "OTHER", total: null,
      groups: { Role: 0.5, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": -0.2 },
      stats: [[null, null, 0]], plays: { text: "Out", rate: 0 }, situations: [], since: null,
    }],
  };
  serve({ ...data, "fundamentals.json": doc });
  expect((await loadNflverseData())?.fundamentals).toEqual(doc);
  serve({ ...data, "fundamentals.json": { ...doc, rows: [{ ...doc.rows[0], stats: [[0, 0]] }] } });
  expect((await loadNflverseData())?.fundamentals).toBeNull();
  manifest.files["fundamentals.json"] = { status: "missing", rows: 0, sourceUTC: null };
  serve({ ...data, "fundamentals.json": doc });
  expect((await loadNflverseData())?.fundamentals).toBeNull();
  expect(fetch).not.toHaveBeenCalledWith(`${import.meta.env.BASE_URL}nflverse/fundamentals.json`);
});

it("reads the Next Gen Stats file when it is listed and keeps missing numbers missing", async () => {
  const data = files(), manifest = data["manifest.json"] as NflverseData["manifest"];
  manifest.files["nextgen.json"] = { status: "fresh", rows: 1, sourceUTC: time };
  const nextGen = { version: 2, season: 2026, week: 16, runUTC: time, credit: "NFL Next Gen Stats, from nflverse",
    receiving: [{ gsis: "g1", week: 15, targets: 6, catches: 0, depth: 9.5, sep: 3, yacx: null }], rushing: [], passing: [] };
  data["nextgen.json"] = nextGen;
  serve(data);
  expect((await loadNflverseData())?.nextGen).toEqual(nextGen);
  data["nextgen.json"] = { version: 1, season: 2026, week: 16, runUTC: time, credit: "", receiving: [], rushing: [], passing: [] };
  expect((await loadNflverseData())?.nextGen).toBeNull();
});
