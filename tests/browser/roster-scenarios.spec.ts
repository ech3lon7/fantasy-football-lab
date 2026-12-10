import { openRosterTools } from "./roster-workspace-helpers";
import { openTradeDetails, openSavedTrades, openManualPlayers, waitForFindResults } from "./trade-workspace-helpers";
import { test, expect, type Page, type Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import {
  initialState,
  type Dataset,
  type Workspace,
} from "../../src/domain/contracts";

// Exercise the built app and real workers using synthetic league data and the normal IndexedDB workspace.
async function seed(page: Page, flexBye = false, temporary = false) {
  const dataset: Dataset = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        // Optional synthetic RBs reproduce a FLEX selection during a bye without importing private data.
        `import {starterFixture} from './tests/fixtures.ts';
         import {fromTables} from './src/import/workbook.ts';
         const d=await starterFixture();
         d.tables.ModelPlayers.find(p=>p.PlayerID===100).Droppable=false;
         if(${flexBye}) {
           d.tables.ModelContext[0].BenchSlots=8;
           for(const [id,name,score,pro] of [[400,'Reserve RB',10,1],[401,'Bye RB',35,2]]) {
             d.tables.ModelPlayers.push({...d.tables.ModelPlayers.find(p=>p.PlayerID===1),PlayerID:id,Player:name,OnTeamID:1,ProTeamID:pro,ActualPoints:score*5,Actual_PPG:score,Last3_PPG:score,ScoreSD:0,ESPN_Projected_PPG:score,ESPN_Projected_Total:score*17});
             d.tables.ModelHistory.push(...d.tables.ModelHistory.filter(h=>h.PlayerID===1).map(h=>({...h,PlayerID:id,Points:score})));
             d.tables.ModelRosters.push({PlayerID:id,TeamID:1,LineupSlotID:20});
           }
         }
         // Temporary OUT players remain ordinary bench/starter candidates; the high-scoring actual IR player must stay excluded.
         if(${temporary}) {
           for(const id of [101,200]) d.tables.ModelPlayers.find(p=>p.PlayerID===id).InjuryStatus='OUT';
           const base=d.tables.ModelPlayers.find(p=>p.PlayerID===101);
           d.tables.ModelPlayers.push({...base,PlayerID:402,Player:'Actual IR QB',ActualPoints:500,Actual_PPG:100,Last3_PPG:100,ScoreSD:0,ESPN_Projected_PPG:100,ESPN_Projected_Total:1700});
           d.tables.ModelHistory.push(...d.tables.ModelHistory.filter(h=>h.PlayerID===101).map(h=>({...h,PlayerID:402,Points:100})));
           d.tables.ModelRosters.push({PlayerID:402,TeamID:1,LineupSlotID:21});
         }
         process.stdout.write(JSON.stringify(${flexBye}||${temporary}?await fromTables(d.tables,d.settings):d));`,
      ],
      { encoding: "utf8" },
    ),
  );
  const workspace: Workspace = {
    owner: "local",
    dataset,
    state: {
      ...initialState(dataset),
      draft: { teamA: "1", teamB: "2", give: ["101"], get: ["200"] },
    },
    datasetRevision: 0,
    stateRevision: 0,
    pendingDataset: false,
    pendingState: false,
    requestId: "test",
    stateRequestId: "test",
  };
  await page.route("https://a.espncdn.com/**", (route) => route.abort());
  await page.goto("./");
  await page.evaluate(async (value) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("fantasy-football-lab", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("current");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("current", "readwrite");
      tx.objectStore("current").put(value, "local");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, workspace);
  await page.reload();
  await openRosterTools(page);
  await page.goto("./#/roster");
  await openRosterTools(page);
  await expect(
    page.getByRole("heading", {
      name: "Hypothetical roster simulator",
      exact: true,
    }),
  ).toBeVisible();
  return dataset;
}

// The players a Manual analyzer user can send from their own team, matched by name.
const sendable = (page: Page, name: string) =>
  page
    .locator('.gd-picker[aria-label="Players you send"]')
    .getByRole("button", { name: new RegExp(name) });

// The players a Manual analyzer user can receive from the partner team, matched by name.
const receivable = (page: Page, name: string) =>
  page
    .locator('.gd-picker[aria-label="Players you receive"]')
    .getByRole("button", { name: new RegExp(name) });

// Open Find trades; the broad search considers the whole roster, so there is nothing to set before searching.
async function openFind(page: Page) {
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await page.getByRole("tab", { name: "Find trades", exact: true }).click();
}

// The inline wheel's hub holds the one Search button Find trades now has.
const wheel = (page: Page) =>
  page.getByRole("dialog", { name: "Trade filters" });

// Run the broad search from the inline wheel and wait for its coverage line.
async function searchAll(page: Page, search: Locator) {
  await wheel(page).getByRole("button", { name: "Search", exact: true }).click();
  // Progress also mentions possible trades; only the final coverage line means filtering and animations have settled.
  await expect(search.getByText(/^Checked all [\d,]+ possible trades/)).toBeVisible({ timeout: 60000 });
  // Wait for worker completion and the deferred list to match the live wheel counts.
  await waitForFindResults(page);
}

