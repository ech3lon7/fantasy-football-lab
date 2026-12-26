import { expect, test } from "@playwright/test";
import { seedFormation } from "./formation-seed";

for (const width of [1320, 375]) {
  test(`NFL roles beside positions and in the start check at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const time = "2026-12-09T09:00:00Z", fresh = (rows: number) => ({ status: "fresh", rows, sourceUTC: time }), missing = { status: "missing", rows: 0, sourceUTC: null };
    // Dunn, on the bench, has most of the work; a starter has a third of it. The other starter has no recent game.
    const work = { "10": 12, "2": 7 };
    const files: Record<string, unknown> = {
      "manifest.json": { version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5", files: {
        "players.json": fresh(2), "injuries.json": missing, "rosters.json": missing, "usage.json": fresh(8), "depth.json": missing,
      } },
      "players.json": Object.keys(work).map((id) => ({ espn: id, gsis: `g${id}`, pfr: null, name: id, pos: "RB", team: "MNE" })),
      "usage.json": [6, 7, 8, 9].flatMap((week) => Object.entries(work).map(([id, carries]) => ({
        gsis: `g${id}`, week, team: "MNE", opp: "RIV", targets: 0, carries, receptions: 0, snapPct: null,
      }))),
    };
    await page.route("**/nflverse/*", (route) => {
      const file = files[new URL(route.request().url()).pathname.split("/").at(-1)!];
      return file ? route.fulfill({ contentType: "application/json", body: JSON.stringify(file) }) : route.fulfill({ status: 404, body: "" });
    });
    await seedFormation(page);
    const starter = page.locator('.gd-fs[data-label="RB2"] .gd-fc-nm small');
    await expect(starter).toHaveText("RB 2 · MNE");
    await expect(page.locator('.gd-fs[data-label="RB1"] .gd-fc-nm small')).toHaveText("RB ? · RIV");
    await expect(page.locator('.gd-fs[data-label="TE"] .gd-fc-nm small')).toHaveText("TE ? · MNE");
    await expect(page.locator('.gd-fs[data-label="QB"] .gd-fc-nm small')).toHaveText("QB · MNE");
    const row = page.getByRole("region", { name: "Start check" }).locator(".gd-sc-row", { hasText: "better as a flex" });
    await expect(row).toContainText("RB 2 in MNE's split, better as a flex. Marquise Dunn is MNE's RB 1 and is at 11.2.");
    await expect(row).toContainText("Check first");
    const inside = await starter.evaluate((element) => {
      const text = element.getBoundingClientRect(), card = element.closest(".gd-fc")!.getBoundingClientRect();
      return text.left >= card.left && text.right <= card.right;
    });
    expect(inside).toBe(true);
    await page.locator(".gd-fm").screenshot({ path: `test-results/player-roles-${width}.png`, animations: "disabled" });
  });
}

test("the Story chart shows a QB's nightly pass attempts", async ({ page }) => {
  const time = "2026-12-09T09:00:00Z", fresh = (rows: number) => ({ status: "fresh", rows, sourceUTC: time }), missing = { status: "missing", rows: 0, sourceUTC: null };
  const files: Record<string, unknown> = {
    "manifest.json": { version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5", files: {
      "players.json": fresh(1), "injuries.json": missing, "rosters.json": missing, "usage.json": fresh(9), "depth.json": missing,
    } },
    "players.json": [{ espn: "1", gsis: "g1", pfr: null, name: "1", pos: "QB", team: "MNE" }],
    "usage.json": [1, 2, 3, 4, 5, 6, 7, 8, 9].map((week) => ({
      gsis: "g1", week, team: "MNE", opp: "RIV", targets: 0, carries: 0, receptions: 0, snapPct: null, attempts: 31,
    })),
  };
  await page.route("**/nflverse/*", (route) => {
    const file = files[new URL(route.request().url()).pathname.split("/").at(-1)!];
    return file ? route.fulfill({ contentType: "application/json", body: JSON.stringify(file) }) : route.fulfill({ status: 404, body: "" });
  });
  await seedFormation(page);
  await page.goto("./#/player/1");
  const card = page.getByRole("dialog");
  await card.getByRole("tab", { name: "Story" }).click();
  await card.locator(".stock-hit-area").first().hover();
  await expect(card).toContainText("Pass Att:31");
});

test("the Story tab opens with the Next Gen Stats reasons", async ({ page }) => {
  const time = "2026-12-09T09:00:00Z", fresh = (rows: number) => ({ status: "fresh", rows, sourceUTC: time }), missing = { status: "missing", rows: 0, sourceUTC: null };
  // Okafor, a Steady receiver, catches more than expected and adds yards all season.
  const files: Record<string, unknown> = {
    "manifest.json": { version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5", files: {
      "players.json": fresh(1), "injuries.json": missing, "rosters.json": missing, "usage.json": missing, "depth.json": missing, "nextgen.json": fresh(9),
    } },
    "players.json": [{ espn: "4", gsis: "g4", pfr: null, name: "Dante Okafor", pos: "WR", team: "MNE" }],
    "nextgen.json": { version: 2, season: 2026, week: 9, runUTC: time, credit: "NFL Next Gen Stats, from nflverse", rushing: [], passing: [],
      receiving: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((week) => ({ gsis: "g4", week, targets: 10, catches: 8, depth: 8, sep: 3, yacx: 1 })) },
  };
  await page.route("**/nflverse/*", (route) => {
    const file = files[new URL(route.request().url()).pathname.split("/").at(-1)!];
    return file ? route.fulfill({ contentType: "application/json", body: JSON.stringify(file) }) : route.fulfill({ status: 404, body: "" });
  });
  await seedFormation(page);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./#/player/4");
    const card = page.getByRole("dialog");
    await card.getByRole("tab", { name: "Story" }).click();
    const line = card.getByRole("tabpanel").locator(":scope > :first-child");
    await expect(line).toHaveAttribute("aria-label", "Next Gen Stats");
    await expect(line).toContainText("Next Gen Stats · Last 3 games");
    await expect(line.locator("[data-tone]")).toHaveText([
      "Catching: 12.6 more catches per 100 targets than expected, 12.6 more all season",
      "After the catch: 8 extra yards a game, 8 extra all season",
    ]);
    const fits = await line.evaluate((element) => element.scrollWidth <= element.clientWidth);
    expect(fits).toBe(true);
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
  }
  // A player with no numbers has no line.
  await page.goto("./#/player/1");
  const card = page.getByRole("dialog");
  await card.getByRole("tab", { name: "Story" }).click();
  await expect(card.getByRole("region", { name: "Rest of season matchups" })).toBeVisible();
  await expect(card.getByRole("region", { name: "Next Gen Stats" })).toHaveCount(0);
});
