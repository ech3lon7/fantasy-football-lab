import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { initialState, type Dataset, type Workspace } from "../../src/domain/contracts";
import { openRosterTools } from "./roster-workspace-helpers";

async function seed(page: Page, undroppable = false, animation = "off") {
  const dataset: Dataset = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
    `import {swapFinderFixture} from './tests/fixtures.ts'; const d=await swapFinderFixture(20); if(${undroppable}) d.tables.ModelPlayers.find(p=>String(p.PlayerID)==='1').Droppable=false; process.stdout.write(JSON.stringify(d));`,
  ], { encoding: "utf8" }));
  const state = initialState(dataset);
  const workspace: Workspace = { owner: "local", dataset, state: { ...state, filters: { ...state.filters, feelAnimation: animation } }, datasetRevision: 0, stateRevision: 0, pendingDataset: false, pendingState: false, requestId: "synthetic-swap", stateRequestId: "synthetic-swap" };
  await page.route("https://a.espncdn.com/**", (route) => route.abort());
  await page.route("**/nflverse/**", (route) => route.abort());
  await page.goto("./");
  await page.evaluate(async (value) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fantasy-football-lab", 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("current")) request.result.createObjectStore("current"); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("current", "readwrite");
      tx.objectStore("current").put(value, "local");
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, workspace);
  await page.goto("./#/roster");
  await page.reload();
  await openRosterTools(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  await expect(page.locator(".gd-sf")).toBeVisible();
}

const starter = (page: Page) => page.locator('.gd-sf-roster-row[data-player="1"]');
async function selectStarter(page: Page) { await starter(page).locator(".gd-sf-name").click(); }

test("simulation shows roster list, best swaps and lineup strip", async ({ page }) => {
  await seed(page);
  await expect(page.locator(".gd-sf-list")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Best swaps this week", exact: true })).toBeVisible();
  await expect(page.locator(".gd-sf-strip")).toBeVisible();
  await expect(page.locator(".gd-sf-best-row").first()).toBeVisible();
});

test("selecting a starter shows the card and candidates with just cut last", async ({ page }) => {
  await seed(page);
  await selectStarter(page);
  await expect(page.locator(".gd-sf-card")).toBeVisible();
  await expect(page.locator(".gd-sf-table")).toBeVisible();
  await expect(page.locator(".gd-sf-table tbody tr").last()).toContainText("Nobody — just cut him");
  await expect(page.locator(".gd-sf-table tbody tr").last().getByRole("button", { name: "Cut", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".gd-sf-pick")).toHaveCount(0);
});

test("a swap adds a green roster row and reports the kept move", async ({ page }) => {
  await seed(page);
  await selectStarter(page);
  const candidate = page.locator(".gd-sf-table tbody tr").first();
  const name = await candidate.locator(".gd-sf-replacement b").innerText();
  await candidate.getByRole("button", { name: "Swap", exact: true }).click();
  const added = page.locator('.gd-sf-roster-row[data-added="1"]').filter({ hasText: name });
  await expect(added).toBeVisible();
  await expect(added).toHaveCSS("background-color", "rgb(232, 246, 236)");
  await expect(page.locator(".gd-sf-status")).toContainText(`Add ${name}, cut Jalen Mercer`);
  await expect(page.locator(".gd-sf-status")).toContainText("Kept — Undo steps back.");
  await expect(page.locator(".gd-sf-strip").getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
});

test("one undo restores both players from a swap group", async ({ page }) => {
  await seed(page);
  await selectStarter(page);
  const candidate = page.locator(".gd-sf-table tbody tr").first();
  const name = await candidate.locator(".gd-sf-replacement b").innerText();
  await candidate.getByRole("button", { name: "Swap", exact: true }).click();
  await expect(starter(page)).toHaveCount(0);
  await page.locator(".gd-sf-strip").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(starter(page)).toBeVisible();
  await expect(page.locator(".gd-sf-list").getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(page.locator('.gd-sf-mini[data-slot="QB"] .gd-sf-mini-nm')).toHaveText("Mercer");
  await expect(page.locator(".gd-sf-strip").getByRole("button", { name: "Redo", exact: true })).toBeEnabled();
});

test("an undroppable starter shows the blocked header and no Cut", async ({ page }) => {
  await seed(page, true);
  await selectStarter(page);
  await expect(page.locator(".gd-sf-blocked")).toHaveText("Undroppable in ESPN — he can't be cut, so no swap is possible");
  await expect(page.locator(".gd-sf-pick").getByRole("button", { name: "Cut", exact: true })).toHaveCount(0);
  await expect(page.locator(".gd-sf-table")).toHaveCount(0);
});

test("Bench and Start change the lineup strip totals", async ({ page }) => {
  await seed(page);
  const total = page.locator(".gd-sf-total");
  const before = await total.innerText();
  await starter(page).getByRole("button", { name: "Bench", exact: true }).click();
  await expect(total).not.toHaveText(before);
  const benched = await total.innerText();
  await starter(page).getByRole("button", { name: "Start", exact: true }).click();
  await expect(total).not.toHaveText(benched);
  await expect(total).toHaveText(before);
});

test("candidate rows render as cards at 375 px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await seed(page);
  await selectStarter(page);
  const row = page.locator(".gd-sf-table tbody tr").first();
  await expect(row).toHaveCSS("display", "grid");
  await expect(page.locator(".gd-sf-table thead")).toBeHidden();
  const dimensions = await row.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const button = element.querySelector("button")!.getBoundingClientRect();
    return { left: rect.left, right: rect.right, viewport: innerWidth, button: button.width, cell: element.querySelector(".gd-sf-action")!.getBoundingClientRect().width };
  });
  expect(dimensions.left).toBeGreaterThanOrEqual(0);
  expect(dimensions.right).toBeLessThanOrEqual(dimensions.viewport);
  expect(dimensions.button).toBeCloseTo(dimensions.cell, 0);
  await page.locator(".gd-sf-card").scrollIntoViewIfNeeded();
  const badge = await page.locator(".gd-sf-card .gd-sf-badge").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth };
  });
  expect(badge.left).toBeGreaterThanOrEqual(0);
  expect(badge.right).toBeLessThanOrEqual(badge.width);
  expect(badge.top).toBeGreaterThanOrEqual(0);
  expect(badge.bottom).toBeLessThanOrEqual(badge.height);
  expect(badge.documentWidth).toBeLessThanOrEqual(badge.width);
  await page.locator(".gd-sf").screenshot({ path: "test-results/swap-finder-375.png" });
});

test("Feel Animation Off leaves no running Swap finder animations", async ({ page }) => {
  await seed(page, false, "off");
  await selectStarter(page);
  await expect(page.locator("html")).toHaveAttribute("data-animation", "off");
  expect(await page.locator(".gd-sf").evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  await page.locator(".gd-sf").screenshot({ path: "test-results/swap-finder-desktop.png" });
});
