import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { initialState, type Dataset, type Workspace } from "../../src/domain/contracts";
import { openRosterTools } from "./roster-workspace-helpers";

async function seed(page: Page, bench = 7, qbLimit = 0) {
  const dataset: Dataset = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `import {swapFinderFixture} from './tests/fixtures.ts'; const d=await swapFinderFixture(20); Object.assign(d.tables.ModelContext[0],{BenchSlots:${bench},QBLimit:${qbLimit}}); process.stdout.write(JSON.stringify(d));`], { encoding: "utf8" }));
  const state = initialState(dataset);
  const workspace: Workspace = { owner: "local", dataset, state: { ...state, filters: { ...state.filters, feelAnimation: "off" } }, datasetRevision: 0, stateRevision: 0, pendingDataset: false, pendingState: false, requestId: "synthetic-add", stateRequestId: "synthetic-add" };
  await page.route("https://a.espncdn.com/**", route => route.abort());
  await page.route("**/nflverse/**", route => route.abort());
  await page.goto("./");
  await page.evaluate(async value => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open("fantasy-football-lab", 1); r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("current")) r.result.createObjectStore("current"); }; r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    await new Promise<void>((resolve, reject) => { const tx = db.transaction("current", "readwrite"); tx.objectStore("current").put(value, "local"); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); }); db.close();
  }, workspace);
  await page.goto("./#/roster"); await page.reload();
  await expect(page.getByRole("heading", { name: "Hypothetical roster simulator", exact: true })).toBeVisible();
  return dataset;
}
async function simulation(page: Page) {
  await openRosterTools(page); await page.getByRole("button", { name: "New simulation", exact: true }).click();
  await expect(page.locator(".gd-sf")).toBeVisible();
}
async function openCard(page: Page, id = "1001") {
  await page.evaluate(value => { location.hash = `#/player/${value}`; }, id);
  await expect(page.locator(".gd-card-actions")).toBeVisible();
}
async function cardAdd(page: Page, id = "1001") { await openCard(page, id); await page.getByRole("button", { name: "Add to roster", exact: true }).click(); }
async function saved(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => { const r = indexedDB.open("fantasy-football-lab", 1); r.onsuccess = () => resolve(r.result); });
    const w = await new Promise<Workspace>(resolve => { const r = db.transaction("current").objectStore("current").get("local"); r.onsuccess = () => resolve(r.result); }); db.close();
    return w.state.filters.rosterScenarios ? JSON.parse(w.state.filters.rosterScenarios) as { active: string; scenarios: { id: string; moves: unknown[]; cursor: number }[] } : { active: "", scenarios: [] };
  });
}
async function inside(page: Page, locator: Locator) {
  await expect(locator).toBeVisible();
  const bounds = await locator.evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth, scroll: document.documentElement.scrollWidth }; });
  expect(bounds.left).toBeGreaterThanOrEqual(-0.5); expect(bounds.right).toBeLessThanOrEqual(bounds.width + 0.5); expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
}
async function shot(page: Page, name: string) { await mkdir(".private/add-player-screenshots", { recursive: true }); await page.screenshot({ path: `.private/add-player-screenshots/${name}.png`, fullPage: true }); }

