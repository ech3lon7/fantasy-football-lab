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
});

test("nflverse audit panel explains absent data and still credits its sources", async ({ page }) => {
  await page.route("**/nflverse/*", (route) => route.fulfill({ status: 404, body: "not found" }));
  await seedLabelWhy(page);
  await page.goto("./#/lab/audits");
  const panel = page.getByRole("region", { name: "nflverse data", exact: true });
  await expect(panel.getByText("nflverse data not built (run npm run nflverse:fetch, or use the published site).", { exact: true })).toBeVisible();
  await expect(panel.getByText(credit, { exact: true })).toBeVisible();
});
