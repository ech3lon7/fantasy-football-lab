import { expect, test } from "@playwright/test";
import { seedLabelWhy } from "./label-why-seed";
import { openRosterTools } from "./roster-workspace-helpers";

test("screen leave retains the mounted data view without another render @speed", async ({ page }) => {
  await page.addInitScript(() => {
    type Fiber = { tag: number; flags: number; child: Fiber | null; sibling: Fiber | null; stateNode: unknown };
    const counts = { roster: 0 };
    Object.assign(window, {
      motionRenderCounts: counts,
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        inject: () => 1,
        checkDCE: () => {},
        onCommitFiberRoot: (_id: number, root: { current: Fiber }) => {
          const visit = (fiber: Fiber | null) => {
            if (!fiber) return;
            const element = fiber.child?.stateNode;
            if (fiber.tag === 0 && (fiber.flags & 1) && element instanceof HTMLElement && element.classList.contains("gd-roster")) counts.roster++;
            visit(fiber.child);
            visit(fiber.sibling);
          };
          visit(root.current);
        },
      },
    });
  });
  await seedLabelWhy(page, false, { feelAnimation: "off" });
  await page.getByRole("button", { name: "Feel", exact: true }).click();
  await page.getByRole("group", { name: "Animation", exact: true }).getByRole("button", { name: "Full", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.goto("./#/roster");
  await expect(page.locator(".gd-roster")).toBeVisible();
  const result = await page.evaluate(async () => {
    const counts = (window as unknown as { motionRenderCounts: { roster: number } }).motionRenderCounts;
    const before = counts.roster;
    const roster = document.querySelector<HTMLElement>(".gd-roster")!;
    const leaving = new Promise<{ inert: boolean; hidden: string | null; direction: string | undefined }>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!roster.classList.contains("m-leaving")) return;
        observer.disconnect();
        resolve({ inert: roster.inert, hidden: roster.getAttribute("aria-hidden"), direction: roster.dataset.swipe });
      });
      observer.observe(roster, { attributes: true });
    });
    location.hash = "#/overview";
    const state = await leaving;
    await new Promise((resolve) => setTimeout(resolve, 1080));
    return { before, after: counts.roster, state, display: getComputedStyle(roster).display, connected: roster.isConnected };
  });
  expect(result.before).toBeGreaterThan(0);
  expect(result.after).toBe(result.before);
  expect(result.state).toEqual({ inert: true, hidden: "true", direction: "l" });
  expect(result.display).toBe("none");
  expect(result.connected).toBe(true);
});

test("screen swipes follow section order @speed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "full" });
  await page.evaluate(() => {
    location.hash = "#/overview";
  });
  await expect(page.locator(".gd-week")).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#/roster";
  });
  await expect(page.locator(".gd-roster")).toHaveAttribute("data-swipe", "r");
  await page.evaluate(() => {
    location.hash = "#/overview";
  });
  await expect(page.locator(".gd-week")).toHaveAttribute("data-swipe", "l");
});

test("a screen is only marked first-open once @speed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "full" });
  await page.evaluate(() => {
    location.hash = "#/roster";
  });
  await expect(page.locator(".gd-roster")).toHaveAttribute("data-first", "1");
  await page.waitForTimeout(900);
  await expect(page.locator(".gd-roster")).not.toHaveAttribute(
    "data-first",
    "1",
  );
  await page.evaluate(() => {
    location.hash = "#/overview";
  });
  await expect(page.locator(".gd-week")).toBeVisible();
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    location.hash = "#/roster";
  });
  await expect(page.locator(".gd-roster")).toBeVisible();
  await expect(page.locator(".gd-roster")).not.toHaveAttribute(
    "data-first",
    "1",
  );
});

test("Off leaves no animation running 50 ms after a screen change @speed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "off" });
  await page.evaluate(() => {
    location.hash = "#/roster";
  });
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("Reduced runs no animation whose keyframes transform anything @speed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "reduced" });
  const transforms = await page.evaluate(async () => {
    location.hash = "#/roster";
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return document
      .getAnimations()
      .filter((animation) => animation.playState === "running")
      .flatMap((animation) => {
        const effect = animation.effect as KeyframeEffect | null;
        return effect
          ? effect
              .getKeyframes()
              .map((keyframe) => keyframe.transform)
              .filter((value): value is string => typeof value === "string")
          : [];
      });
  });
  expect(transforms).toEqual([]);
});

test("an animating list stays clickable immediately @speed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "full" });
  const hit = await page.evaluate(async () => {
    location.hash = "#/teams";
    return new Promise<{ x: number; y: number; inside: boolean }>((resolve) => {
      const tick = () => {
        const button =
          document.querySelector<HTMLElement>(".gd-league .gd-grade-btn");
        if (!button) {
          requestAnimationFrame(tick);
          return;
        }
        button.scrollIntoView({ block: "center" });
        const rect = button.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const target = document.elementFromPoint(x, y);
        resolve({ x, y, inside: !!target && button.contains(target) });
      };
      tick();
    });
  });
  expect(hit.inside).toBe(true);
  await page.mouse.click(hit.x, hit.y);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a Lab tab leaves no swipe copy behind after 300 ms @speed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "full" });
  await page.goto("./#/lab/settings");
  await expect(page.locator(".gd-lab-page")).toBeVisible();
  await page.getByRole("tab", { name: "Feel", exact: true }).click();
  await page.waitForTimeout(350);
  await expect(page.locator(".m-leaving")).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Feel", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});


test("the Swap finder drops its slow first build and does not repeat it @speed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedLabelWhy(page, false, { feelAnimation: "full" });
  await page.goto("./#/roster");
  await openRosterTools(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  const finder = page.locator("section.gd-sf");
  await expect(finder).toHaveAttribute("data-first", "1");
  await expect(finder).not.toHaveAttribute("data-first", "1", { timeout: 5000 });

  // Record any first-open mark from the very first frame of the reloaded page.
  await page.addInitScript(() => {
    const seen = window as unknown as { sfFirstSeen: boolean };
    seen.sfFirstSeen = false;
    new MutationObserver(() => {
      if (document.querySelector("section.gd-sf[data-first]")) seen.sfFirstSeen = true;
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.reload();
  // An unsaved simulation does not survive a reload, so open a new one in the same session.
  await openRosterTools(page);
  await page.getByRole("button", { name: "New simulation", exact: true }).click();
  await expect(finder).toBeVisible();
  await expect(finder).not.toHaveAttribute("data-first", "1");
  expect(await page.evaluate(() => (window as unknown as { sfFirstSeen: boolean }).sfFirstSeen)).toBe(false);
});
