import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { initialState, type Dataset, type Workspace } from "../../src/domain/contracts";

// The synthetic team with one better bench player (Marquise Dunn at 14.0 for the FLEX at 9.3), one risky starter
// (Avery Whitfield) and a freezing game for everyone's only NFL game. The roster is full.
// slump: the starting QB has one big game and eight poor ones, and the backup is 1.0 behind him.
function build(slump = false): { dataset: Dataset; files: Record<string, unknown> } {
  return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { swapFinderFixture } from './tests/fixtures.ts';
    import { evaluate } from './src/domain/valuation.ts';
    const dataset = await swapFinderFixture(20);
    dataset.tables.ModelPlayers = dataset.tables.ModelPlayers.filter((p) => p.OnTeamID !== 0 || [1001, 1007].includes(p.PlayerID));
    dataset.tables.ModelContext[0].BenchSlots = 7;
    Object.assign(dataset.tables.ModelPlayers.find((p) => p.PlayerID === 10), { Current_Week_Projection: 14, ESPN_Projected_PPG: 14, ActualPoints: 126, Actual_PPG: 14, Last3_PPG: 14 });
    dataset.tables.ModelHistory.filter((h) => h.PlayerID === 10).forEach((h) => { h.Points += 2.8; });
    if (${slump}) {
      Object.assign(dataset.tables.ModelPlayers.find((p) => p.PlayerID === 15), { Current_Week_Projection: 20.6, ESPN_Projected_PPG: 20.6, ActualPoints: 185.4, Actual_PPG: 20.6, Last3_PPG: 20.6 });
      dataset.tables.ModelHistory.filter((h) => h.PlayerID === 15).forEach((h) => { h.Points += 8.6; });
      dataset.tables.ModelHistory.filter((h) => h.PlayerID === 1).forEach((h) => { h.Points = h.Week === 1 ? 40 : 5; });
    }
    const m = evaluate(dataset, dataset.settings), season = Number(dataset.tables.ModelContext[0].Season), time = new Date().toISOString();
    const rows = m.players.filter((p) => ['QB', 'RB', 'WR', 'TE'].includes(p.pos) && p.owner !== '2').map((p) => ({
      gsis: 'g' + p.id, espn: p.id, name: p.name, pos: p.pos, team: 'DEN', opp: 'LV', total: 10,
      groups: { Role: 2, 'Scoring chances': 0, Efficiency: 0, Matchup: 0, Game: 0, 'Depends on': 0 },
      stats: [[0.18, 3, 2], [0.1, 80, -1]], plays: { text: 'Active', rate: null }, situations: [], since: null, stash: null,
      form: p.id === '10' ? [{ key: 'scoring_down', tone: 'bad', title: 'Scoring is down', detail: '10.5 points a game in his last 3, 17.4 for the season. His role has held' }]
        : p.id === '1007' ? [{ key: 'scoring_up', tone: 'good', title: 'Scoring is up', detail: '19.2 points a game in his last 3, 12.4 for the season. His role is the same' }] : [],
      signs: ['3', '1001'].includes(p.id) ? [{ key: 'fill_in', level: 'strong', title: 'Lead Back is back', detail: '20.0 points a game in the 3 games Lead Back missed, 5.0 with him playing' }] : [],
    }));
    const defs = [['tshare', 'Target share, season'], ['cshare', 'Carry share, season']].map(([key, label]) => ({ key, group: 'Role', label, format: 'pct', ranked: true, helps: true }));
    const fundamentals = { version: 1, season, week: m.current, runUTC: time, credit: 'test', trainingRows: 1, base: { QB: 10.92, RB: 7.1, WR: 6.64, TE: 4.51 },
      stats: Object.fromEntries(['QB', 'RB', 'WR', 'TE'].map((pos) => [pos, defs])), playRates: {}, rows };
    const weather = { version: 1, season, week: m.current, runUTC: time, credit: 'test',
      games: [{ home: 'MNE', away: 'RIV', kickoffUTC: new Date(Date.now() + 864e5).toISOString(), roof: 'outdoors', temp: 20, wind: 5, gust: 8, snow: 0, rain: 0 }] };
    const entry = { status: 'fresh', rows: 1, sourceUTC: time };
    const manifest = { version: 1, season, runUTC: time, nflreadpy: '0.1.5', files: Object.fromEntries(
      ['players', 'injuries', 'rosters', 'usage', 'depth', 'fundamentals', 'weather'].map((name) => [name + '.json', entry])) };
    process.stdout.write(JSON.stringify({ dataset, files: { 'manifest.json': manifest, 'fundamentals.json': fundamentals, 'weather.json': weather } }));
  `], { encoding: "utf8" }));
}

async function seed(page: Page, slump = false) {
  const { dataset, files } = build(slump);
  const state = initialState(dataset);
  const workspace: Workspace = { owner: "local", dataset, state: { ...state, filters: { ...state.filters, feelAnimation: "off" } }, datasetRevision: 0, stateRevision: 0, pendingDataset: false, pendingState: false, requestId: "synthetic-start-check", stateRequestId: "synthetic-start-check" };
  await page.route("https://a.espncdn.com/**", (route) => route.abort());
  await page.route("**/nflverse/*", (route) => {
    const body = files[new URL(route.request().url()).pathname.split("/").at(-1)!];
    return body ? route.fulfill({ contentType: "application/json", body: JSON.stringify(body) }) : route.fulfill({ status: 404, body: "" });
  });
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
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const width of [1280, 375]) {
  test(`Roster warns about starters and This week follows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await seed(page);
    const panel = page.getByRole("region", { name: "Start check", exact: true });
    await expect(panel.locator(".gd-sc-headline")).toHaveText("1 of your starters has a better option on your bench. Fixing it adds 4.7 points. Two starters are risky. Three to check before kickoff.");
    const rows = panel.locator(".gd-sc-row");
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(0)).toContainText("Cole Brannigan");
    await expect(rows.nth(0)).toContainText("The case against it");
    await expect(rows.nth(0)).toContainText("Dunn: Scoring is down. 10.5 points a game in his last 3");
    await expect(rows.nth(0).locator(".gd-sc-gain")).toHaveText(/^\+4\.7\d+% to score more(Close call)?$/);
    await expect(panel.locator(".gd-sc-row", { hasText: "Avery Whitfield" })).toContainText("Lead Back is back. 20.0 points a game");
    await expect(panel.locator(".gd-sc-row", { hasText: "Jalen Mercer" })).toContainText("Freezing game.");
    // Names stay left of the gain whether or not a row has reasons.
    for (const row of await rows.all()) {
      const [names, gain] = await Promise.all([row.locator(".gd-sc-names").boundingBox(), row.locator(".gd-sc-gain").boundingBox()]);
      expect(names!.x).toBeLessThan(gain!.x);
    }
    expect(await fits(page)).toBe(true);
    // This week shows the same lineup with the same warning.
    await page.goto("./#/overview");
    const lineup = page.getByRole("region", { name: /lineup by MPPG/ });
    await expect(lineup.locator(".wl", { hasText: "Cole Brannigan" }).getByRole("button", { name: /Start Dunn, \+4\.7 · \d+%/ })).toBeVisible();
    await expect(lineup.locator(".wl", { hasText: "Avery Whitfield" })).toContainText("Risky");
    expect(await fits(page)).toBe(true);
    // Starting the better player clears his row.
    await page.goto("./#/roster");
    await panel.getByRole("button", { name: "Start Marquise Dunn at FLEX", exact: true }).click();
    await expect(rows).toHaveCount(5);
    await expect(panel.locator(".gd-sc-headline")).toHaveText("Two starters are risky. Three to check before kickoff.");
  });
}