// Run the broad search, then narrow the retained results (instantly, with no new search) to what the test inspects:
// the default gain floors are lifted so every evaluated trade can be seen, and the named players can be required.
async function broadSearch(
  page: Page,
  search: Locator,
  focus: { give?: string; get?: string; single?: boolean } = {},
) {
  const player = async (side: "I give" | "I get", name: string) => {
    await wheel(page).getByRole("menuitem", { name: side, exact: true }).click();
    await wheel(page).getByRole("searchbox", { name: "Search players" }).fill(name);
    await wheel(page)
      .getByRole("button", { name: new RegExp(name) })
      .first()
      .click();
  };
  if (focus.give || focus.get) {
    await wheel(page).getByRole("menuitem", { name: /^Players/ }).click();
    if (focus.give) await player("I give", focus.give);
    if (focus.get) await player("I get", focus.get);
  }
  await searchAll(page, search);
  // Lift the default floors: your gain down to the low end of its track, their gain down to -2.
  await wheel(page).getByRole("menuitem", { name: /^Gains/ }).click();
  await wheel(page).getByRole("menuitem", { name: "Your EPPG", exact: true }).click();
  await wheel(page).getByRole("slider", { name: "Your EPPG minimum" }).press("Home");
  await wheel(page).getByRole("menuitem", { name: "Their EPPG", exact: true }).click();
  await wheel(page).getByRole("slider", { name: "Their EPPG at least" }).press("Home");
  if (focus.single) {
    await wheel(page).getByRole("menuitem", { name: /^Size/ }).click();
    for (const side of ["Players I give", "Players I get"] as const) {
      await wheel(page).getByRole("menuitem", { name: side, exact: true }).click();
      await wheel(page)
        .getByRole("slider", { name: `${side} maximum` })
        .press("Home");
    }
  }
}
// The first listed trade among the top-level rows whose players include the named link.
const rowWith = (search: Locator, page: Page, name: string) =>
  search.locator(".gd-res > .gd-res-group > .gd-res-row").filter({ has: page.getByRole("link", { name, exact: true }) }).first();

// Wait on durable account state rather than using fixed sleeps before a reload or navigation.
async function stored(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("fantasy-football-lab", 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      return await new Promise<Workspace>((resolve, reject) => {
        const r = db.transaction("current").objectStore("current").get("local");
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    } finally {
      db.close();
    }
  });
}

test("cut clears a saved formation starter, lowers the total and undo restores his slot", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  const depth = page.getByRole("region", { name: "Depth chart", exact: true });
  const qb = depth.locator('.gd-fs[data-slot="QB"]');
  await qb.getByRole("button", { name: "Start Bench QB in this slot", exact: true }).click();
  await depth.getByRole("button", { name: "Save lineup", exact: true }).click();
  await expect(qb.locator(".gd-fc-nm")).toContainText("Bench");
  const total = depth.locator(".gd-fm-tot > b");
  const before = Number(await total.innerText());
  await qb.getByRole("button", { name: "Cut Bench QB from simulation", exact: true }).click();
  await expect(qb.getByRole("button", { name: "Cut Bench QB from simulation", exact: true })).toHaveCount(0);
  await expect(qb.locator(".gd-fc-nm")).not.toContainText("Bench");
  await expect.poll(async () => Number(await total.innerText())).toBeLessThan(before);
  const status = depth.locator(".gd-move-status");
  await expect(status).toHaveText("Cut Bench QB in simulation.×");
  await expect(status).toBeInViewport({ ratio: 1 });
  await openRosterTools(page);
  await page.getByRole("button", { name: "Undo move", exact: true }).click();
  await expect(qb.locator(".gd-fc-nm")).toContainText("Bench");
  await expect(total).toHaveText(before.toFixed(1));
});

test("undroppable formation cut shows its reason beside the depth chart", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  const depth = page.getByRole("region", { name: "Depth chart", exact: true });
  const qb = depth.locator('.gd-fs[data-slot="QB"]');
  const cut = qb.getByRole("button", { name: "Cut Main QB from simulation", exact: true });
  await cut.click();
  await expect(cut).toBeVisible();
  const status = depth.locator(".gd-move-status");
  await expect(status).toHaveText("Main QB is undroppable in ESPN, so he can't be cut.×");
  await expect(status).toBeInViewport({ ratio: 1 });
  expect(JSON.parse((await stored(page)).state.filters.rosterScenarios ?? '{"scenarios":[]}').scenarios.flatMap((s: { moves: unknown[] }) => s.moves)).toHaveLength(0);
});

test("bench-board cut saves immediately without a staged-save message", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  await openRosterTools(page);
  const after = page.getByRole("region", { name: "Hypothetical roster", exact: true });
  await after.getByRole("button", { name: "Bench Bench QB", exact: true }).click();
  await after.getByText(/^Bench & IR/).click();
  await after.getByRole("button", { name: "Cut Bench QB", exact: true }).click();
  await expect(after.getByRole("button", { name: "Cut Bench QB", exact: true })).toHaveCount(0);
  const slots = page.getByRole("region", { name: "Roster save slots", exact: true });
  await expect(slots.getByText("Current roster is saved.", { exact: true })).toBeVisible();
  await expect(page.getByText("Unsaved changes — click Save to slot")).toHaveCount(0);
  await expect.poll(async () => JSON.parse((await stored(page)).state.filters.rosterScenarios).scenarios[0].cursor).toBe(2);
});

