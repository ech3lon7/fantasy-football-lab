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
    rosters: data["rosters.json"], usage: data["usage.json"], depth: data["depth.json"],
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
