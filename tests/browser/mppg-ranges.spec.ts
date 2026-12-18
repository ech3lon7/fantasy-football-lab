import { expect, test, type Page } from "@playwright/test";
import { evaluate } from "../../src/domain/valuation";
import { calculateMppg } from "../../src/domain/mppg";
import { setLineup } from "../../src/domain/start-check";
import { mppgBar, mppgBarGeometry, mppgBarScale, type MppgBar } from "../../src/domain/view/mppg-bar";
import type { Dataset, Workspace } from "../../src/domain/contracts";
import { seedFormation } from "./formation-seed";

const removed = /Typical |usually |8 in 10 weeks|1 in 10 weeks above|as of import/;
const label = (b: MppgBar) => `MPPG ${b.value.toFixed(1)}; normal ${b.lowerMiddle.toFixed(1)}–${b.upperMiddle.toFixed(1)}; bad ${b.low.toFixed(1)}; great ${b.high.toFixed(1)}`;

async function writeData(page: Page, dataset: Dataset) {
  await page.evaluate(async (dataset) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("fantasy-football-lab", 1);
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const tx = db.transaction("current", "readwrite"), store = tx.objectStore("current");
    const read = store.get("local");
    read.onsuccess = () => { const w = read.result as Workspace; store.put({ ...w, dataset }, "local"); };
    store.put({ version: 1, season: Number(dataset.tables.ModelContext[0].Season), fetchedUTC: new Date().toISOString(),
      games: [{ week: Number(dataset.tables.ModelContext[0].CurrentWeek), home: "MNE", away: "SOFT", spread: 0, total: 48, kickoffET: null }],
    }, "nflverse-lines");
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    db.close();
  }, dataset);
  await page.reload();
}

for (const width of [1280, 375]) {
  test(`MPPG ranges and unavailable player at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.route("**/nflverse/*", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("https://a.espncdn.com/**", (route) => route.abort());
    const dataset = await seedFormation(page, {}, { feelAnimation: "off" });
    const m = evaluate(dataset, dataset.settings), wl = setLineup(m, "1", undefined);
    const bars = wl.rows.map((r) => r.mppg ? mppgBar(r.mppg) : null), scale = mppgBarScale(bars);
    await page.goto("./#/week");
    await expect(page.locator(".wl-h")).toContainText("bad · normal · great");
    const rows = page.locator(".wl:not(.wl-h)");
    await expect(rows).toHaveCount(wl.rows.length);
    for (const [i, bar] of bars.entries()) {
      const root = rows.nth(i).locator('.gd-mbar[data-variant="row"]');
      await expect(root).toHaveCount(bar ? 1 : 0);
      if (bar) await expect(root).toHaveAttribute("aria-label", label(bar));
    }
    for (const { bar, i } of bars.map((bar, i) => ({ bar, i })).filter((x) => x.bar).slice(0, 2)) {
      const measured = await rows.nth(i).locator(".gd-mbar").evaluate((el) => {
        const track = el.querySelector(".gd-mbar-track")!.getBoundingClientRect(), line = el.querySelector(".gd-mbar-line")!.getBoundingClientRect();
        return { offset: line.left - track.left, width: track.width };
      });
      expect(Math.abs(measured.offset - mppgBarGeometry(bar!, scale).line[0] / 100 * measured.width)).toBeLessThanOrEqual(1);
    }
    await expect(page.locator(".wl").getByText(removed)).toHaveCount(0);
    const warningRow = rows.filter({ has: page.getByRole("button", { name: "Rashad Vance", exact: true }) });
    await expect(warningRow.locator(".gd-mwarn")).toHaveText("⚠ 1");
    await warningRow.locator(".gd-mwarn").click();
    await expect(page.getByRole("dialog", { name: "Rashad Vance · MPPG warnings", exact: true })).toContainText("Betting lines unavailable");
    await page.keyboard.press("Escape");
    if (width === 375) expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/mppg-ranges-week-${width}.png`, animations: "disabled" });
    await page.goto("./#/player/2");
    const card = page.locator(".gd-card-mppg"), bar = mppgBar(calculateMppg(m, m.byId.get("2")!))!;
    const cardBar = card.locator('.gd-mbar[data-variant="card"]');
    await expect(cardBar).toHaveAttribute("aria-label", label(bar));
    for (const text of [`MPPG ${bar.value.toFixed(1)}`, `bad ${bar.low.toFixed(1)} · great ${bar.high.toFixed(1)}`, "normal"])
      await expect(cardBar.getByText(text, { exact: true })).toBeVisible();
    await expect(card.getByText(removed)).toHaveCount(0);
    await expect(card.locator(".gd-mwarn")).toHaveText("⚠ 1");
    await card.locator(".gd-mwarn").click();
    await expect(page.getByRole("dialog", { name: "Rashad Vance · MPPG warnings", exact: true })).toContainText("Betting lines unavailable");
    await page.keyboard.press("Escape");
    await page.screenshot({ path: `test-results/mppg-ranges-player-${width}.png`, animations: "disabled" });
    await page.getByRole("tab", { name: "Calculation", exact: true }).click();
    await expect(page.locator(".gd-calc-sub")).toHaveText("MPPG this week");
    await expect(page.locator(".gd-calc-mppg")).toHaveText(calculateMppg(m, m.byId.get("2")!).buildLine);
    await page.goto("./#/player/19");
    await expect(card.locator("strong")).toHaveText("—");
    await expect(card.getByText("Out", { exact: true })).toBeVisible();
    await expect(card.locator(".gd-mbar")).toHaveCount(0);
    await expect(card.locator(".gd-mwarn")).toHaveCount(0);
  });
}

