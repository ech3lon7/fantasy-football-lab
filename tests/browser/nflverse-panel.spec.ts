import { expect, test } from "@playwright/test";
import { seedLabelWhy } from "./label-why-seed";

const sourceUTC = "2026-12-08T20:00:00Z";
const credit = "Data: nflverse (CC-BY 4.0) · Player IDs: DynastyProcess";

test("nflverse audit panel shows file freshness, coverage, unmatched names and credits", async ({ page }) => {
  const files: Record<string, unknown> = {
    "manifest.json": {
      version: 1, season: 2026, runUTC: sourceUTC, nflreadpy: "0.1.5",
      files: {
        "players.json": { status: "fresh", rows: 1, sourceUTC },
        "injuries.json": { status: "carried over", rows: 1, sourceUTC },
        "rosters.json": { status: "fresh", rows: 1, sourceUTC },
        "usage.json": { status: "missing", rows: 0, sourceUTC: null },
        "depth.json": { status: "fresh", rows: 1, sourceUTC },
      },
    },
    "players.json": [{ espn: "1", gsis: "g1", pfr: null, name: "Synthetic 1", pos: "RB", team: "TEST" }],
    "injuries.json": [{ gsis: "g1", week: 11, team: "TEST", report: null, practice: null, injury: null }],
    "rosters.json": [{ gsis: "g1", week: 11, team: "TEST", status: "ACT" }],
    "depth.json": { asOf: sourceUTC, rows: [{ team: "TEST", pos: "RB", rank: 1, espn: "1", gsis: "g1", name: "Synthetic 1" }] },
  };
  await page.route("**/nflverse/*", (route) => route.fulfill({
    contentType: "application/json", body: JSON.stringify(files[new URL(route.request().url()).pathname.split("/").at(-1)!]),
  }));
  await seedLabelWhy(page);
  await page.goto("./#/lab/audits");
  const panel = page.getByRole("region", { name: "nflverse data", exact: true });
  await expect(panel.getByRole("heading", { name: "nflverse data" })).toBeVisible();
  await expect(panel.getByRole("row")).toHaveCount(6);
  for (const [file, status] of [["players", "fresh"], ["injuries", "carried over"], ["rosters", "fresh"], ["depth", "fresh"]]) {
    const row = panel.getByRole("row").filter({ hasText: `${file}.json` });
    await expect(row.getByRole("cell")).toHaveText([`${file}.json`, status, "1", /Dec 8 \d{1,2}:\d{2} [AP]M/]);
  }
  await expect(panel.getByRole("row").filter({ hasText: "usage.json" }).getByRole("cell"))
    .toHaveText(["usage.json", "missing", "0", "—"]);
  await expect(panel.getByText("Rostered players matched: 1 of 2", { exact: true })).toBeVisible();
  await expect(panel.getByText("Unmatched: Synthetic 2", { exact: true })).toBeVisible();
  await expect(panel.getByText(credit, { exact: true })).toBeVisible();
  await expect(panel.getByText("Forecast: not built", { exact: true })).toBeVisible();
});

test("nflverse audit panel explains absent data and still credits its sources", async ({ page }) => {
  await page.route("**/nflverse/*", (route) => route.fulfill({ status: 404, body: "not found" }));
  await seedLabelWhy(page);
  await page.goto("./#/lab/audits");
  const panel = page.getByRole("region", { name: "nflverse data", exact: true });
  await expect(panel.getByText("nflverse data not built (run npm run nflverse:fetch, or use the published site).", { exact: true })).toBeVisible();
  await expect(panel.getByText(credit, { exact: true })).toBeVisible();
});

function forecastFiles(runUTC: string, unconfirmed: boolean): Record<string, unknown> {
  const now = new Date().toISOString();
  const row = { gsis: "g1", espn: "1", name: "Synthetic QB", pos: "QB", team: "TEST", opp: "OTHER", report: null,
    raw: 10, calibration: 1, depthMove: "unchanged", depthMultiplier: 1, model: 10,
    contrib: { base: 5, history: 1, usage: 1, lines: 1, qb: 1, other: 1 } };
  return {
    "manifest.json": { version: 1, season: 2026, runUTC: now, nflreadpy: "0.1.5", files: {
      ...Object.fromEntries(["players", "injuries", "rosters", "usage", "depth"].map((name) => [`${name}.json`, { status: "fresh", rows: 1, sourceUTC: now }])),
      "forecast.json": { status: "fresh", rows: 2, sourceUTC: now },
    } },
    "players.json": [{ espn: "1", gsis: "g1", pfr: null, name: "Synthetic 1", pos: "RB", team: "TEST" }],
    "injuries.json": [{ gsis: "g1", week: 11, team: "TEST", report: null, practice: null, injury: null }],
    "rosters.json": [{ gsis: "g1", week: 11, team: "TEST", status: "ACT" }],
    "usage.json": [{ gsis: "g1", week: 11, team: "TEST", opp: "OTHER", targets: 0, carries: null, receptions: 0, snapPct: null }],
    "depth.json": { asOf: now, rows: [{ team: "TEST", pos: "RB", rank: 1, espn: "1", gsis: "g1", name: "Synthetic 1" }] },
    "forecast.json": { version: 1, season: 2026, week: 14, runUTC, lightgbm: "4.7.0", trainingRows: 66278,
      calibration: { QB: [0.709, 1.134, 1.001] }, depthMultipliers: { unchanged: 1 }, credit: "Synthetic forecast",
      teams: [{ team: "TEST", expectedQB: "g1", previousQB: "g2", qbStatus: unconfirmed ? "unconfirmed" : "expected" },
        { team: "ABC", expectedQB: "g3", previousQB: "g3", qbStatus: "expected" }],
      rows: [{ ...row, qb: { expectedStarter: true, start: 12, bench: 2 } }, { ...row, gsis: "g2", espn: "2", name: "Synthetic WR", pos: "WR" }] },
  };
}

test("nflverse audit panel shows the fresh forecast and unconfirmed QB starter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const files = forecastFiles(new Date().toISOString(), true);
  await page.route("**/nflverse/*", (route) => route.fulfill({
    contentType: "application/json", body: JSON.stringify(files[new URL(route.request().url()).pathname.split("/").at(-1)!]),
  }));
  await seedLabelWhy(page);
  await page.goto("./#/lab/audits");
  const panel = page.getByRole("region", { name: "nflverse data", exact: true });
  await expect(panel.getByText(/^Forecast for Week 14: 2 players, built [A-Z][a-z]{2} \d{1,2} \d{1,2}:\d{2} [AP]M, trained on 66,278 player-games · QB starter unconfirmed: TEST$/)).toBeVisible();
  await expect(panel.getByRole("row")).toHaveCount(7);
  await panel.screenshot({ path: "test-results/p1-lab-audits-desktop.png", animations: "disabled" });
});

test("nflverse audit panel flags a forecast older than 36 hours", async ({ page }) => {
  const files = forecastFiles("2020-01-01T00:00:00Z", false);
  await page.route("**/nflverse/*", (route) => route.fulfill({
    contentType: "application/json", body: JSON.stringify(files[new URL(route.request().url()).pathname.split("/").at(-1)!]),
  }));
  await seedLabelWhy(page);
  await page.goto("./#/lab/audits");
  const panel = page.getByRole("region", { name: "nflverse data", exact: true });
  await expect(panel.getByText(/^Forecast for Week 14: 2 players, built .+, trained on 66,278 player-games · older than 36 hours$/)).toBeVisible();
});
