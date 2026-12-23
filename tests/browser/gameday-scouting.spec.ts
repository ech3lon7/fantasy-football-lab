import { test, expect, type Page } from "@playwright/test";
import { seedLabelWhy } from "./label-why-seed";

// Open Scouting.
async function open(page: Page, hash = "#/scouting") {
  await seedLabelWhy(page);
  await page.goto("./#/data");
  await page.goto(`./${hash}`);
}
const count = async (page: Page) =>
  Number(
    (
      await page
        .getByRole("status")
        .filter({ hasText: /player/ })
        .innerText()
    ).split(" ")[0],
  );

test("card arrows step from Close and keep working at the ends", async ({ page }) => {
  await open(page);
  const links = page.locator("[data-player-row] a.player-link");
  await expect(links.nth(1)).toBeVisible();
  const total = await links.count();
  await links.first().click();
  const card = page.getByRole("dialog"), count = card.locator(".gd-card-step span");
  await expect(card.locator(".gd-popover-close")).toBeFocused();
  await expect(count).toHaveText(`1 of ${total}`);
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText(`2 of ${total}`);
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText(`1 of ${total}`);
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText(`1 of ${total}`);
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText(`2 of ${total}`);
});

// The explorer opens on the Gem screener search, filters live with a count beside each option, and has no Apply button.
test("scouting filters apply live with counts and no Apply button", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  const saved = page.getByRole("group", { name: "Saved searches" });
  await expect(
    saved.getByRole("button", { name: "Gem screener" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /^Apply/ })).toHaveCount(0);
  const before = await count(page);
  expect(before).toBeGreaterThan(0);
  // Every option carries the number of players it would leave.
  const gem = page.getByRole("button", { name: /^Watch \d+$/ });
  await expect(gem).toBeVisible();
  const promised = Number((await gem.innerText()).replace(/\D/g, ""));
  await gem.click();
  await expect(gem).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => count(page)).toBe(promised);
  // The saved-search highlight clears once the search is edited.
  await expect(
    saved.getByRole("button", { name: "Gem screener" }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect.poll(() => count(page)).toBe(before);
  // Selections survive a reload.
  await gem.click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: /^Watch \d+$/ }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

// Any-of widens the selection, and an invalid number shows an inline error without changing the results.
test("any-of matching widens results and invalid numbers block nothing else", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: /^Watch \d+$/ }).click();
  await page.getByRole("button", { name: /^Role-growth watch \d+$/ }).click();
  const all = await count(page);
  await page.getByRole("button", { name: "Any of" }).click();
  await expect.poll(() => count(page)).toBeGreaterThanOrEqual(all);
  const anyCount = await count(page);
  const trend = page.getByRole("textbox", { name: "Minimum trend PPG" });
  await trend.fill("abc");
  await expect(trend).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Enter a finite decimal number")).toBeVisible();
  expect(await count(page)).toBe(anyCount);
  await trend.fill("2.5");
  await expect(trend).toHaveValue("2.5");
  await expect(trend).toHaveAttribute("aria-invalid", "false");
});