// Visual slot assignment moves a league player into the simulation, retains displaced depth, and supports bench/cut/undo without touching live data.
test("before and after boards replace players, show changed roles and switch cleanly on mobile", async ({
  page,
}) => {
  const dataset = await seed(page);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  const before = page.getByRole("region", { name: "Live roster", exact: true });
  const after = page.getByRole("region", {
    name: "Hypothetical roster",
    exact: true,
  });
  await expect(
    before.getByRole("link", { name: "Bench QB", exact: true }),
  ).toBeVisible();
  await after
    .getByRole("button", { name: "Replace QB 1", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Choose QB starter",
    exact: true,
  });
  await picker
    .getByRole("searchbox", { name: "Search league players", exact: true })
    .fill("Incoming QB");
  await picker
    .getByRole("button", { name: "Choose Incoming QB", exact: true })
    .click();
  await expect(picker).not.toBeVisible();
  await expect(
    after.getByRole("link", { name: "Incoming QB", exact: true }),
  ).toBeVisible();
  await expect(
    after.getByText("Added to roster", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Lineup view", exact: true }),
  ).toHaveValue("marked");
  await after
    .getByRole("button", { name: "Bench Incoming QB", exact: true })
    .click();
  await after.getByText(/^Bench & IR/).click();
  await expect(
    after.getByRole("link", { name: "Bench QB", exact: true }),
  ).toBeVisible();
  await after
    .getByRole("button", { name: "Cut Incoming QB", exact: true })
    .click();
  await expect(
    after.getByRole("button", { name: "Cut Incoming QB", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Undo move", exact: true }).click();
  await expect(
    after.getByRole("button", { name: "Cut Incoming QB", exact: true }),
  ).toBeVisible();
  expect((await stored(page)).dataset).toEqual(dataset);
  await page
    .locator(".sim-lineup-comparison")
    .screenshot({ path: "test-results/scenario-boards-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(after).toBeVisible();
  await expect(before).not.toBeVisible();
  await page.getByRole("tab", { name: "Live roster", exact: true }).click();
  await expect(before).toBeVisible();
  await expect(after).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await before.screenshot({ path: "test-results/scenario-board-mobile.png" });
});

// Browsing an opponent must not reset My Team; scenario ownership changes survive reload while live ownership remains intact.
test("My team stays selected and hypothetical moves are independent, durable and undoable", async ({
  page,
}) => {
  const dataset = await seed(page);
  await page.goto("./#/league");
  await page.getByRole("button", { name: "Test B full roster" }).click();
  // The roster popover stays open across navigation, so close it before leaving.
  await page.keyboard.press("Escape");
  // The My team selector lives in Lab Settings.
  await page.goto("./#/lab");
  await expect(page.getByLabel("My team", { exact: true })).toHaveValue("1");
  await page.goto("./#/roster");
  await openRosterTools(page);
  const simulator = page.locator("section").filter({
    has: page.getByRole("heading", {
      name: "Hypothetical roster simulator",
      exact: true,
    }),
  });
  await simulator
    .getByRole("textbox", { name: "Simulation name", exact: true })
    .fill("Plan A");
  await simulator
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  await simulator.getByText("Advanced roster moves", { exact: true }).click();
  await simulator
    .getByRole("combobox", { name: "League player", exact: true })
    .selectOption("200");
  await simulator
    .getByRole("button", { name: "Move player to selected team", exact: true })
    .click();
  await expect(
    simulator.getByText("1 / 1 moves applied", { exact: true }),
  ).toBeVisible();
  await simulator
    .getByRole("button", { name: "Undo move", exact: true })
    .click();
  await expect(
    simulator.getByText("0 / 1 moves applied", { exact: true }),
  ).toBeVisible();
  await simulator
    .getByRole("button", { name: "Redo move", exact: true })
    .click();
  await simulator
    .getByRole("button", { name: "Save to slot 1", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(page)).state.filters.rosterScenarios)
          .scenarios[0].cursor,
    )
    .toBe(1);
  expect((await stored(page)).dataset).toEqual(dataset);
  await page.reload();
  await openRosterTools(page);
  await expect(
    page.getByText("Simulation: Plan A", { exact: true }).first(),
  ).toBeVisible();
  // A saved hypothetical remains active after reload without permanent routine warnings or a forced live-roster switch.
  await expect(
    page.getByText(/Player indices use the real snapshot/),
  ).toHaveCount(0);
  await expect(
    page.getByText(/Updated player data applied to saved moves/),
  ).toHaveCount(0);
  await expect(
    page.getByText(/This source snapshot is older than 24 hours/),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Return to live roster", exact: true }),
  ).toHaveCount(0);
  await page.goto("./#/lab");
  await expect(page.getByLabel("My team", { exact: true })).toHaveValue("1");
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await expect(sendable(page, "Incoming QB")).toHaveCount(1);
  // Switching back is an explicit My team selection, never a prompt on another screen.
  await expect(
    page.getByRole("button", { name: "Return to live roster", exact: true }),
  ).toHaveCount(0);
  await page.goto("./#/roster");
  await openRosterTools(page);
  await page.getByRole("group", { name: "Roster in use" }).getByRole("button", { name: "Live roster", exact: true }).click();
  await expect(
    page.getByText("Simulation: Plan A", { exact: true }),
  ).toHaveCount(0);
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await expect(sendable(page, "Incoming QB")).toHaveCount(0);
  // Explicit My team changes survive reload and keep the analyzer's outgoing team aligned.
  await page.goto("./#/lab");
  await page.getByLabel("My team", { exact: true }).selectOption("2");
  await expect
    .poll(async () => (await stored(page)).state.preferredTeam)
    .toBe("2");
  await page.reload();
  await openRosterTools(page);
  await expect(page.getByLabel("My team", { exact: true })).toHaveValue("2");
  expect((await stored(page)).state.draft.teamA).toBe("2");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

// Simulation starter edits and reset use the projected import while preserving the live starter setting.
test("simulation optimize and reset restore imported starters without modifying live plans", async ({
  page,
}) => {
  await seed(page);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  await page
    .getByRole("button", { name: "Optimize current lineup", exact: true })
    .click();
  await page.getByText("Detailed starter controls", { exact: true }).click();
  await expect(
    page.getByRole("combobox", {
      name: "Lineup status: Bench QB",
      exact: true,
    }),
  ).toHaveValue("Starter");
  await page
    .getByRole("button", { name: "Reset to imported lineup", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Lineup status: Main QB", exact: true }),
  ).toHaveValue("Starter");
  await expect(
    page.getByRole("combobox", {
      name: "Lineup status: Bench QB",
      exact: true,
    }),
  ).toHaveValue("Bench");
  await page
    .getByRole("button", { name: "Save to slot 1", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(page)).state.filters.rosterScenarios)
          .scenarios[0].cursor,
    )
    .toBe(2);
  expect((await stored(page)).state.filters.startingLineups).toBeUndefined();
  await page
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Hypothetical roster simulator",
        exact: true,
      }),
    })
    .screenshot({ path: "test-results/roster-simulator-desktop.png" });
});

// Saved trades retain a scenario snapshot after the named recipe is edited; debug export captures applied and current settings separately.
test("saved hypothetical trades restore their own recipe and debug exports contain analysis only", async ({
  page,
}) => {
  await seed(page);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  await page.getByText("Advanced roster moves", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "League player", exact: true })
    .selectOption("102");
  await page
    .getByRole("button", { name: "Move player to selected team", exact: true })
    .click();
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await page
    .getByRole("combobox", { name: "Trade partner" })
    .selectOption("2");
  await sendable(page, "Synthetic 102").click();
  await page
    .locator('.gd-picker[aria-label="Players you receive"]')
    .getByRole("button")
    .first()
    .click();
  const save = page.getByRole("button", {
    name: "Save current trade",
    exact: true,
  });
  await openTradeDetails(page);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText(/^Trade saved\./)).toBeVisible();
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(page)).state.filters.savedTrades).trades
          .length,
    )
    .toBe(1);
  await page.goto("./#/roster");
  await openRosterTools(page);
  await page.getByRole("button", { name: "Undo move", exact: true }).click();
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  const savedPanel = page.locator("details.trade-saved-drawer");
  await openSavedTrades(page);
  // Each saved trade is its own disclosure inside the drawer.
  await savedPanel.locator("details > summary").first().click();
  await savedPanel
    .getByRole("button", { name: "Load saved trade", exact: true })
    .click();
  await expect(sendable(page, "Synthetic 102")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("tab", { name: "Find trades", exact: true }).click();
  const search = page.locator(".gd-find");
  await searchAll(page, search);
  await expect(search.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  // The debug export lives in the Diagnostics disclosure, closed by default.
  await search.locator("details.gd-diag > summary").click();
  const downloading = page.waitForEvent("download");
  await search
    .getByRole("button", { name: "Download search debug", exact: true })
    .click();
  const download = await downloading;
  const stream = await download.createReadStream();
  let contents = "";
  for await (const chunk of stream!) contents += chunk.toString();
  const report = JSON.parse(contents);
  expect(report.simulation.moves).toHaveLength(1);
  expect(contents).not.toMatch(
    /access_token|refresh_token|ModelHistory|localStorage|workspace.owner/,
  );
  // The explanation of why a trade is missing is now Show hidden, which lists removed trades with their reasons.
});

