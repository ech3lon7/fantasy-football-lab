import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { initialState, type Dataset, type Workspace } from "../../src/domain/contracts";
import type { MapWeeks } from "../../src/domain/map-weeks";
import type { MapFirst } from "../../src/domain/view/map-team";
import { seedLabelWhy } from "./label-why-seed";

// Use the existing synthetic league. No nightly forecast is available in this fixture.
async function openMap(page: Page) {
  await page.route("**/nflverse/**", (route) => route.fulfill({ status: 404, body: "" }));
  await seedLabelWhy(page, false, { feelAnimation: "off" });
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Map" }).click();
}
async function bestMap(page: Page) {
  await openMap(page);
  await page.getByRole("group", { name: "Map by" }).getByRole("button", { name: /^Best available/ }).click();
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "All" }).click();
}
const dots = (page: Page) => page.locator('.gd-map-dot[data-shown="true"][tabindex="0"]');
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("Map replaces the filters and Cards restores the same count", async ({ page }) => {
  await seedLabelWhy(page, false, { feelAnimation: "off" });
  const count = await page.locator(".gd-results-head h2").innerText();
  const view = page.getByRole("group", { name: "View" });
  await view.getByRole("button", { name: "Map" }).click();
  await expect(page.getByRole("complementary", { name: "Filters" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Saved searches" })).toHaveCount(0);
  await view.getByRole("button", { name: "Cards" }).click();
  await expect(page.getByRole("complementary", { name: "Filters" })).toBeVisible();
  await expect(page.locator(".gd-results-head h2")).toHaveText(count, { useInnerText: true });
});

test("A map dot opens its owner details and Escape returns focus", async ({ page }) => {
  await bestMap(page);
  const dot = dots(page).first(), label = (await dot.getAttribute("aria-label"))!;
  const [name, , owner] = label.split(", ");
  await dot.focus();
  await dot.press("Enter");
  const card = page.getByRole("dialog", { name, exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(card.getByText(owner, { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(dot).toBeFocused();
});

test("Map zoom enables the controls and Show everyone resets them", async ({ page }) => {
  await bestMap(page);
  const out = page.getByRole("button", { name: "Zoom out" }), reset = page.getByRole("button", { name: "Show everyone" });
  await expect(out).toBeDisabled();
  await expect(reset).toBeDisabled();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(out).toBeEnabled();
  await expect(reset).toBeEnabled();
  await reset.click();
  await expect(out).toBeDisabled();
  await expect(reset).toBeDisabled();
});

test("Find a player opens his card and reports a missing name", async ({ page }) => {
  await bestMap(page);
  const name = (await dots(page).first().getAttribute("aria-label"))!.split(", ")[0];
  const search = page.getByRole("searchbox", { name: "Find a player" });
  await search.fill(name);
  await expect(page.getByRole("dialog", { name, exact: true })).toBeVisible();
  await search.fill("zzz");
  await expect(page.getByRole("status").filter({ hasText: "No one on this map" })).toHaveText('No one on this map matches "zzz".');
});

test("Map, position and Show survive a reload", async ({ page }) => {
  await bestMap(page);
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "RB" }).click();
  await page.getByRole("combobox", { name: "Show" }).selectOption("free");
  await page.reload();
  await expect(page.getByRole("group", { name: "Map by" }).getByRole("button", { name: /^Best available/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Position" }).getByRole("button", { name: "RB" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("combobox", { name: "Show" })).toHaveValue("free");
});

test("Rising players explains the missing forecast", async ({ page }) => {
  await openMap(page);
  await page.getByRole("group", { name: "Map by" }).getByRole("button", { name: /^Rising players/ }).click();
  await expect(page.getByRole("note").filter({ hasText: "Rising players needs this week's forecast" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Player map" })).toHaveCount(0);
});

test("The phone map and open details fit the page", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await bestMap(page);
  expect(await fits(page)).toBe(true);
  const dot = dots(page).first();
  await dot.focus();
  await dot.press("Space");
  await expect(page.locator(".gd-map-card")).toBeVisible();
  expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".gd-map-card")).toHaveCount(0);
  expect(await fits(page)).toBe(true);
});

test("Worth grabbing counts match the players left in Cards", async ({ page }) => {
  await seedLabelWhy(page, false, { feelAnimation: "off" });
  await page.getByRole("group", { name: "Saved searches" }).getByRole("button", { name: "All players" }).click();
  const options = ["Starter upgrade", "Depth", "Stash"];
  let nonzero = false;
  for (const label of options) {
    const option = page.getByRole("button", { name: new RegExp(`^${label} \\d+$`) });
    await expect(option).toBeVisible();
    const count = Number(await option.locator("small").innerText());
    nonzero ||= count > 0;
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".gd-results-head h2")).toHaveText(`${count} ${count === 1 ? "player" : "players"}`);
    await option.click();
  }
  expect(nonzero).toBe(true);
});

// One synthetic NFL team supplies the regular and his backups. No private league data is used.
async function seedWeeklyMaps(page: Page, nightly = true, started = false, upcoming = false, openMapView = true, options: { extraQbs?: boolean } = {}): Promise<string> {
  const { dataset, files, questionable } = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { swapFinderFixture } from './tests/fixtures.ts';
    import { evaluate } from './src/domain/valuation.ts';
    import { mppgOf } from './src/domain/start-check.ts';
    import { cmpId } from './src/domain/contracts.ts';
    const dataset = await swapFinderFixture(20);
    if (${options.extraQbs === true}) {
      const qb = dataset.tables.ModelPlayers.find(p => p.Position === 'QB');
      const history = dataset.tables.ModelHistory.filter(h => h.PlayerID === qb.PlayerID);
      for (let i = 1; i <= 4; i++) {
        const id = 900000 + i;
        dataset.tables.ModelPlayers.push({ ...qb, PlayerID: id, Player: 'Extra QB ' + i, OnTeamID: 0 });
        dataset.tables.ModelHistory.push(...history.map(h => ({ ...h, PlayerID: id })));
      }
    }
    const m = evaluate(dataset, dataset.settings);
    const players = m.players.filter(p => ['QB','RB','WR','TE'].includes(p.pos) && (mppgOf(m,p).value ?? 0) > 0);
    const rb = players.filter(p => p.pos === 'RB').sort((a,b) => cmpId(a.id,b.id))[0];
    const time = new Date().toISOString(), week = m.current, season = Number(dataset.tables.ModelContext[0].Season);
    const entry = { status: 'fresh', rows: players.length, sourceUTC: time };
    const missing = { status: 'missing', rows: 0, sourceUTC: null };
    const manifest = { version: 1, season, runUTC: time, nflreadpy: '0.1.5', files: {
      'players.json': entry, 'injuries.json': entry, 'rosters.json': missing, 'usage.json': missing, 'depth.json': missing,
      'forecast.json': entry, 'fundamentals.json': entry } };
    const identities = players.map(p => ({ espn: p.id, gsis: 'g'+p.id, pfr: null, name: p.name, pos: p.pos, team: 'TST' }));
    const injuries = [{ gsis: 'g'+rb.id, week, team: 'TST', report: 'Questionable', practice: null, injury: null }];
    const forecast = { version: 1, season, week, runUTC: time, lightgbm: 'test', trainingRows: 1, calibration: {}, depthMultipliers: {}, credit: 'test', teams: [],
      rows: players.map(p => ({ gsis: 'g'+p.id, espn: p.id, name: p.name, pos: p.pos, team: 'TST', opp: 'OPP', report: null,
        raw: 10, calibration: 0, depthMove: 'unchanged', depthMultiplier: 1, model: 10,
        contrib: { base: 10, history: 0, usage: 0, lines: 0, qb: 0, other: 0 } })) };
    const fundamentals = { version: 1, season, week, runUTC: time, credit: 'test', trainingRows: 1, base: {}, stats: {}, playRates: {},
      rows: players.map(p => ({ gsis: 'g'+p.id, espn: p.id, name: p.name, pos: p.pos, team: 'TST', opp: 'OPP', total: 10,
        groups: { Role: 4, 'Scoring chances': 2, Efficiency: 1, Matchup: 1, Game: 1, 'Depends on': 1 },
        stats: [], plays: { text: 'Active', rate: null }, situations: [], since: null,
        breakout: { games: 9, share: p.pos === 'RB' ? 0.4 : 0, lastWeek: week-1, snaps: 0.6, seasonSnaps: 0.6, targets: 0, targetShare: 0 } })) };
    let weather;
    if (${started || upcoming}) {
      if (${started}) dataset.tables.ModelContext[0].RefreshUTC = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const kickoffUTC = new Date(Date.now() + (${upcoming} ? 24 : -6) * 60 * 60 * 1000).toISOString();
      weather = { version: 1, season, week, runUTC: time, credit: 'test', games: [...new Set(m.players.map(p => p.nfl))].map(home => ({
        home, away: 'OPP', kickoffUTC, roof: 'indoors', temp: null, wind: null, gust: null, snow: null, rain: null
      })) };
      manifest.files['weather.json'] = entry;
      if (${started}) for (const p of dataset.tables.ModelPlayers) {
        p.Current_Actual_Games = String(p.PlayerID) === rb.id ? 1 : 0;
        if (String(p.PlayerID) === rb.id) {
          p.Season_Actual_Points = Number(p.ActualPoints) + 17.4;
          p.Season_Games = Number(p.GamesPlayed) + 1;
        }
      }
    }
    process.stdout.write(JSON.stringify({ dataset, questionable: rb.name, files: { 'manifest.json': manifest, 'players.json': identities,
      'injuries.json': injuries, 'forecast.json': forecast, 'fundamentals.json': fundamentals, ...(weather ? { 'weather.json': weather } : {}) } }));
  `], { encoding: "utf8" })) as { dataset: Dataset; files: Record<string, unknown>; questionable: string };
  const state = initialState(dataset);
  const workspace: Workspace = { owner: "local", dataset, state: { ...state, filters: { ...state.filters, feelAnimation: "off" } }, datasetRevision: 0, stateRevision: 0, pendingDataset: false, pendingState: false, requestId: "synthetic-weekly", stateRequestId: "synthetic-weekly" };
  await page.route("https://a.espncdn.com/**", (route) => route.abort());
  await page.route("**/nflverse/*", (route) => {
    const body = nightly ? files[new URL(route.request().url()).pathname.split("/").at(-1)!] : null;
    return body ? route.fulfill({ contentType: "application/json", body: JSON.stringify(body) }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto("./");
  await page.evaluate(async (value) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fantasy-football-lab", 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("current")) request.result.createObjectStore("current"); };
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("current", "readwrite"); tx.objectStore("current").put(value, "local");
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, workspace);
  await page.goto("./#/players"); await page.reload();
  if (openMapView) await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Map" }).click();
  return questionable;
}

const chooseMap = (page: Page, name: string) => page.getByRole("group", { name: "Map by" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
const bigRows = (page: Page) => page.locator(".gd-map-list-row");

async function savedWeeks(page: Page, moveToPreviousWeek = false): Promise<number[]> {
  return page.evaluate(async (move) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fantasy-football-lab", 1);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("current", move ? "readwrite" : "readonly"), store = tx.objectStore("current");
    const record = await new Promise<MapWeeks | undefined>((resolve, reject) => {
      const request = store.get("map-weeks:local");
      request.onsuccess = () => resolve(request.result as MapWeeks | undefined); request.onerror = () => reject(request.error);
    });
    if (move && record) {
      for (const week of record.weeks) if (week.week === 10) week.week = 9;
      store.put(record, "map-weeks:local");
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
    db.close();
    return record?.weeks.map((w) => w.week) ?? [];
  }, moveToPreviousWeek);
}

async function finishSavedWeek(page: Page, options: { extraQbs?: boolean } = {}) {
  await seedWeeklyMaps(page, true, false, true, true, options);
  await expect.poll(() => savedWeeks(page)).toContain(10);
  expect(await savedWeeks(page, true)).toContain(9);
  await page.reload();
}

async function mapFirstRecord(page: Page, raiseId?: string): Promise<MapFirst | null> {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fantasy-football-lab", 1);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("current", id ? "readwrite" : "readonly"), store = tx.objectStore("current");
    const record = await new Promise<MapFirst | null>((resolve, reject) => {
      const request = store.get("map-first:local");
      request.onsuccess = () => resolve(request.result as MapFirst ?? null); request.onerror = () => reject(request.error);
    });
    if (id && record?.players[id]) { record.players[id].mppg += 3; store.put(record, "map-first:local"); }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
    db.close(); return record;
  }, raiseId);
}

async function focusDot(page: Page, index: number) {
  const dot = dots(page).nth(index), id = await dot.getAttribute("data-map-id"), name = (await dot.getAttribute("aria-label"))!.split(", ")[0];
  await dot.focus(); await dot.press("Enter");
  return { id: id!, name };
}

test("Best available shows the team line for a position and keeps the sentence for All", async ({ page }) => {
  await seedWeeklyMaps(page); await chooseMap(page, "Best available");
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "RB" }).click();
  const label = page.locator(".gd-map-team-label"), help = page.locator(".gd-map-panel > p b");
  await expect(label).toHaveText(/^Beats/);
  await expect(help).toHaveText(/worth picking up:|No free agent here is worth picking up\./);
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "All" }).click();
  await expect(label).toHaveCount(0);
  await expect(help).toHaveText(/worth picking up:|No free agent here is worth picking up\./);
});

test("Best of the week keeps its reference lines for saved weeks", async ({ page }) => {
  await finishSavedWeek(page, { extraQbs: true });
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "QB" }).click();
  const week = page.getByRole("combobox", { name: "Week" });
  await expect(page.locator(".gd-map-reftext").filter({ hasText: "Usual for his MPPG" })).toBeVisible();
  await expect(page.locator(".gd-map-reftext").filter({ hasText: "Startable" })).toBeVisible();
  await week.selectOption("9");
  await expect(page.locator(".gd-map-reftext").filter({ hasText: "Usual for his MPPG" })).toBeVisible();
  await expect(page.locator(".gd-map-reftext").filter({ hasText: "Startable" })).toBeVisible();
  await expect(page.locator(".gd-map-team-label")).toHaveCount(0);
});

test("Compare from two dots, return focus, and cancel waiting with Escape", async ({ page }) => {
  await seedWeeklyMaps(page);
  const first = await focusDot(page, 0);
  await page.getByRole("button", { name: "Compare with someone else" }).click();
  await expect(page.getByText(`Tap a player to compare with ${first.name}.`)).toBeVisible();
  const second = await focusDot(page, 1), compare = page.getByRole("region", { name: "Compare" });
  const heading = compare.getByRole("heading", { name: `${first.name} v ${second.name}, this week` });
  await expect(heading).toBeFocused();
  await compare.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(`[data-map-id="${first.id}"]`)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Compare with someone else" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText(`Tap a player to compare with ${first.name}.`)).toHaveCount(0);
  await expect(compare).toHaveCount(0);
});

test("A changed first MPPG draws a trail and explains it on the card", async ({ page }) => {
  await seedWeeklyMaps(page);
  await expect.poll(async () => (await mapFirstRecord(page)) !== null).toBe(true);
  const dot = dots(page).first(), id = (await dot.getAttribute("data-map-id"))!, name = (await dot.getAttribute("aria-label"))!.split(", ")[0];
  expect((await mapFirstRecord(page, id))?.players[id]).toBeDefined();
  await page.reload();
  await expect(page.locator(".gd-map-panel > p")).toContainText([/Moved this week:/]);
  await expect(page.locator(".gd-map-panel > p").filter({ hasText: "Moved this week:" })).toContainText(`${name} −3.0`);
  await expect(page.locator(".gd-map-trail").filter({ has: page.locator("line") }).first()).toBeVisible();
  const movedDot = page.locator(`[data-map-id="${id}"]`);
  await movedDot.focus(); await movedDot.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("MPPG moved from");
});

test("Find a player opens the saved-week card", async ({ page }) => {
  await finishSavedWeek(page);
  await page.getByRole("combobox", { name: "Week" }).selectOption("9");
  const name = (await dots(page).first().getAttribute("aria-label"))!.split(", ")[0];
  await page.getByRole("searchbox", { name: "Find a player" }).fill(name);
  await expect(page.getByRole("dialog", { name, exact: true })).toContainText("What the map said before the game");
});

test("The card and comparison fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 }); await seedWeeklyMaps(page);
  const first = await focusDot(page, 0);
  await expect(page.getByRole("dialog")).toBeVisible(); expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Compare with someone else" }).click();
  await focusDot(page, 1);
  await expect(page.getByRole("region", { name: "Compare" })).toBeVisible(); expect(await fits(page)).toBe(true);
  expect(first.id).toBeTruthy();
});

test("The app saves this week before the map opens, without offering a past week", async ({ page }) => {
  await seedWeeklyMaps(page, true, false, true, false);
  await expect.poll(() => savedWeeks(page)).toContain(10);
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Map" }).click();
  await expect(page.getByRole("combobox", { name: "Week" })).toHaveCount(0);
});

test("Best of the week opens a saved week and restores the live map", async ({ page }) => {
  await finishSavedWeek(page);
  const week = page.getByRole("combobox", { name: "Week" });
  await expect(week.getByRole("option", { name: "Week 9" })).toHaveCount(1);
  await week.selectOption("9");
  await expect(page.getByRole("status")).toContainText("Best of the week, Week 9");
  await expect(page.locator(".gd-map-panel > p b")).toContainText("Startable by both:");
  const dot = dots(page).first();
  await expect(dot).toBeVisible(); await dot.focus(); await dot.press("Enter");
  const card = page.getByRole("dialog");
  await expect(card).toContainText("What the map said before the game");
  await page.keyboard.press("Escape"); await expect(card).toHaveCount(0); await expect(dot).toBeFocused();
  await week.selectOption("this");
  await expect(page.getByRole("status")).toContainText("Best of the week:");
});

test("Breakout games uses the saved week without the sitting controls", async ({ page }) => {
  await finishSavedWeek(page);
  const week = page.getByRole("combobox", { name: "Week" });
  await week.selectOption("9"); await chooseMap(page, "Breakout games");
  await expect(week).toHaveValue("9");
  await expect(page.getByRole("heading", { name: "Highest chances that week" })).toBeVisible();
  await expect(page.getByText("Questionable. Who sits?")).toHaveCount(0);
  await chooseMap(page, "Trending");
  await expect(week).toHaveCount(0);
});

test("Both saved maps and their cards fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await finishSavedWeek(page);
  await page.getByRole("combobox", { name: "Week" }).selectOption("9");
  for (const name of ["Best of the week", "Breakout games"]) {
    await chooseMap(page, name);
    expect(await fits(page)).toBe(true);
    const dot = dots(page).first();
    await expect(dot).toBeVisible(); await dot.focus(); await dot.press("Space");
    const card = page.getByRole("dialog");
    await expect(card).toBeVisible(); expect(await fits(page)).toBe(true);
    await page.keyboard.press("Escape"); await expect(card).toHaveCount(0); await expect(dot).toBeFocused();
    expect(await fits(page)).toBe(true);
  }
});

test("Best of the week keeps started games and shows the real score", async ({ page }) => {
  const name = await seedWeeklyMaps(page, true, true);
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "RB" }).click();
  await expect(page.getByRole("status")).toContainText("every game has started");
  await expect(dots(page).first()).toBeVisible();
  await expect(page.getByText("Faded: game started, with his score", { exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Find a player" }).fill(name);
  await expect(page.getByRole("dialog", { name, exact: true })).toContainText("He scored 17.4 this week.");
});

test("Started breakout rows open cards and restore focus on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedWeeklyMaps(page, true, true);
  await chooseMap(page, "Breakout games");
  await page.getByRole("group", { name: "Position" }).getByRole("button", { name: "RB" }).click();
  await expect(page.getByText("Every game here has started.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Already started" })).toBeVisible();
  const row = bigRows(page).first();
  await row.click();
  const card = page.getByRole("dialog");
  await expect(card).toBeVisible();
  expect(await fits(page)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(row).toBeFocused();
  expect(await fits(page)).toBe(true);
});

test("Map opens on Best of the week with both map groups", async ({ page }) => {
  await seedWeeklyMaps(page);
  await expect(page.getByRole("group", { name: "This week" })).toBeVisible();
  await expect(page.getByRole("group", { name: "The season" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Best of the week/ })).toHaveAttribute("aria-pressed", "true");
  await expect(dots(page).first()).toBeVisible();
});

test("A questionable regular sitting changes only the breakout list and Clear restores it", async ({ page }) => {
  const name = await seedWeeklyMaps(page);
  await chooseMap(page, "Breakout games");
  await expect(page.getByRole("group", { name: "Position" }).getByRole("button", { name: "QB" })).toHaveCount(0);
  await expect(bigRows(page).first()).toBeVisible();
  const original = await bigRows(page).allTextContents();
  const row = bigRows(page).filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await page.getByRole("group", { name: "Questionable. Who sits?" }).getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: `If ${name} sits` })).toBeVisible();
  await expect(bigRows(page).filter({ hasText: name })).toHaveCount(0);
  await expect(bigRows(page).filter({ hasText: "Next man up" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(bigRows(page)).toHaveText(original);
});

test("A breakout list row opens its card and Escape returns focus to the row", async ({ page }) => {
  await seedWeeklyMaps(page); await chooseMap(page, "Breakout games");
  const row = bigRows(page).first();
  const name = (await row.locator("b").textContent())!.replace(/(Free agent|Your team)$/, "");
  await row.click();
  const card = page.getByRole("dialog", { name, exact: true });
  await expect(card.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0); await expect(row).toBeFocused();
});

test("Cooling off survives reload but sitting does not", async ({ page }) => {
  const name = await seedWeeklyMaps(page); await chooseMap(page, "Breakout games");
  await page.getByRole("group", { name: "Questionable. Who sits?" }).getByRole("button", { name, exact: true }).click();
  await chooseMap(page, "Trending");
  await page.getByRole("switch", { name: "Cooling off" }).click();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Cooling off" })).toBeChecked();
  await chooseMap(page, "Breakout games");
  await expect(page.getByRole("group", { name: "Questionable. Who sits?" }).getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "false");
});

test("Weekly maps explain missing files and Trending still draws", async ({ page }) => {
  await seedWeeklyMaps(page, false);
  await expect(page.getByRole("note").filter({ hasText: "Best of the week needs this week's fundamentals" })).toBeVisible();
  await chooseMap(page, "Breakout games");
  await expect(page.getByRole("note").filter({ hasText: "Breakout games needs this week's fundamentals" })).toBeVisible();
  await chooseMap(page, "Trending");
  await expect(page.getByRole("group", { name: "Player map" })).toBeVisible();
  await expect(dots(page).first()).toBeVisible();
});

test("All three weekly maps fit a phone with their cards open and closed", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 }); await seedWeeklyMaps(page);
  for (const name of ["Best of the week", "Breakout games", "Trending"]) {
    await chooseMap(page, name); await expect(dots(page).first()).toBeVisible();
    expect(await fits(page)).toBe(true);
    await dots(page).first().focus(); await dots(page).first().press("Space");
    await expect(page.locator(".gd-map-card")).toBeVisible(); expect(await fits(page)).toBe(true);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator(".gd-map-card")).toHaveCount(0); expect(await fits(page)).toBe(true);
  }
});
