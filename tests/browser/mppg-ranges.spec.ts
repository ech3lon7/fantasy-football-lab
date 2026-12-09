import { expect, test, type Locator } from "@playwright/test";
import { evaluate } from "../../src/domain/valuation";
import { calculateMppg } from "../../src/domain/mppg";
import { seedFormation } from "./formation-seed";

async function textFits(locator: Locator) {
  return locator.evaluate((element) => {
    const parent = element.parentElement!.getBoundingClientRect();
    const range = document.createRange(); range.selectNodeContents(element);
    return [...range.getClientRects()].every((r) => r.left >= parent.left - 1 && r.right <= parent.right + 1);
  });
}

for (const width of [1280, 375]) {
  test(`MPPG ranges and unavailable player at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.route("**/nflverse/*", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route("https://a.espncdn.com/**", (route) => route.abort());
    const dataset = await seedFormation(page, {}, { feelAnimation: "off" });
    const m = evaluate(dataset, dataset.settings), range = calculateMppg(m, m.byId.get("1")!).range!;
    const middle = `usually ${range.lowerMiddle.toFixed(1)}–${range.upperMiddle.toFixed(1)}`;
    await page.goto("./#/week");
    const row = page.locator(".wl").filter({ has: page.getByRole("button", { name: "Jalen Mercer", exact: true }) });
    const usually = row.getByText(middle, { exact: true });
    await expect(usually).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/mppg-ranges-week-${width}.png`, animations: "disabled" });
    expect(await textFits(usually)).toBe(true);
    const rows = page.locator(".wl:not(.wl-h)");
    if (width === 375) {
      for (const lineupRow of await rows.all()) {
        const geometry = await lineupRow.evaluate((element) => {
          const name = element.querySelector(".wln button")?.getBoundingClientRect();
          const mppg = element.querySelector(".wl-mppg")!.getBoundingClientRect();
          const row = element.getBoundingClientRect();
          return {
            overlap: !!name && name.left < mppg.right && name.right > mppg.left && name.top < mppg.bottom && name.bottom > mppg.top,
            width: row.width, scrollWidth: element.scrollWidth, viewport: window.innerWidth,
          };
        });
        expect(geometry.overlap).toBe(false);
        expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.viewport);
      }
    } else {
      for (const lineupRow of await page.locator(".wl").all()) {
        const columns = await lineupRow.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" "));
        expect(columns).toHaveLength(4);
        expect([columns[0], columns[2], columns[3]]).toEqual(["56px", "110px", "110px"]);
      }
    }
    await page.goto("./#/player/1");
    const card = page.locator(".gd-card-mppg");
    const typical = card.locator("small").filter({ hasText: /^Typical / });
    await expect(typical).toContainText(`Typical ${range.typical.toFixed(1)} · ${middle} (half of weeks)`);
    await expect(typical).toContainText(" · as of import ");
    await expect(card.getByText(`8 in 10 weeks: ${range.low.toFixed(1)}–${range.high.toFixed(1)}`, { exact: true })).toBeVisible();
    await expect(card.getByText(`1 in 10 weeks above ${range.high.toFixed(1)}`, { exact: true })).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/mppg-ranges-player-${width}.png`, animations: "disabled" });
    for (const line of await card.locator("small").filter({ hasText: /^(Typical |8 in 10 weeks:|1 in 10 weeks above)/ }).all()) {
      expect(await textFits(line)).toBe(true);
    }
    await page.goto("./#/player/19");
    await expect(card.locator("strong")).toHaveText("—");
    await expect(card.getByText("Out", { exact: true })).toBeVisible();
    await expect(card.getByText(/Typical |usually |8 in 10 weeks:|1 in 10 weeks above/)).toHaveCount(0);
  });
}
