import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { initialState, type Dataset, type Workspace } from "../../src/domain/contracts";
import { openRosterTools } from "./roster-workspace-helpers";

async function seed(page: Page, undroppable = false, animation = "off") {
  const dataset: Dataset = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
    `import {swapFinderFixture} from './tests/fixtures.ts'; const d=await swapFinderFixture(20); d.tables.ModelPlayers.find(p=>String(p.PlayerID)==='1').Player='Jalen Mercer III'; if(${undroppable}) d.tables.ModelPlayers.find(p=>String(p.PlayerID)==='1').Droppable=false; process.stdout.write(JSON.stringify(d));`,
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
  await expect(page.locator('.gd-sf-mini[data-slot="QB"] .gd-sf-mini-nm')).toHaveText("MERCER");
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
    const button = element.querySelector(".gd-sf-action button")!.getBoundingClientRect();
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

async function savedScenario(page: Page, beforeFirstMove = false) {
  return page.evaluate(async (allowAbsent) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fantasy-football-lab", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const workspace = await new Promise<Workspace>((resolve, reject) => {
      const request = db.transaction("current").objectStore("current").get("local");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const raw = workspace.state.filters.rosterScenarios;
    if (raw === undefined && allowAbsent) return { cursor: 0, moves: [] };
    const collection = JSON.parse(raw);
    return collection.scenarios.find((scenario: { id: string }) => scenario.id === collection.active) as { cursor: number; moves: unknown[] };
  }, beforeFirstMove);
}

test("Live roster keeps the Depth chart without the Swap finder", async ({ page }) => {
  await seed(page);
  await page.getByRole("group", { name: "Roster in use", exact: true }).getByRole("button", { name: "Live roster", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Depth chart", exact: true })).toBeVisible();
  await expect(page.locator(".gd-sf")).toHaveCount(0);
});

test("a simulation pill shows its Swap finder and named Depth chart", async ({ page }) => {
  await seed(page);
  const name = await page.getByRole("textbox", { name: "Simulation name", exact: true }).inputValue();
  const pills = page.getByRole("group", { name: "Roster in use", exact: true });
  await pills.getByRole("button", { name: "Live roster", exact: true }).click();
  await pills.getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".gd-sf")).toBeVisible();
  await expect(page.getByRole("heading", { name: `Depth chart · ${name}`, exact: true })).toBeVisible();
});

test("a swap refreshes the Depth chart and agrees with the strip total", async ({ page }) => {
  await seed(page);
  const cutName = await starter(page).locator(".gd-sf-name").innerText();
  await selectStarter(page);
  const candidate = page.locator(".gd-sf-table tbody tr").first();
  const addedName = await candidate.locator(".gd-sf-replacement b").innerText();
  await candidate.getByRole("button", { name: "Swap", exact: true }).click();
  await expect.poll(async () => (await savedScenario(page)).cursor).toBeGreaterThan(0);
  await expect(page.locator(".gd-depth").getByRole("link", { name: `${addedName},` })).toBeVisible();
  await expect(page.locator(".gd-depth").getByRole("link", { name: `${cutName},` })).toHaveCount(0);
  const total = (await page.locator(".gd-sf-total").innerText()).split("→")[1].trim();
  await expect(page.locator(".gd-depth .gd-fm-tot > b")).toHaveText(total);
});

test("Depth chart Optimize and Save is one undoable simulation step", async ({ page }) => {
  await seed(page);
  const before = await page.locator(".gd-sf-mini-list").innerText();
  const cursor = (await savedScenario(page, true)).cursor;
  await page.locator(".gd-depth").getByRole("button", { name: "Optimize lineup" }).click();
  await page.locator(".gd-depth").getByRole("button", { name: "Save lineup", exact: true }).click();
  await expect(page.locator(".gd-sf-mini-list")).not.toHaveText(before, { useInnerText: true });
  await expect.poll(async () => (await savedScenario(page)).cursor).toBe(cursor + 1);
  await page.locator(".gd-sf-strip").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".gd-sf-mini-list")).toHaveText(before, { useInnerText: true });
  await expect.poll(async () => (await savedScenario(page)).cursor).toBe(cursor);
});

test("Swap finder big and mini photo wrappers have no rings", async ({ page }) => {
  await seed(page);
  await selectStarter(page);
  const photos = page.locator(".gd-sf-portrait .gd-photo");
  expect(await photos.count()).toBeGreaterThan(1);
  for (const photo of await photos.all()) {
    await expect(photo).toHaveCSS("border-top-width", "0px");
    await expect(photo).toHaveCSS("border-radius", "0px");
  }
});