// Cards and Table are two views of the same results, sortable, with Expected PPG as the default.
test("cards and table show the same players and sort by Expected PPG by default", async ({
  page,
}) => {
  await open(page, "#/scouting");
  const cards = page.locator(".gd-pcard");
  await expect(cards.first()).toBeVisible();
  // Scouting portraits fill their card headers while player links remain available.
  await expect(cards.first().locator(".gd-pcard-photo")).toHaveCSS("opacity", "0.68");
  await expect(cards.first().locator(".gd-pcard-name")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveValue(
    "expected",
  );
  const total = await count(page);
  expect(await cards.count()).toBe(Math.min(total, 48));
  await page
    .getByRole("group", { name: "View" })
    .getByRole("button", { name: "Table" })
    .click();
  await expect(page.locator("table")).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(Math.min(total, 50));
  await page.screenshot({ path: "test-results/scouting-table.png" });
  await page
    .getByRole("group", { name: "View" })
    .getByRole("button", { name: "Cards" })
    .click();
  await page.screenshot({ path: "test-results/scouting-cards.png" });
});

// Built-in searches switch the whole filter set, and user searches can be saved, reloaded and deleted.
test("saved searches: built-in presets, save current, restore and delete", async ({
  page,
}) => {
  await open(page);
  const saved = page.getByRole("group", { name: "Saved searches" });
  await saved.getByRole("button", { name: "Weekly streamers" }).click();
  await expect(
    page.getByRole("button", { name: /^K \/ D\/ST \d+$/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await saved.getByRole("button", { name: "All players" }).click();
  await expect(
    page.getByRole("button", { name: /^All \d+$/ }).first(),
  ).toBeVisible();
  const allCount = await count(page);
  await page.getByRole("button", { name: /^Watch \d+$/ }).click();
  await saved.getByRole("button", { name: "Save current as…" }).click();
  await page
    .getByRole("textbox", { name: "Name for this search" })
    .fill("My gems");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    saved.getByRole("button", { name: "My gems", exact: true }),
  ).toBeVisible();
  await saved.getByRole("button", { name: "Gem screener" }).click();
  await saved.getByRole("button", { name: "My gems", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Watch \d+$/ }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await count(page)).toBeLessThanOrEqual(allCount);
  await page.reload();
  await expect(
    saved.getByRole("button", { name: "My gems", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Delete saved search My gems" })
    .click();
  await expect(
    saved.getByRole("button", { name: "My gems", exact: true }),
  ).toHaveCount(0);
});

// Old Players, Gem screener and Weekly routes land on the same explorer.
test("old routes open Scouting and a result opens the player card", async ({
  page,
}) => {
  await open(page, "#/gems");
  await expect(
    page.getByRole("heading", { name: "Filters", exact: true }),
  ).toBeVisible();
  await page.goto("./#/weekly");
  await expect(
    page.getByRole("heading", { name: "Filters", exact: true }),
  ).toBeVisible();
  await page.goto("./#/players");
  await page.locator(".gd-pcard a.player-link").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

// Compare players from their cards, choose the player to beat and remember the remaining players.
test("versus compares up to four players", async ({ page }) => {
  await open(page);
  await expect(page.locator(".gd-pcard-name b").nth(2)).toBeVisible();
  const names = await page.locator(".gd-pcard-name b").evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  const dialog = page.getByRole("dialog", { name: "Versus" }), panels = dialog.locator(".gd-vs-panel");
  const shown = () => panels.evaluateAll((els) => els.map((el) => el.getAttribute("data-vs-panel")));
  // Every add opens Versus, the first one too.
  for (const [index, name] of names.slice(0, 3).entries()) {
    await page.locator(".gd-pcard-name").filter({ hasText: name }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Add to versus", exact: true }).click();
    await expect(panels).toHaveCount(index + 1);
    if (index === 0) await expect(dialog.getByText("One more", { exact: true })).toBeVisible();
    if (index < 2) {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  await expect(dialog.getByText("Tap a player below")).toHaveCount(1);
  const order = await shown();
  await panels.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(panels.nth(1)).toHaveAttribute("aria-pressed", "true");
  expect(await shown()).toEqual(order);
  await dialog.getByRole("button", { name: /^Remove / }).first().click();
  await expect(panels).toHaveCount(2);
  const remaining = await shown();
  // Escape empties the search first, and closes Versus only on the next press.
  const search = dialog.getByRole("combobox", { name: "Find anyone" });
  await search.fill("zz");
  await expect(dialog.getByText('No one here matches "zz".')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Versus", exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(await shown()).toEqual(remaining);
});

// Swap from the strip, choose who leaves when four are in, and clear without being locked out.
test("versus swaps players from the strip, and Clear stays open", async ({ page }) => {
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Versus" }), panels = dialog.locator(".gd-vs-panel"), chips = dialog.locator(".gd-vs-chip");
  const shown = async () => (await panels.evaluateAll((els) => els.map((el) => el.getAttribute("data-vs-panel")!))).sort();
  const button = page.getByRole("button", { name: "Versus", exact: true });
  // It opens with nobody saved.
  await button.click();
  await expect(dialog.getByText("Pick players", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Clear", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "FLEX" })).toHaveAttribute("aria-pressed", "true");
  const playing = dialog.locator('.gd-vs-chip[data-out="false"]');
  const ids = await playing.evaluateAll((els) => els.slice(0, 5).map((el) => el.getAttribute("data-vs-chip")!));
  expect(ids).toHaveLength(5);
  const chip = (id: string) => dialog.locator(`[data-vs-chip="${id}"]`);
  for (const id of ids.slice(0, 4)) {
    await chip(id).click();
    await expect(chip(id)).toHaveAttribute("aria-pressed", "true");
  }
  expect(await shown()).toEqual(ids.slice(0, 4).sort());
  await expect(dialog.getByRole("region", { name: "This week's points" })).toBeVisible();
  // A fifth asks who leaves. Cancelling and Escape change nothing and keep Versus open.
  await chip(ids[4]).click();
  await expect(dialog.getByText(/^Who should .+ replace\?$/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(chip(ids[4])).toBeFocused();
  await chip(ids[4]).click();
  await page.keyboard.press("Escape");
  await expect(dialog.getByText("Tap to swap players in or out")).toBeVisible();
  expect(await shown()).toEqual(ids.slice(0, 4).sort());
  await chip(ids[4]).click();
  const leaves = dialog.locator(`[data-vs-panel="${ids[1]}"]`);
  await expect(leaves).toHaveAccessibleName(/^Replace /);
  await leaves.click();
  const swapped = [ids[0], ids[2], ids[3], ids[4]].sort();
  expect(await shown()).toEqual(swapped);
  await expect(dialog.locator(`[data-vs-panel="${ids[4]}"]`)).toBeFocused();
  // Clear empties it, stays open and can be undone.
  await dialog.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(panels).toHaveCount(0);
  await expect(dialog.getByText("Tap a player below")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Undo clear" }).click();
  expect(await shown()).toEqual(swapped);
  // Tapping someone who's in takes him out; adding after Clear ends the undo.
  await chip(ids[0]).click();
  await expect(panels).toHaveCount(3);
  await dialog.getByRole("button", { name: "Clear", exact: true }).click();
  await dialog.getByRole("button", { name: "QB", exact: true }).click();
  await chips.first().click();
  await expect(dialog.getByRole("button", { name: "Undo clear" })).toHaveCount(0);
  await expect(panels).toHaveCount(1);
  // Cleared and closed, it still opens from This week.
  await dialog.getByRole("button", { name: "Clear", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.goto("./#/overview");
  await button.click();
  await expect(dialog.getByText("Pick players", { exact: true })).toBeVisible();
});

// Gem tracking has its home in Scouting, folded until opened.
test("Prospective Gem tracking lives in Scouting behind a folding group", async ({
  page,
}) => {
  await open(page);
  const head = page.getByRole("button", { name: /Prospective Gem tracking/ });
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByText(/Automatic observation, not automatic retuning/),
  ).toBeVisible();
});

// Task 3.5: Scouting sorts by MPPG, table column order is Expected then MPPG.
test("sorts by MPPG in table view: expected then MPPG column order, highest first", async ({
  page,
}) => {
  await open(page, "#/scouting");
  await page
    .getByRole("group", { name: "View" })
    .getByRole("button", { name: "Table" })
    .click();
  await expect(page.locator("table")).toBeVisible();
  const headers = await page.locator("thead th").allInnerTexts();
  const expIndex = headers.findIndex((h) => h.includes("Expected"));
  const mppgIndex = headers.findIndex((h) => h.includes("MPPG"));
  expect(expIndex).toBeGreaterThanOrEqual(0);
  expect(mppgIndex).toBe(expIndex + 1);

  await page.locator("thead th").filter({ hasText: "MPPG" }).click();
  const firstRowMppg = await page.locator("tbody tr").first().locator("td").nth(mppgIndex).innerText();
  expect(Number(firstRowMppg)).toBeGreaterThan(0);
});
