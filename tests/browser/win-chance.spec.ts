import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import type { Dataset, Workspace } from "../../src/domain/contracts";
import { seedFormation } from "./formation-seed";

test("This week shows the win chance, the card explains MPPG, and the switch brings the old number back", async ({ page }) => {
  // Build the synthetic league and its forecast in Node, the same way the other seeds do.
  const { dataset, files }: { dataset: Dataset; files: Record<string, unknown> } = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
    `import { matchupFixture, forecastData } from './tests/matchup-fixture.ts';
     const data = forecastData(['1','2','3','4','5','6','7','10'], 10);
     process.stdout.write(JSON.stringify({ dataset: await matchupFixture(), files: { ...data, manifest: data.manifest } }));`], { encoding: "utf8" }));
  await page.route("**/nflverse/*.json", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!.replace(".json", "");
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(files[name] ?? null) });
  });
  await page.route("https://a.espncdn.com/**", (route) => route.abort());
  await seedFormation(page, {}, { feelAnimation: "off" });
  await page.evaluate(async (dataset) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("fantasy-football-lab", 1);
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const tx = db.transaction("current", "readwrite"), store = tx.objectStore("current"), read = store.get("local");
    read.onsuccess = () => { store.put({ ...(read.result as Workspace), dataset }, "local"); };
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    db.close();
  }, dataset);
  await page.goto("./#/overview");
  await page.reload();
  const win = page.locator(".gd-win");
  await expect(page.locator(".gd-week-league")).toHaveText("vs Test B · 0–0");
  await expect(win).toContainText(/%\s*to win/);
  await win.click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("region", { name: "Test A" })).toContainText("Jalen Mercer");
  await expect(details.getByRole("region", { name: "Test B" })).toBeVisible();
  await expect(details).toContainText("Uses your opponent's best available lineup.");
  await page.keyboard.press("Escape");
  // Rashad Vance: forecast 10, ESPN 11.4.
  await page.goto("./#/player/2");
  await expect(page.locator(".gd-mppg-mix")).toHaveText(/^Forecast 10\.0 · ESPN 11\.4 · Old MPPG \d+\.\d$/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("./#/lab/settings");
  await page.getByRole("group", { name: "Weekly number" }).getByRole("button", { name: "Old" }).click();
  await page.goto("./#/player/2");
  await expect(page.locator(".gd-card-mppg")).toContainText("MPPG");
  await expect(page.locator(".gd-mppg-mix")).toHaveCount(0);
});
