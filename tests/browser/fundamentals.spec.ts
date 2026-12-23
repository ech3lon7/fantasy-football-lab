import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { initialState, type Dataset, type Workspace } from "../../src/domain/contracts";

// The synthetic league plus a fundamentals file in which every bench player beats the starters in the set lineup,
// so each starter with a bench option is a close call; the first RB starter also has a key-teammate chip.
function build(): { dataset: Dataset; fundamentals: unknown; manifest: unknown; pair: string[] } {
  return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { swapFinderFixture } from './tests/fixtures.ts';
    import { evaluate } from './src/domain/valuation.ts';
    import { setLineup } from './src/domain/start-check.ts';
    const dataset = await swapFinderFixture(20);
    const m = evaluate(dataset, dataset.settings);
    const set = setLineup(m, '1', undefined).rows;
    const starters = new Set(set.flatMap((s) => s.player ? [s.player.id] : []));
    const firstRb = set.find((s) => s.slot === 'RB' && s.player)?.player.id;
    const time = new Date().toISOString();
    const rows = m.players.filter((p) => ['QB', 'RB', 'WR', 'TE'].includes(p.pos) && p.owner !== '2').map((p) => ({
      gsis: 'g' + p.id, espn: p.id, name: p.name, pos: p.pos, team: 'TST', opp: 'OPP', total: starters.has(p.id) ? 5 : p.owner === '1' ? 30 : 1,
      groups: { Role: p.id === firstRb ? 2.5 : 1.5, 'Scoring chances': 0.2, Efficiency: -0.1, Matchup: 0, Game: 0.4, 'Depends on': -0.3 },
      stats: [[0.27, 6, 1.5]], plays: { text: 'Active', rate: null },
      situations: p.id === firstRb ? [{ key: 'car_out', label: 'Lead RB out', effect: 24, who: ['Other Back (45% of carries)'], chip: true }] : [],
      since: p.id === firstRb ? { week: 3, change: 6, text: 'Since Week 3: 18.0 points a game (before 12.0).' } : null,
    }));
    const fundamentals = { version: 1, season: 2026, week: m.current, runUTC: time, credit: 'test', trainingRows: 1, base: {},
      stats: Object.fromEntries(['QB', 'RB', 'WR', 'TE'].map((pos) => [pos, [{ key: 'tshare', group: 'Role', label: 'Target share, season', format: 'pct', ranked: true }]])),
      playRates: { Full: 92 }, rows };
    const entry = { status: 'fresh', rows: 1, sourceUTC: time };
    const manifest = { version: 1, season: 2026, runUTC: time, nflreadpy: '0.1.5', files: Object.fromEntries(
      ['players', 'injuries', 'rosters', 'usage', 'depth', 'fundamentals'].map((name) => [name + '.json', entry])) };
    process.stdout.write(JSON.stringify({ dataset, fundamentals, manifest, pair: [...starters].slice(0, 2) }));
  `], { encoding: "utf8" }));
}

async function seed(page: Page): Promise<string[]> {
  const { dataset, fundamentals, manifest, pair } = build();
  const state = initialState(dataset);
  const workspace: Workspace = { owner: "local", dataset, state: { ...state, filters: { ...state.filters, feelAnimation: "off" } }, datasetRevision: 0, stateRevision: 0, pendingDataset: false, pendingState: false, requestId: "synthetic-fundamentals", stateRequestId: "synthetic-fundamentals" };
  await page.route("https://a.espncdn.com/**", (route) => route.abort());
  await page.route("**/nflverse/*", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1);
    const body = name === "manifest.json" ? manifest : name === "fundamentals.json" ? fundamentals : null;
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
  await page.goto("./#/overview");
  await page.reload();
  return pair;
}

test("This week compares starters head to head and flags close calls", async ({ page }) => {
  await seed(page);
  const lineup = page.getByRole("region", { name: /lineup by MPPG/ });
  await expect(lineup.getByText("Close call", { exact: true }).first()).toBeVisible();
  await expect(lineup.getByText("Lead RB out +24%", { exact: true })).toBeVisible();
  const row = lineup.locator(".wl", { hasText: "Lead RB out +24%" });
  await row.getByRole("button", { name: /^Compare/ }).click();
  const panel = page.getByRole("region", { name: /head-to-heads$/ });
  await expect(panel.locator(".gd-h2h-trend")).toHaveText("Since Week 3: 18.0 points a game (before 12.0).");
  const challenger = panel.locator(".gd-h2h-challenger").first();
  await expect(challenger).toHaveAccessibleName(/Close call\.$/);
  await expect(challenger.getByText("Close call", { exact: true })).toBeVisible();
  await challenger.click();
  const duel = panel.getByRole("region", { name: /^Head-to-head:/ });
  await expect(duel.locator('.gd-h2h-verdict[data-kind="fundamentals"]')).toContainText("30.0");
  await duel.getByRole("button", { name: /^Role:/ }).click();
  await expect(duel.locator(".gd-h2h-pair li").first()).toContainText("27% · RB #6");
  await row.getByRole("button", { name: /^Compare/ }).click();
  await expect(panel).toHaveCount(0);
});

test("Versus shows the fundamentals head-to-head below the odds", async ({ page }) => {
  const pair = await seed(page);
  await expect(page.getByRole("region", { name: /lineup by MPPG/ })).toBeVisible();
  for (const id of pair) {
    await page.goto("./#/player/" + id);
    await page.getByRole("dialog").getByRole("button", { name: "Add to versus", exact: true }).click();
  }
  const duel = page.getByRole("region", { name: "Fundamentals" });
  await expect(duel.locator(".gd-vs-ring-face b")).toHaveText(["5.0", "5.0"]);
  await expect(duel.getByText("Plays: Active.", { exact: false })).toHaveCount(2);
  // A stat with points but no value of its own still shows its points.
  await duel.getByRole("button", { name: /^Depends on:/ }).click();
  const rest = duel.getByRole("row", { name: /^Everything else, against the average player/ });
  await expect(rest.getByRole("cell")).toHaveText(["−0.3", "−0.3"]);
});

test("Versus keeps each player's edge on his own side", async ({ page }) => {
  const pair = await seed(page);
  await expect(page.getByRole("region", { name: /lineup by MPPG/ })).toBeVisible();
  for (const id of pair) {
    await page.goto("./#/player/" + id);
    await page.getByRole("dialog").getByRole("button", { name: "Add to versus", exact: true }).click();
  }
  const dialog = page.getByRole("dialog", { name: "Versus" });
  const duel = dialog.getByRole("region", { name: "Fundamentals" });
  const heads = duel.locator(".gd-vs-group-head");
  await expect(heads.first()).toBeVisible();
  const index = await heads.evaluateAll((els) => els.findIndex((el) =>
    [...el.querySelectorAll(".gd-vs-track i")].some((bar) => bar.getBoundingClientRect().width > 1)));
  expect(index).toBeGreaterThanOrEqual(0);
  const head = heads.nth(index);
  const side = async () => {
    const track = (await head.locator(".gd-vs-track").boundingBox())!;
    const bars = await head.locator(".gd-vs-track i").evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 1).map((r) => r.x + r.width / 2));
    expect(bars.length).toBe(1);
    return bars[0] < track.x + track.width / 2;
  };
  // The key names both players, and the number names whoever has the edge, never the player who trails.
  const named = async () => {
    const [left, right] = (await duel.locator(".gd-vs-key span").allTextContents()).map((x) => x.replace(/[◀▶]/g, "").trim());
    expect(right).not.toContain("other player");
    const leader = await head.locator(".gd-vs-lane-number small").textContent();
    expect((await side()) ? left : right).toBe(`${leader}'s edge`);
    return leader;
  };
  const before = await side(), leader = await named();
  await head.click();
  await dialog.locator('.gd-vs-panel[aria-pressed="false"]').first().click();
  expect(await side()).toBe(!before);
  expect(await named()).toBe(leader);
});