test("card add on live roster creates a simulation and notice Undo deletes it", async ({ page }) => {
  await seed(page, 8); await cardAdd(page);
  await expect(page.locator(".gd-card-actions")).toHaveCount(0);
  await expect(page.locator(".gd-add-notice")).toContainText("Added Free RB 1 to a new simulation. Your live roster is unchanged.");
  await expect.poll(async () => (await saved(page)).scenarios.length).toBe(1);
  await page.locator(".gd-add-notice").getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await saved(page)).scenarios.length).toBe(0);
  await expect(page.locator(".gd-sf")).toHaveCount(0);
});
test("full simulation cut and add is one undo step restoring both players", async ({ page }) => {
  await seed(page); await simulation(page); await cardAdd(page);
  await expect(page.locator(".gd-add")).toContainText("Roster is full (16/16). Cut one player to add Free RB 1.");
  await expect(page.locator(".gd-add-table tbody tr")).toHaveCount(6);
  const button = page.locator(".gd-add-table tbody tr").first().getByRole("button"); const label = (await button.getAttribute("aria-label"))!;
  const cut = label.slice(4, -" and add Free RB 1".length); await button.click();
  await expect(page.locator(".gd-sf-list").getByRole("button", { name: "Free RB 1", exact: true })).toBeVisible();
  await expect(page.locator(".gd-sf-list").getByRole("button", { name: cut, exact: true })).toHaveCount(0);
  await page.locator(".gd-add-notice").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".gd-sf-list").getByRole("button", { name: cut, exact: true })).toBeVisible();
  await expect(page.locator(".gd-sf-list").getByRole("button", { name: "Free RB 1", exact: true })).toHaveCount(0);
});
test("position-full card offers only legal QB cuts", async ({ page }) => {
  await seed(page, 7, 2); await cardAdd(page, "1000");
  await expect(page.locator(".gd-add")).toContainText("You have 2 QBs and the limit is 2. Cut a QB to add Free QB 0.");
  await expect(page.locator(".gd-add-table tbody tr")).toHaveCount(2);
  await expect(page.locator(".gd-add-name")).toHaveText(["Nico Reyes", "Jalen Mercer"]);
});
test("another team's card opens manual trade with the player receiving", async ({ page }) => {
  const d = await seed(page); const player = d.tables.ModelPlayers.find(p => String(p.OnTeamID) === "2")!;
  await cardAdd(page, String(player.PlayerID));
  await expect(page.locator(".gd-add")).toContainText(`${player.Player} is on Test B. You'd need to trade for him.`);
  await page.getByRole("button", { name: "Build a trade", exact: true }).click();
  await expect(page).toHaveURL(/#\/trade$/);
  await expect(page.getByRole("group", { name: "Players you receive", exact: true })).toContainText(String(player.Player));
  await expect(page.locator(".gd-card-actions")).toHaveCount(0);
});
test("owned player shows plain On your roster without an Add button", async ({ page }) => {
  await seed(page); await openCard(page, "1");
  await expect(page.locator(".gd-card-actions")).toContainText("On your roster");
  await expect(page.getByRole("button", { name: "Add to roster", exact: true })).toHaveCount(0);
});
test("successful add from player address restores origin without an open card", async ({ page }) => {
  await seed(page, 8); const origin = page.url(); await cardAdd(page);
  await expect(page).toHaveURL(origin); await expect(page.locator(".gd-card-actions")).toHaveCount(0);
});
test("Swap finder Add buttons and Cancel or Escape preserve selected player", async ({ page }) => {
  await seed(page); await simulation(page);
  const best = page.locator(".gd-sf-best-row").first(); await expect(best).toBeVisible();
  const bestAddName = (await best.getByRole("button", { name: /^Add / }).getAttribute("aria-label"))!;
  const bestAdd = page.locator(".gd-sf-best").getByRole("button", { name: bestAddName, exact: true });
  await best.getByRole("button", { name: /^Add / }).click(); await expect(page.locator(".gd-add")).toBeVisible();
  await page.locator(".gd-add").getByRole("button", { name: "Cancel", exact: true }).click(); await expect(best).toBeVisible();
  await expect(bestAdd).toBeFocused();
  await bestAdd.click(); await expect(page.locator(".gd-add")).toBeVisible(); await page.keyboard.press("Escape");
  await expect(bestAdd).toBeFocused();
  await page.locator('.gd-sf-roster-row[data-player="1"] .gd-sf-name').click();
  const row = page.locator(".gd-sf-pick tbody tr").first(); await expect(row).toBeVisible();
  const replacementAddName = (await row.getByRole("button", { name: /^Add / }).getAttribute("aria-label"))!;
  const replacementAdd = page.locator(".gd-sf-pick").getByRole("button", { name: replacementAddName, exact: true });
  await expect(page.locator(".gd-sf-pick tbody tr").last()).toContainText("Nobody — just cut him");
  await expect(page.locator(".gd-sf-pick tbody tr").last().getByRole("button", { name: /^Add / })).toHaveCount(0);
  await row.getByRole("button", { name: /^Add / }).click(); await page.keyboard.press("Escape");
  await expect(page.locator(".gd-sf-pick h2")).toHaveText("Replace Jalen Mercer?");
  await expect(replacementAdd).toBeFocused();
  await row.getByRole("button", { name: /^Add / }).click(); await page.locator(".gd-add").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator('.gd-sf-roster-row[data-player="1"]')).toHaveAttribute("data-selected", "1");
  await expect(replacementAdd).toBeFocused();
});
test("cancel and denial leave live roster without creating a simulation", async ({ page }) => {
  await seed(page); await cardAdd(page); await page.locator(".gd-add").getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await saved(page)).scenarios).toHaveLength(0); await page.keyboard.press("Escape");
  await seed(page, 6); await cardAdd(page);
  await expect(page.locator(".gd-add")).toContainText("Your roster is already over the limit. Cut 1 first.");
  expect((await saved(page)).scenarios).toHaveLength(0);
});
test("notice disappears after another simulation move", async ({ page }) => {
  await seed(page, 8); await cardAdd(page); await page.locator(".gd-add-notice").getByRole("button", { name: "View roster", exact: true }).click();
  await page.locator('.gd-sf-roster-row[data-player="1"]').getByRole("button", { name: "Bench", exact: true }).click();
  await expect(page.locator(".gd-add-notice")).toHaveCount(0);
});
for (const width of [1280, 375]) test(`Add panels and notice fit at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seed(page); await cardAdd(page);
  await expect(page.locator(".gd-add-table tbody tr")).toHaveCount(6); await inside(page, page.locator(".gd-add"));
  if (width === 375) for (const b of await page.locator(".gd-add button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shot(page, `card-cuts-${width}`); await page.keyboard.press("Escape");
  await seed(page, 6); await cardAdd(page); await expect(page.locator(".gd-add")).toContainText("already over the limit"); await inside(page, page.locator(".gd-add")); await shot(page, `denied-${width}`); await page.keyboard.press("Escape");
  await seed(page, 8); await cardAdd(page); await inside(page, page.locator(".gd-add-notice"));
  if (width === 375) { const notice = (await page.locator(".gd-add-notice").boundingBox())!; const nav = (await page.locator("nav.gd-bottombar").boundingBox())!; expect(notice.y + notice.height).toBeLessThanOrEqual(nav.y); }
  await shot(page, `notice-${width}`); await page.locator(".gd-add-notice").getByRole("button", { name: "Undo", exact: true }).click();
  await seed(page); await simulation(page); const best = page.locator(".gd-sf-best-row").first(); await expect(best).toBeVisible(); await shot(page, `swap-add-${width}`);
  await best.getByRole("button", { name: /^Add / }).click(); await expect(page.locator(".gd-add-table tbody tr")).toHaveCount(6); await inside(page, page.locator(".gd-add"));
});
