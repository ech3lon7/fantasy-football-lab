import { expect, test } from "@playwright/test";
import { seedFormation } from "./formation-seed";

for (const width of [1320, 375]) {
  test(`NFL availability tags, reasons and audit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const time = "2026-12-09T09:00:00Z";
    const fresh = (rows: number) => ({ status: "fresh", rows, sourceUTC: time });
    const missing = { status: "missing", rows: 0, sourceUTC: null };
    const files: Record<string, unknown> = {
      "manifest.json": { version: 1, season: 2026, runUTC: time, nflreadpy: "0.1.5", files: {
        "players.json": fresh(3), "injuries.json": fresh(2), "rosters.json": fresh(3),
        "usage.json": missing, "depth.json": missing,
      } },
      "players.json": [
        { espn: "7", gsis: "g7", pfr: null, name: "Cole Brannigan", pos: "WR", team: "MNE" },
        { espn: "10", gsis: "g10", pfr: null, name: "Marquise Dunn", pos: "RB", team: "MNE" },
        { espn: "16", gsis: "g16", pfr: null, name: "Diego Carr", pos: "K", team: "RIV" },
      ],
      "injuries.json": [
        { gsis: "g7", week: 10, team: "MNE", report: "Out", practice: null, injury: null },
        { gsis: "g10", week: 10, team: "MNE", report: "Questionable", practice: "Did Not Participate In Practice", injury: null },
      ],
      "rosters.json": [
        { gsis: "g7", week: 10, team: "MNE", status: "ACT" },
        { gsis: "g10", week: 10, team: "MNE", status: "ACT" },
        { gsis: "g16", week: 10, team: "RIV", status: "RES" },
      ],
    };
    await page.route("**/nflverse/*", (route) => route.fulfill({
      contentType: "application/json", body: JSON.stringify(files[new URL(route.request().url()).pathname.split("/").at(-1)!]),
    }));
    await seedFormation(page);
    const backups = [
      { label: "RB1", name: "Marquise Dunn", tag: "Q" },
      { label: "K", name: "Diego Carr", tag: "IR" },
    ].map(({ label, name, tag }) => ({ tag, row: page.locator(`.gd-fs[data-label="${label}"] .gd-fc-bk`)
      .filter({ has: page.getByRole("button", { name: `Start ${name} in this slot`, exact: true }) }) }));
    for (const { row, tag } of backups) await expect(row.locator(".gd-chip-warning")).toHaveText(tag);
    const card = page.locator('.gd-fs[data-label="FLEX"] .gd-fc-ph');
    await expect(card.locator(".gd-fc-status .gd-chip-warning")).toHaveText("Out");
    await expect(card.locator(".gd-fc-status .gd-chip-warning")).toHaveAttribute("title", /^Out on the NFL injury report/);
    if (width === 375) {
      await page.locator('.gd-fs[data-label="RB1"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/availability-tags-${width}.png`, animations: "disabled" });
    } else {
      await page.locator(".gd-fm").screenshot({ path: `test-results/availability-tags-${width}.png`, animations: "disabled" });
    }
    for (const { row } of backups) {
      const startInside = await row.evaluate((element) => {
        const parent = element.getBoundingClientRect();
        const button = element.querySelector('button[aria-label^="Start "]')!.getBoundingClientRect();
        return button.left >= parent.left && button.right <= parent.right && button.top >= parent.top && button.bottom <= parent.bottom;
      });
      expect(startInside).toBe(true);
    }
    const geometry = await card.evaluate((element) => {
      const rect = (selector: string) => {
        const r = element.querySelector(selector)!.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      const tag = rect(".gd-fc-status");
      const overlaps = [".gd-fc-badge", ".gd-fc-flex", ".gd-fc-pin"].map((selector) => {
        const r = rect(selector);
        return tag.left < r.right && tag.right > r.left && tag.top < r.bottom && tag.bottom > r.top;
      });
      const parent = element.getBoundingClientRect();
      return { overlaps, inside: tag.left >= parent.left && tag.right <= parent.right && tag.top >= parent.top && tag.bottom <= parent.bottom };
    });
    expect(geometry).toEqual({ overlaps: [false, false, false], inside: true });
    await page.goto("./#/week");
    await expect(page.getByText("Cole Brannigan is Out (NFL injury report) in starter slot", { exact: true })).toBeVisible();
    await page.goto("./#/lab/audits");
    await expect(page.getByText("Availability for Week 10: 3 players with a status", { exact: true })).toBeVisible();
  });
}
