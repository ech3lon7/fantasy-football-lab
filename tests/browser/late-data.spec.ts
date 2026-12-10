import { expect, test, type Page } from "@playwright/test";
import { seedTradeLeague } from "./trade-seed";

async function holdLateAvailability(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const time = "2026-12-09T09:00:00Z";
  const fresh = (rows: number) => ({ status: "fresh", rows, sourceUTC: time });
  const missing = { status: "missing", rows: 0, sourceUTC: null };
  const files: Record<string, unknown> = {
    "manifest.json": { version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5", files: {
      "players.json": fresh(1), "injuries.json": fresh(1), "rosters.json": fresh(1),
      "usage.json": missing, "depth.json": missing,
    } },
    "players.json": [{ espn: "101", gsis: "g101", pfr: null, name: "Bench QB", pos: "QB", team: "TEST" }],
    "injuries.json": [{ gsis: "g101", week: 6, team: "TEST", report: "Questionable", practice: null, injury: null }],
    "rosters.json": [{ gsis: "g101", week: 6, team: "TEST", status: "ACT" }],
  };
  await page.route("**/nflverse/*", async (route) => {
    const filename = new URL(route.request().url()).pathname.split("/").at(-1)!;
    if (filename === "manifest.json") await released;
    // The seed reload cancels the first page's request; only its current request needs a response.
    if (route.request().failure()) return;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(files[filename]) });
  });
  await seedTradeLeague(page, "search", { teamA: "1", teamB: "2", give: ["101"], get: [] }, { feelAnimation: "off" });
  await page.goto("./#/overview");
  await expect(page.locator(".gd-week .wl-h")).toBeVisible();
  return release;
}

test("late data on a player address keeps Escape returning to its origin", async ({ page }) => {
  const release = await holdLateAvailability(page);
  await page.goto("./#/trade");
  await page.goto("./#/player/101");
  await expect(page.getByRole("dialog")).toBeVisible();
  release();
  // The newly applied model adds Q to the retained This week lineup behind the current screen.
  await expect(page.locator(".gd-week .wl-mppg .gd-chip-warning").filter({ hasText: /^Q$/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/trade$/);
});

test("A2: Escape during late data returns to the origin without reopening the player", async ({ page }) => {
  const release = await holdLateAvailability(page);
  const underlying = await page.locator(".gd-week .wl-h").elementHandle();
  await page.goto("./#/player/101");
  await expect(page.getByRole("dialog")).toBeVisible();
  release();
  const path = await page.evaluate((element) => new Promise<"interrupted" | "not interrupted">((resolve) => {
    const start = performance.now();
    const timer = window.setInterval(() => {
      const style = element ? getComputedStyle(element) : null;
      const rect = element?.getBoundingClientRect();
      const interrupted = !element?.isConnected || style?.display === "none" || style?.visibility === "hidden" || !rect?.width || !rect.height;
      if (interrupted || performance.now() - start >= 5000) {
        clearInterval(timer);
        resolve(interrupted ? "interrupted" : "not interrupted");
      }
    }, 25);
  }), underlying);
  console.log(`A2: ${path}`);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/overview$/);
  await page.waitForTimeout(2000);
  await expect(page).toHaveURL(/#\/overview$/);
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(path).toBe("not interrupted");
});

test("This week stays attached and visible throughout late-data recalculation", async ({ page }) => {
  const release = await holdLateAvailability(page);
  await page.locator(".gd-week .wl-h").evaluate((element) => {
    const state = { samples: [] as boolean[], timer: 0 };
    const sample = () => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      state.samples.push(element.isConnected && style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0);
    };
    sample();
    state.timer = window.setInterval(sample, 50);
    Object.assign(window, { lateDataVisibility: state });
  });
  release();
  await expect(page.locator(".gd-week .wl-mppg .gd-chip-warning").filter({ hasText: /^Q$/ })).toHaveCount(1);
  const samples = await page.evaluate(() => {
    const state = (window as unknown as { lateDataVisibility: { samples: boolean[]; timer: number } }).lateDataVisibility;
    clearInterval(state.timer);
    return state.samples;
  });
  expect(samples.length).toBeGreaterThan(1);
  expect(samples.every(Boolean)).toBe(true);
});