test("suffix names keep the surname on mini cards and surname plus suffix on the big card", async ({ page }) => {
  await seed(page);
  await expect(page.locator('.gd-sf-mini[data-slot="QB"] .gd-sf-mini-nm')).toHaveText("MERCER");
  await selectStarter(page);
  await expect(page.locator(".gd-sf-card-name > b")).toHaveText("MERCER III");
  await expect(page.locator(".gd-sf-card-name > span").first()).toHaveText("Jalen");
});

test("replacement player cards preserve moves and Escape restores the opener focus", async ({ page }) => {
  await seed(page);
  await selectStarter(page);
  const button = page.locator(".gd-sf-table .gd-sf-plink").first();
  const name = await button.locator("b").innerText();
  const before = await savedScenario(page, true);
  await button.click();
  await expect(page.getByRole("dialog")).toContainText(name);
  expect(await savedScenario(page, true)).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("Best swaps cut-player names open that player's card", async ({ page }) => {
  await seed(page);
  const button = page.locator(".gd-sf-best-row").first().locator(".gd-sf-plink").nth(1);
  const name = await button.innerText();
  await button.click();
  await expect(page.getByRole("dialog")).toContainText(name);
});

test("bench selection stays clickable while finding replacements and never shows stale rows", async ({ page }) => {
  await seed(page);
  await page.locator('.gd-sf-roster-row[data-player="15"] .gd-sf-name').click();
  await expect(page.locator(".gd-sf-pick")).toContainText(/Finding replacements…|Nobody — just cut him/);
  await page.locator('.gd-sf-roster-row[data-player="16"] .gd-sf-name').click();
  await expect(page.locator(".gd-sf-card-name > b")).toHaveText("CARR");
  await expect(page.locator(".gd-sf-table")).toHaveAttribute("data-cut-id", "16");
});

test("hovering Start computes its signed tooltip and clicking keeps the same change", async ({ page }) => {
  await seed(page);
  const row = page.locator('.gd-sf-roster-row[data-player="10"]');
  const name = await row.locator(".gd-sf-name").innerText();
  const button = row.getByRole("button", { name: "Start", exact: true });
  await expect(button).toHaveAttribute("title", `Start ${name}`);
  await button.hover();
  await expect(button).toHaveAttribute("title", /\([+−][\d.]+\)$/);
  const title = (await button.getAttribute("title"))!;
  const change = title.match(/\(([+−][\d.]+)\)$/)![1];
  await button.click();
  await expect(page.locator(".gd-sf-status")).toContainText(`Started ${name} at `);
  await expect(page.locator(".gd-sf-status")).toContainText(`(${change} this week). Kept — Undo steps back.`);
});

test("Swap click-to-status paint timing on the synthetic fixture @speed", async ({ page }) => {
  await seed(page);
  await selectStarter(page);
  const button = page.locator(".gd-sf-table tbody tr").first().getByRole("button", { name: "Swap", exact: true });
  await expect(button).toBeVisible();
  const elapsed = await button.evaluate((element) => new Promise<number>((resolve) => {
    const status = document.querySelector(".gd-sf-status")!;
    const start = performance.now();
    const observer = new MutationObserver(() => {
      if (!status.textContent?.startsWith("Add ")) return;
      observer.disconnect();
      requestAnimationFrame(() => resolve(performance.now() - start));
    });
    observer.observe(status, { childList: true, subtree: true, characterData: true });
    (element as HTMLButtonElement).click();
  }));
  console.log(`Swap click-to-status paint: ${elapsed.toFixed(3)} ms (informational, no budget)`);
  await expect(page.locator(".gd-sf-status")).toContainText("Kept — Undo steps back.");
});

test.describe("bench selection paint @speed", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await seed(page);
  });
  test.afterAll(async () => { await page.close(); });
  test("bench card appears within 300 ms @speed", async () => {
    test.setTimeout(600);
    const elapsed = await page.evaluate(() => new Promise<number>((resolve) => {
      const button = document.querySelector<HTMLButtonElement>('.gd-sf-roster-row[data-player="15"] .gd-sf-name')!;
      const start = performance.now();
      button.click();
      const check = () => {
        const card = document.querySelector(".gd-sf-card");
        if (card?.textContent?.includes("REYES") && card.getBoundingClientRect().height > 0) resolve(performance.now() - start);
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }));
    console.log(`Bench selection paint: ${elapsed.toFixed(3)} ms; budget 300 ms; limit 600 ms`);
    expect(elapsed).toBeLessThanOrEqual(300);
  });
});