// A bye changes scoring availability, not the user's saved starter/bench designation or another card edit.
test("manual FLEX placement overrides scoring order and survives bye, edits and reload", async ({
  page,
}) => {
  await seed(page, true);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  await page
    .getByRole("combobox", { name: "Board week", exact: true })
    .selectOption("8");
  const after = page.getByRole("region", {
    name: "Hypothetical roster",
    exact: true,
  });
  const flex = after
    .locator(".sim-slot")
    .filter({
      has: page.getByRole("button", { name: "Replace FLEX 1", exact: true }),
    });
  const rb = after
    .locator(".sim-slot")
    .filter({
      has: page.getByRole("button", { name: "Replace RB 1", exact: true }),
    });
  // Bye-free optimization starts the strongest RB; create a deliberately different manual plan before testing exact FLEX placement.
  await expect(
    rb.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await rb.getByRole("button", { name: "Replace RB 1", exact: true }).click();
  await page.getByRole("dialog").getByRole("searchbox").fill("Synthetic 1");
  await page
    .getByRole("button", { name: "Choose Synthetic 1", exact: true })
    .click();
  await flex
    .getByRole("button", { name: "Replace FLEX 1", exact: true })
    .click();
  await page.getByRole("dialog").getByRole("searchbox").fill("Reserve RB");
  await page
    .getByRole("button", { name: "Choose Reserve RB", exact: true })
    .click();
  await expect(
    rb.getByRole("link", { name: "Synthetic 1", exact: true }),
  ).toBeVisible();
  await expect(
    flex.getByRole("link", { name: "Reserve RB", exact: true }),
  ).toBeVisible();
  await flex
    .getByRole("button", { name: "Replace FLEX 1", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Choose FLEX starter",
    exact: true,
  });
  await picker
    .getByRole("searchbox", { name: "Search league players", exact: true })
    .fill("Bye RB");
  await picker
    .getByRole("button", { name: "Choose Bye RB", exact: true })
    .click();
  await expect(
    flex.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await expect(
    flex.getByText("Bye · Week 8 · ignored in simulation", { exact: true }),
  ).toBeVisible();
  await expect(
    rb.getByRole("link", { name: "Synthetic 1", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Board week", exact: true })
    .selectOption("9");
  await expect(
    flex.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await expect(
    rb.getByRole("link", { name: "Synthetic 1", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Board week", exact: true })
    .selectOption("8");
  await expect(
    after
      .locator(".sim-reserves")
      .getByRole("link", { name: "Bye RB", exact: true }),
  ).toHaveCount(0);
  // Editing an unrelated card must retain the selected bye player in FLEX.
  await after
    .getByRole("button", { name: "Replace QB 1", exact: true })
    .click();
  await page.getByRole("dialog").getByRole("searchbox").fill("Main QB");
  await page
    .getByRole("button", { name: "Choose Main QB", exact: true })
    .click();
  await expect(
    flex.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save to slot 1", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(page)).state.filters.rosterScenarios)
          .scenarios[0].cursor,
    )
    .toBe(4);
  await page.reload();
  await openRosterTools(page);
  await expect(
    page.getByRole("combobox", { name: "Lineup view", exact: true }),
  ).toHaveValue("marked");
  await page
    .getByRole("combobox", { name: "Board week", exact: true })
    .selectOption("8");
  await expect(
    flex.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  // Clearing RB leaves a deliberate vacancy; the saved FLEX cannot slide back into RB.
  await rb
    .getByRole("button", { name: "Bench Synthetic 1", exact: true })
    .click();
  await expect(
    rb.getByText("No available starter", { exact: true }),
  ).toBeVisible();
  await expect(
    flex.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo move", exact: true }).click();
  await expect(
    rb.getByRole("link", { name: "Synthetic 1", exact: true }),
  ).toBeVisible();
  await expect(
    flex.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Lineup view", exact: true })
    .selectOption("optimized");
  await expect(
    rb.getByRole("link", { name: "Bye RB", exact: true }),
  ).toBeVisible();
  await expect(
    flex.getByRole("link", { name: "Synthetic 1", exact: true }),
  ).toBeVisible();
});

// Exercise the actual trade-search worker: scenario scoring ignores the known bye, while switching back to live restores it.
test("hypothetical search ignores byes and returning to live restores scheduled gains", async ({
  page,
}) => {
  await seed(page, true);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  // Pick the outgoing player in the Manual analyzer; Find trades searches from that package.
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  // The seeded draft already sends Bench QB; swap it for the Bye RB.
  await sendable(page, "Bench QB").click();
  await sendable(page, "Bye RB").click();
  await openFind(page);
  const search = page
    .locator(".gd-find");
  // Trading the Bye RB loses about ten points a week, beyond the approved search floor (nobody loses more than 3 EPPG a week),
  // so those exact scores are no longer listed by the search. What remains observable is the lineup-source line, which states
  // that byes are ignored in a hypothetical roster and drops that statement when the live roster is restored.
  // The lineup source now sits in the details of a result row (trade-search fixes F0), so the first row's details are opened to read it.
  async function run() {
    await searchAll(page, search);
    await search.locator(".gd-res-row").first().getByRole("button", { name: "Trade details" }).click();
  }
  await run();
  await expect(search.getByText(/Hypothetical: byes ignored/)).toBeVisible();
  await page.goto("./#/roster");
  await openRosterTools(page);
  await page.getByRole("group", { name: "Roster in use" }).getByRole("button", { name: "Live roster", exact: true }).click();
  await openFind(page);
  await run();
  await expect(search.getByText(/Lineup source:/)).toBeVisible();
  await expect(search.getByText(/Hypothetical: byes ignored/)).toHaveCount(0);
});

// Force a deliberately unfavorable exchange without an acceptance gate, then search with both sides' new ownership through real workers.
test("forced trades update both simulated rosters and later searches and undo together", async ({
  page,
}) => {
  const dataset = await seed(page);
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  const apply = page.getByRole("button", {
    name: "Force this trade into a hypothetical roster",
    exact: true,
  });
  await expect(apply).toBeEnabled();
  await apply.click();
  // The header chip names the simulation the forced trade created.
  await expect(
    page.getByRole("button", { name: "Simulation: Forced trade scenario" }),
  ).toBeVisible();
  // Both simulated rosters now hold the swapped players.
  await expect(sendable(page, "Incoming QB")).toHaveCount(1);
  await expect(sendable(page, "Bench QB")).toHaveCount(0);
  await expect(receivable(page, "Bench QB")).toHaveCount(1);
  await page.goto("./#/roster");
  await openRosterTools(page);
  await page
    .getByRole("button", { name: "Save to slot 1", exact: true })
    .click();
  await expect
    .poll(async () => {
      const w = await stored(page);
      const collection = JSON.parse(w.state.filters.rosterScenarios);
      return collection.scenarios.find(
        (s: { id: string }) => s.id === collection.active,
      )?.moves[0]?.kind;
    })
    .toBe("trade");
  expect((await stored(page)).dataset).toEqual(dataset);
  await page.reload();
  await openRosterTools(page);
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await expect(sendable(page, "Incoming QB")).toHaveCount(1);
  if (
    (await sendable(page, "Incoming QB").getAttribute("aria-pressed")) !== "true"
  )
    await sendable(page, "Incoming QB").click();
  await page.getByRole("tab", { name: "Find trades", exact: true }).click();
  const search = page.locator(".gd-find");
  await broadSearch(page, search, { give: "Incoming QB" });
  // This unfavorable forced swap has no positive-gain follow-up in the tiny fixture. Inspect the completed search's model instead
  // of requiring a trade that the approved positive-gain rule correctly excludes.
  const results = search.getByRole("region", { name: "Trade search results" });
  await expect(results.getByText("No trade with any team raises your EPPG.", { exact: true })).toBeVisible();
  await expect(results.getByRole("link", { name: "Bench QB", exact: true })).toHaveCount(0);
  // Verify both new owners in the actual search snapshot, alongside a completed worker status and the applied outgoing filter.
  await search.locator("details.gd-diag > summary").click();
  const downloading = page.waitForEvent("download");
  await search.getByRole("button", { name: "Download search debug", exact: true }).click();
  const stream = await (await downloading).createReadStream();
  let contents = "";
  for await (const chunk of stream!) contents += chunk.toString();
  const report = JSON.parse(contents);
  expect(report.searchStatus.status).toBe("complete");
  expect(report.filters.mustGive).toContain("200");
  expect(report.players.find((p: { id: string }) => p.id === "200").owner).toBe("1");
  expect(report.players.find((p: { id: string }) => p.id === "101").owner).toBe("2");
  await page.goto("./#/roster");
  await openRosterTools(page);
  await expect(
    page.getByRole("group", { name: "Roster in use" }).getByRole("button", { name: "Live roster", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Undo move", exact: true }).click();
  await expect(
    page.getByText("0 / 1 moves applied", { exact: true }),
  ).toBeVisible();
  expect(
    JSON.parse((await stored(page)).state.filters.rosterScenarios).scenarios[0]
      .cursor,
  ).toBe(0);
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  // The room reopens on the tab used last, which was Find trades.
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await expect(sendable(page, "Bench QB")).toHaveCount(1);
  await expect(receivable(page, "Incoming QB")).toHaveCount(1);
  await page.goto("./#/roster");
  await openRosterTools(page);
  await page.getByRole("button", { name: "Redo move", exact: true }).click();
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(page)).state.filters.rosterScenarios)
          .scenarios[0].cursor,
    )
    .toBe(1);
  expect((await stored(page)).dataset).toEqual(dataset);
});

// Compare the actual built screens and worker under one potential-scoring policy; temporary injury labels remain factual.
test("hypothetical cards, overview, analyzer and search share temporary-injury totals and exclude actual IR", async ({
  page,
}) => {
  await seed(page, false, true);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  const after = page.getByRole("region", {
    name: "Hypothetical roster",
    exact: true,
  });
  const qb = after
    .locator(".sim-slot")
    .filter({ has: page.getByText("QB 1", { exact: true }) });
  await expect(
    qb.getByRole("link", { name: "Bench QB", exact: true }),
  ).toBeVisible();
  await expect(qb.getByText("OUT", { exact: true })).toBeVisible();
  await expect(
    after
      .locator(".sim-slot-grid")
      .getByRole("link", { name: "Actual IR QB", exact: true }),
  ).toHaveCount(0);
  const own = (await after.locator(".sim-score strong").innerText()).trim();
  expect(own).not.toBe("");
  await expect(
    page
      .locator(".metric")
      .filter({
        has: page.getByText("Simulated expected points / week", {
          exact: true,
        }),
      })
      .locator("strong"),
  ).toHaveText(own);
  await page
    .getByRole("combobox", { name: "Board week", exact: true })
    .selectOption("8");
  await expect(after.locator(".sim-score strong")).toHaveText(own);
  await page
    .getByRole("combobox", { name: "Simulated team to edit", exact: true })
    .selectOption("2");
  await expect(
    qb.getByRole("link", { name: "Incoming QB", exact: true }),
  ).toBeVisible();
  const other = (await after.locator(".sim-score strong").innerText()).trim();
  // The Manual analyzer's "before" averages are the simulated rosters' scores.
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await page
    .getByRole("tab", { name: "Manual analyzer", exact: true })
    .click();
  // The full scoring table is now an optional disclosure beneath the visual verdict.
  await openTradeDetails(page);
  const scoreboard = page.getByRole("region", {
    name: "Trade scoring summary",
  });
  const before = (who: string) =>
    scoreboard
      .locator(".trade-score-team")
      .filter({ hasText: `${who} average Expected PPG` })
      .locator(".trade-score-values span")
      .first();
  await expect(before("Your")).toHaveText(own);
  await expect(before("Their")).toHaveText(other);
  await page.getByRole("tab", { name: "Find trades", exact: true }).click();
  const search = page.locator(".gd-find");
  await broadSearch(page, search, { get: "Incoming QB" });
  const row = rowWith(search, page, "Incoming QB");
  await expect(row).toBeVisible();
  // The found trade opens in the Manual analyzer, whose "before" averages must equal the simulated rosters' scores.
  await row.getByRole("button", { name: "Analyze", exact: true }).click();
  await openTradeDetails(page);
  await expect(before("Your")).toHaveText(own);
  await expect(before("Their")).toHaveText(other);
});

// Roster moves save to the active slot immediately; switching and loading still restore each checkpoint.
test("roster save slots restore exact working points and save moves immediately", async ({
  page,
}) => {
  const dataset = await seed(page);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  const slots = page.getByRole("region", {
    name: "Roster save slots",
    exact: true,
  });
  // Segmented pill strip presents all 10 slots; verify each slot can be selected and starts disabled when empty
  await expect(slots.getByRole("tab", { name: /^Slot / })).toHaveCount(10);
  for (const slot of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    await slots.getByRole("tab", { name: new RegExp(`^Slot ${slot}\\b`) }).click();
    await expect(
      slots.getByRole("button", { name: `Load slot ${slot}`, exact: true }),
    ).toBeDisabled();
  }
  // Select slot 1 before performing initial save to slot 1
  await slots.getByRole("tab", { name: /^Slot 1\b/ }).click();
  expect((await stored(page)).state.filters.rosterScenarios).toBeUndefined();
  await slots
    .getByRole("button", { name: "Save to slot 1", exact: true })
    .click();
  await expect(
    slots.getByText("Current roster is saved.", { exact: true }),
  ).toBeVisible();
  await page.getByText("Advanced roster moves", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "League player", exact: true })
    .selectOption("200");
  await page
    .getByRole("button", { name: "Move player to selected team", exact: true })
    .click();
  await expect(slots.getByText("Current roster is saved.", { exact: true })).toBeVisible();
  expect(
    JSON.parse((await stored(page)).state.filters.rosterScenarios).scenarios[0]
      .cursor,
  ).toBe(1);
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await page
    .getByRole("tab", { name: "Manual analyzer", exact: true })
    .click();
  await expect(sendable(page, "Incoming QB")).toHaveCount(1);
  // An unrelated persisted setting keeps the already-saved roster move.
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect
    .poll(async () => (await stored(page)).state.filters.feelTheme)
    .toBe("dark");
  expect(
    JSON.parse((await stored(page)).state.filters.rosterScenarios).scenarios[0]
      .cursor,
  ).toBe(1);
  await page.goto("./#/roster");
  await openRosterTools(page);
  // Switch to slot 2 before saving checkpoint
  await slots.getByRole("tab", { name: /^Slot 2\b/ }).click();
  await slots
    .getByRole("button", { name: "Save to slot 2", exact: true })
    .click();
  // The disclosure remains open when the roster screen is revisited.
  if (await page.getByText("Advanced roster moves", { exact: true }).locator("..").getAttribute("open") === null)
    await page.getByText("Advanced roster moves", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "League player", exact: true })
    .selectOption("200");
  await page
    .getByRole("button", { name: "Cut player to available pool", exact: true })
    .click();
  // Switch to slot 3 before saving checkpoint
  await slots.getByRole("tab", { name: /^Slot 3\b/ }).click();
  await slots
    .getByRole("button", { name: "Save to slot 3", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(page)).state.filters.rosterScenarios)
          .scenarios[0].cursor,
    )
    .toBe(2);
  // Switch to slot 1 and restore its snapshot
  await slots.getByRole("tab", { name: /^Slot 1\b/ }).click();
  await slots.getByRole("button", { name: "Load slot 1", exact: true }).click();
  await expect(
    page.getByText("1 / 1 moves applied", { exact: true }),
  ).toBeVisible();
  expect(
    JSON.parse((await stored(page)).state.filters.rosterScenarios).scenarios[0]
      .cursor,
  ).toBe(2);
  // Switch to slot 2 and restore its snapshot
  await slots.getByRole("tab", { name: /^Slot 2\b/ }).click();
  await slots.getByRole("button", { name: "Load slot 2", exact: true }).click();
  await expect(
    page.getByText("2 / 2 moves applied", { exact: true }),
  ).toBeVisible();
  // Switch to slot 3 and overwrite snapshot
  await slots.getByRole("tab", { name: /^Slot 3\b/ }).click();
  await slots
    .getByRole("button", { name: "Save to slot 3", exact: true })
    .click();
  await expect(
    slots.getByText("Current roster is saved.", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      JSON.parse(
        (await stored(page)).state.filters.rosterScenarios,
      ).snapshots.map(
        (snapshot: { slot: number; scenario: { cursor: number } }) => [
          snapshot.slot,
          snapshot.scenario.cursor,
        ],
      ),
    )
    .toEqual([
      [1, 1],
      [2, 2],
      [3, 2],
    ]);
  // Capture visual verification screenshot of the compact desktop save slots interface
  await slots.screenshot({
    path: test.info().outputPath("compact-save-slots.png"),
  });
  await page.reload();
  await openRosterTools(page);
  await expect(
    page.getByText("2 / 2 moves applied", { exact: true }),
  ).toBeVisible();
  expect((await stored(page)).dataset).toEqual(dataset);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await slots.screenshot({ path: "test-results/roster-save-slots-mobile.png" });
});

// Roster moves are already saved when the page refreshes.
test("refresh preserves immediately saved roster moves and slots", async ({
  page,
}) => {
  await seed(page);
  await page
    .getByRole("button", { name: "New simulation", exact: true })
    .click();
  await openRosterTools(page);
  await page
    .getByRole("button", { name: "Save to slot 1", exact: true })
    .click();
  await page.getByText("Advanced roster moves", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "League player", exact: true })
    .selectOption("200");
  await page
    .getByRole("button", { name: "Move player to selected team", exact: true })
    .click();
  await expect(
    page.getByText("1 / 1 moves applied", { exact: true }),
  ).toBeVisible();
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => { dialogs.push(dialog.type()); await dialog.accept(); });
  await page.reload();
  expect(dialogs).toEqual([]);
  // Reopening a page restores the compact default, so inspect the advanced saved recipe explicitly.
  await openRosterTools(page);
  await expect(
    page.getByText("1 / 1 moves applied", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load slot 1", exact: true }),
  ).toBeEnabled();
  expect(
    JSON.parse((await stored(page)).state.filters.rosterScenarios).snapshots,
  ).toHaveLength(1);
});

// Active slot selection, immediate roster saving, surplus deal grade pill, positional grade changes, and clear slot.
test("active save slot auto-saves forced trades and moves, displays deal grade and position impact, and clears to live", async ({
  page,
}) => {
  await seed(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  await openRosterTools(page);
  const slots = page.getByRole("region", { name: "Roster save slots", exact: true });

  // Select Slot 4 as active
  await slots.getByRole("tab", { name: /^Slot 4\b/ }).click();
  await expect(slots.getByRole("button", { name: "Save to slot 4", exact: true })).toBeVisible();

  // Navigate to the Manual analyzer and set up a trade offer: Main QB for Incoming QB.
  await page.goto("./#/trade");
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await openManualPlayers(page);
  await page.getByRole("tab", { name: "Manual analyzer", exact: true }).click();
  await sendable(page, "Bench QB").click();
  await sendable(page, "Main QB").click();
  await expect(receivable(page, "Incoming QB")).toHaveAttribute("aria-pressed", "true");

  // The surplus verdict states the deal grade.
  const verdicts = page.getByRole("region", { name: "Verdicts" });
  // The desktop scoreboard keeps surplus exchange separate from lineup impact.
  await expect(verdicts.locator(".srow").first()).toContainText("Surplus exchange");

  // Grade-step chips appear under the side whose position grade moves.
  await expect(page.locator(".gsm").first()).toContainText(/→/);

  // Force the trade to hypothetical roster
  const applyButton = page.getByRole("button", { name: "Force this trade into a hypothetical roster", exact: true });
  await expect(applyButton).toBeEnabled();
  await applyButton.click();

  // The confirmation names Slot 4, the slot that received the trade.
  const tradeToast = page.locator(".trade-toast");
  await expect(tradeToast).toBeVisible();
  await expect(tradeToast).toContainText("Saved to Slot 4");

  // Return to My team overview
  await page.goto("./#/roster");
  await openRosterTools(page);
  await expect(slots.getByRole("tab", { name: /^Slot 4\b/ })).toHaveAttribute("aria-selected", "true");
  await expect(slots.getByRole("tab", { name: /^Slot 4\b/ })).toContainText("●");
  await expect(page.getByText("1 / 1 moves applied", { exact: true })).toBeVisible();

  // Save initial snapshot in Slot 1 so it has data
  await slots.getByRole("tab", { name: /^Slot 1\b/ }).click();
  await slots.getByRole("button", { name: "Save to slot 1", exact: true }).click();

  // Switch back to Slot 4 (auto-loads 1 move)
  await slots.getByRole("tab", { name: /^Slot 4\b/ }).click();
  await expect(page.getByText("1 / 1 moves applied", { exact: true })).toBeVisible();

  // Add an edit in Slot 4 (move player 100 back to team)
  await page.getByText("Advanced roster moves", { exact: true }).click();
  await page.getByRole("combobox", { name: "League player", exact: true }).selectOption("100");
  await page.getByRole("button", { name: "Move player to selected team", exact: true }).click();
  await expect(page.getByText("2 / 2 moves applied", { exact: true })).toBeVisible();

  // The roster move was saved at once, so switching to Slot 1 needs no dirty-switch prompt.
  await slots.getByRole("tab", { name: /^Slot 1\b/ }).click();
  const dialog = slots.locator(".roster-slot-switch-dialog");
  await expect(dialog).not.toBeVisible();
  await expect(slots.getByRole("tab", { name: /^Slot 1\b/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("1 / 1 moves applied", { exact: true })).toBeVisible();
  await slots.getByRole("tab", { name: /^Slot 4\b/ }).click();
  await expect(slots.getByRole("tab", { name: /^Slot 4\b/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("2 / 2 moves applied", { exact: true })).toBeVisible();

  // Click "Clear slot 4": resets moves to 0 and reverts back to live roster
  const clearButton = slots.getByRole("button", { name: "Clear slot 4", exact: true });
  await expect(clearButton).toBeEnabled();
  await clearButton.click();
  await expect(slots.locator(".slot-toast-notification")).toContainText("Slot 4 cleared to live roster.");
  await expect(page.getByText("0 / 0 moves applied", { exact: true })).toBeVisible();
  await expect(slots.getByRole("tab", { name: /^Slot 4\b/ })).toContainText("○");

  // Capture verification screenshots
  await page.goto("./#/roster");
  await openRosterTools(page);
  await slots.screenshot({
    path: test.info().outputPath("active-slot-selection.png"),
  });
});
