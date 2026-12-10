import { expect, it } from "vitest";
import { availabilitySnapshotSchema, availabilityTag, buildAvailability, playerAvailability, type AvailabilitySnapshot } from "../src/domain/availability";
import { evaluate } from "../src/domain/valuation";
import type { NflverseData } from "../src/storage/nflverse-data";
import { fixture } from "./fixtures";

const time = "2026-12-09T09:00:00Z";
function data(): NflverseData {
  const fresh = { status: "fresh" as const, rows: 1, sourceUTC: time };
  return {
    manifest: { version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5", files: {
      "players.json": fresh, "injuries.json": fresh, "rosters.json": fresh, "usage.json": fresh, "depth.json": fresh,
    } },
    players: [{ espn: "1", gsis: "g1", pfr: null, name: "Synthetic 1", pos: "RB", team: "TEST" }],
    injuries: [{ gsis: "g1", week: 6, team: "TEST", report: "Questionable", practice: "Did Not Participate In Practice", injury: null }],
    rosters: [{ gsis: "g1", week: 6, team: "TEST", status: "ACT" }], usage: null, depth: null, forecast: null,
  };
}
it("returns empty for absent data, another season, absent players or neither weekly file", () => {
  expect(buildAvailability(null, 2026, 6)).toBe("");
  expect(buildAvailability(data(), 2025, 6)).toBe("");
  expect(buildAvailability({ ...data(), players: null }, 2026, 6)).toBe("");
  expect(buildAvailability({ ...data(), injuries: null, rosters: null }, 2026, 6)).toBe("");
});
it("maps GSIS to ESPN, filters the week, skips unmatched rows and detects DNP", () => {
  const d = data();
  d.injuries!.push({ ...d.injuries![0], gsis: "unmatched" }, { ...d.injuries![0], week: 5, report: "Out" });
  d.rosters!.push({ ...d.rosters![0], gsis: "unmatched" }, { ...d.rosters![0], week: 5, status: "RES" });
  const snapshot = availabilitySnapshotSchema.parse(JSON.parse(buildAvailability(d, 2026, 6)));
  expect(snapshot).toEqual({ version: 1, season: 2026, week: 6, injuriesUTC: time, rostersUTC: time,
    entries: { "1": { report: "Questionable", dnp: true, reserve: false, team: "TEST" } } });
  expect(JSON.parse(buildAvailability(d, 2026, 7)).entries).toEqual({});
});
it("uses only RES for reserve and supplies missing parts without treating practice alone as a status", () => {
  const d = data();
  d.injuries![0].report = null;
  expect(JSON.parse(buildAvailability({ ...d, rosters: null }, 2026, 6)).entries["1"])
    .toEqual({ report: null, dnp: true, reserve: false, team: null });
  for (const status of ["ACT", "DEV", "INA", "CUT", "RET", "EXE", "TRD", "RES"]) {
    d.rosters![0].status = status;
    expect(JSON.parse(buildAvailability({ ...d, injuries: null }, 2026, 6)).entries["1"])
      .toEqual({ report: null, dnp: false, reserve: status === "RES", team: "TEST" });
  }
  d.injuries![0].report = "Other";
  d.injuries![0].practice = "Limited Participation in Practice";
  expect(JSON.parse(buildAvailability(d, 2026, 6)).entries["1"]).toMatchObject({ report: null, dnp: false });
});
it("ignores missing snapshots, week mismatches, D/ST and missing entries", async () => {
  const d = await fixture(); const m = evaluate(d, d.settings), p = m.players[0];
  expect(playerAvailability(m, p)).toBeNull();
  Object.assign(m, { availability: JSON.parse(buildAvailability(data(), 2026, m.current + 1)) });
  expect(playerAvailability(m, p)).toBeNull();
  Object.assign(m, { availability: JSON.parse(buildAvailability(data(), 2026, m.current)) });
  expect(playerAvailability(m, { ...p, pos: "D/ST" })).toBeNull();
  expect(playerAvailability(m, { ...p, id: "missing" })).toBeNull();
});
it("prioritizes reserve, keeps each source time, normalizes team aliases and flags a changed team", async () => {
  const d = await fixture(); const m = evaluate(d, d.settings), p = m.players[0];
  const snapshot: AvailabilitySnapshot = JSON.parse(buildAvailability(data(), 2026, m.current));
  Object.assign(m, { availability: snapshot });
  for (const [workbook, roster] of [["LAR", "LA"], ["WSH", "WAS"]]) {
    p.nfl = workbook; snapshot.entries[p.id].team = roster;
    expect(playerAvailability(m, p)).toMatchObject({ teamNow: null, sourceUTC: time });
  }
  p.nfl = "LV"; snapshot.entries[p.id].team = "MIN";
  expect(playerAvailability(m, p)).toEqual({ status: "Questionable", dnp: true, teamNow: "MIN", sourceUTC: time });
  snapshot.entries[p.id].reserve = true; snapshot.rostersUTC = "2026-12-08T09:00:00Z";
  expect(playerAvailability(m, p)).toMatchObject({ status: "IR", sourceUTC: snapshot.rostersUTC });
  snapshot.entries[p.id].reserve = false; snapshot.entries[p.id].report = null;
  expect(playerAvailability(m, p)).toMatchObject({ status: null, sourceUTC: null, teamNow: "MIN" });
});
it("returns the four tag texts and explanation titles, or null without a status", async () => {
  const d = await fixture(); const m = evaluate(d, d.settings), p = m.players[0];
  const snapshot: AvailabilitySnapshot = JSON.parse(buildAvailability(data(), 2026, m.current));
  Object.assign(m, { availability: snapshot });
  for (const [report, text] of [["Out", "Out"], ["Doubtful", "Doubt"], ["Questionable", "Q"]] as const) {
    snapshot.entries[p.id].report = report;
    expect(availabilityTag(m, p)).toMatchObject({ text, title: expect.stringContaining(report) });
  }
  snapshot.entries[p.id].reserve = true;
  expect(availabilityTag(m, p)).toMatchObject({ text: "IR", title: expect.stringContaining("On a reserve list (nflverse roster, updated ") });
  snapshot.entries[p.id].reserve = false; snapshot.entries[p.id].report = null;
  expect(availabilityTag(m, p)).toBeNull();
});

it("evaluate validates availability and preserves the raw snapshot without storing it in the dataset", async () => {
  const d = await fixture();
  const raw = buildAvailability(data(), 2026, 6);
  expect(evaluate(d, d.settings, { availability: raw })).toMatchObject({ availabilityRaw: raw, availability: JSON.parse(raw) });
  for (const invalid of ["", "not json", JSON.stringify({ version: 2 }), JSON.stringify({ ...JSON.parse(raw), entries: { "1": { report: "Other" } } })]) {
    expect(evaluate(d, d.settings, { availability: invalid })).toMatchObject({ availabilityRaw: invalid, availability: null });
  }
  expect(d).not.toHaveProperty("availability");
});