test("Player card lists things to know, then the two verdicts", async ({ page }) => {
  await seed(page);
  await page.goto("./#/player/1007");
  const card = page.getByRole("region", { name: "Things to know", exact: true });
  await expect(card.locator('li[data-tone="good"]').first()).toContainText("Scoring is up");
  await expect(card.locator('li[data-tone="good"]').nth(1)).toContainText("18% of Denver's targets");
  await expect(card.locator('li[data-tone="bad"]').first()).toContainText("Only 10% of carries");
  const verdicts = card.locator(".gd-ttk-verdict");
  await expect(verdicts.nth(0)).toHaveAttribute("data-tone", "bad");
  await expect(verdicts.nth(0)).toContainText("Start this week");
  await expect(verdicts.nth(1)).toHaveAttribute("data-tone", "good");
  await expect(verdicts.nth(1)).toContainText("Yes, for depth");
});

test("Free agents and the add step carry the same warning", async ({ page }) => {
  await seed(page);
  await page.goto("./#/player/1001");
  await page.getByRole("button", { name: "Add to roster", exact: true }).click();
  const before = page.locator(".gd-sc-before");
  await expect(before).toHaveAttribute("data-tone", "bad");
  await expect(before).toContainText("Before you add Free RB 1");
  await expect(before).toContainText("Lead Back is back.");
  // It warns and never blocks: the cut choices are still there.
  await expect(page.locator(".gd-add-table tbody tr").first().getByRole("button")).toBeEnabled();
});

