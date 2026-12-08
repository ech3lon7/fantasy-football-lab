import { expect, test } from "@playwright/test";
import { seedFormation } from "./formation-seed";
import type { LinesSnapshot } from "../../src/domain/betting-lines";

test("player card explains the seeded betting lines", async ({ page }) => {
  const dataset = await seedFormation(page);
  const quarterback = dataset.tables.ModelPlayers.find(
    (p) => String(p.PlayerID) === "1",
  )!;
  const snapshot: LinesSnapshot = {
    version: 1,
    season: Number(dataset.tables.ModelContext[0].Season),
    fetchedUTC: new Date().toISOString(),
    games: [
      {
        week: Number(dataset.tables.ModelContext[0].CurrentWeek),
        home: String(quarterback.NFLTeam),
        away: "OTHER",
        spread: 7,
        total: 48,
        kickoffET: "2026-11-22 13:00",
      },
    ],
  };
  await page.evaluate(async (lines) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fantasy-football-lab", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("current", "readwrite");
      tx.objectStore("current").put(lines, "nflverse-lines");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, snapshot);
  await page.reload();
  await page.locator('.gd-fs[data-slot="QB"] .gd-fc-nm').click();
  const explanation = page.locator(".gd-card-mppg small[title]");
  await expect(explanation).toContainText("expected");
  await expect(explanation).toContainText("lines as of");
});

test("player card explains that betting lines are unavailable without a snapshot", async ({
  page,
}) => {
  await seedFormation(page);
  await page.locator('.gd-fs[data-slot="QB"] .gd-fc-nm').click();
  await expect(page.locator(".gd-card-mppg small[title]")).toContainText(
    "betting lines unavailable",
  );
});