test("MPPG range bar hides colliding band ends and preserves the essential labels", async ({ page }) => {
  const dataset = await seedFormation(page, {}, { feelAnimation: "off" });
  const m = evaluate(dataset, dataset.settings), b = mppgBar(calculateMppg(m, m.byId.get("1")!))!;
  expect(b.high - b.low).toBeLessThan(1);
  await page.goto("./#/player/1");
  const root = page.locator(".gd-card-mppg .gd-mbar");
  await expect(root.locator("[data-band-end][hidden]")).not.toHaveCount(0);
  await expect(root.locator(".gd-mbar-value")).toBeVisible();
  await expect(root.locator(".gd-mbar-combined")).toHaveText(`bad ${b.low.toFixed(1)} · great ${b.high.toFixed(1)}`);
  await expect(root.locator(".gd-mbar-combined")).toBeVisible();
  await expect(root.locator(".gd-mbar-bad")).toBeHidden();
  await expect(root.locator(".gd-mbar-great")).toBeHidden();
  const labels = await root.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll("span")).filter((label) => !label.hidden).map((label) => {
      const rect = label.getBoundingClientRect();
      return { text: label.textContent, left: rect.left - bounds.left, right: rect.right - bounds.left, width: bounds.width };
    });
  });
  expect(labels.length).toBeGreaterThanOrEqual(3);
  for (const label of labels) {
    expect(label.left, label.text ?? "label").toBeGreaterThanOrEqual(-.5);
    expect(label.right, label.text ?? "label").toBeLessThanOrEqual(label.width + .5);
  }
});

test("MPPG zero has only its value and warnings; a usable forecast without warnings has no indicator", async ({ page }) => {
  const dataset = await seedFormation(page, {}, { feelAnimation: "off" });
  const player = dataset.tables.ModelPlayers.find((p) => String(p.PlayerID) === "2")!;
  player.Current_Week_Projection = 0;
  await writeData(page, dataset);
  await page.goto("./#/player/2");
  const card = page.locator(".gd-card-mppg");
  await expect(card.locator("strong")).toHaveText("0.0");
  await expect(card.locator(".gd-mbar")).toHaveCount(0);
  await expect(card.locator(".gd-mwarn")).toHaveText("⚠ 2");
  await card.locator(".gd-mwarn").click();
  const warnings = page.getByRole("dialog", { name: "Rashad Vance · MPPG warnings", exact: true });
  await expect(warnings.locator(".gd-mwarn-list li")).toHaveCount(2);
  await expect(warnings.locator(".gd-mwarn-list li b")).toHaveText(["ESPN projects 0", `Range from all ${String(player.Position)}s games`]);
  await page.keyboard.press("Escape");
  await expect(card.getByText(removed)).toHaveCount(0);
  player.Current_Week_Projection = 11.4;
  await writeData(page, dataset);
  await expect(card.locator(".gd-mbar")).toHaveCount(1);
  await expect(card.locator(".gd-mwarn")).toHaveCount(0);
});