test("Numbers explains the fundamentals and switches between tiles", async ({ page }) => {
  await seed(page);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("./#/player/1007");
    await page.reload();
    await page.getByRole("tab", { name: "Numbers" }).click();
    const tab = page.getByRole("tabpanel"), section = tab.getByRole("region", { name: "Fundamentals this week" });
    await expect(tab.locator(":scope > :first-child")).toHaveAttribute("aria-label", "Fundamentals this week");
    await expect(section).toContainText("An average RB scores 7.1");
    await expect(section.locator(".gd-nb-total")).toHaveText("10.0");
    const tiles = section.getByRole("button"), role = section.getByRole("button", { name: /^Role/ });
    const scoring = section.getByRole("button", { name: /^Scoring chances/ });
    await expect(tiles).toHaveCount(6);
    await expect(role).toHaveAttribute("aria-expanded", "true");
    const panel = section.locator(".gd-nb-panel");
    await expect(panel.getByRole("heading", { name: "Role" })).toBeVisible();
    await expect(panel).toContainText("Share of carries");
    await expect(panel).toContainText("80th");
    await expect(panel).toContainText("−1.0");
    await expect(panel).toContainText("Share of targets");
    await expect(panel).toContainText("3rd");
    await expect(panel).toContainText("+2.0");
    await scoring.click();
    await expect(scoring).toHaveAttribute("aria-expanded", "true");
    await expect(role).toHaveAttribute("aria-expanded", "false");
    await expect(panel.getByRole("heading", { name: "Scoring chances" })).toBeVisible();
    await expect(panel).toContainText("No games to judge yet");
    await expect(panel.locator(".gd-nb-key, .gd-nb-bar")).toHaveCount(0);
    await scoring.click();
    await expect(section.locator('[aria-expanded="true"]')).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    await expect(tab.getByRole("region", { name: "How he compares" })).toBeVisible();
    await expect(tab.locator("details", { hasText: "All numbers" }).first()).toHaveJSProperty("open", false);
    expect(await fits(page)).toBe(true);
  }
});

test("A starter in a slump is marked and gives way to a close backup", async ({ page }) => {
  await seed(page, true);
  const panel = page.getByRole("region", { name: "Start check", exact: true });
  await expect(panel.locator(".gd-sc-headline")).toContainText("Jalen Mercer is in a slump. Start Nico Reyes instead.");
  const row = panel.locator(".gd-sc-row", { hasText: "Jalen Mercer" });
  await expect(row).toContainText("In a slump: below his average in 8 of his last 8 games.");
  await expect(row.locator(".gd-sc-gain")).toHaveText("−1.0");
  await expect(row.locator(".gd-sc-gain")).not.toHaveClass(/gd-sc-good/);
  await page.goto("./#/overview");
  const week = page.getByRole("region", { name: /lineup by MPPG/ }).locator(".wl", { hasText: "Jalen Mercer" });
  await expect(week.locator(".gd-chip-tag", { hasText: "Slump" })).toBeVisible();
  await expect(week.getByRole("button", { name: /Start Reyes: Mercer is in a slump/ })).toBeVisible();
  await page.goto("./#/roster");
  await page.getByRole("button", { name: "⚡ Optimize lineup", exact: true }).click();
  await expect(page.locator(".gd-fm-ch", { hasText: "Start Nico Reyes at QB over Jalen Mercer" })).toBeVisible();
});
