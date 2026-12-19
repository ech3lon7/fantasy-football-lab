import { test, expect, type Page } from "@playwright/test";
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

test("Breakout watch explains the missing forecast", async ({ page }) => {
  await openMap(page);
  await page.getByRole("group", { name: "Map by" }).getByRole("button", { name: /^Breakout watch/ }).click();
  await expect(page.getByRole("note").filter({ hasText: "Breakout watch needs this week's forecast" })).toBeVisible();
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
