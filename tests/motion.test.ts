import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ ref: { current: "first" }, state: false, effect: undefined as undefined | (() => void | (() => void)), set: vi.fn() }));
vi.mock("react", () => ({
  useRef: () => hooks.ref,
  useState: () => [hooks.state, hooks.set],
  useEffect: (effect: () => void | (() => void)) => { hooks.effect = effect; },
}));
import { firstOpen, staggerIndex, swipeDirection, useValueFlash, swipeOutClone, flipSiblings, replay, MOTION_SLOW } from "../src/ui/motion";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("remembers first opens per screen without resetting another screen", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) });
  expect(firstOpen("week")).toBe(true);
  expect(storage.get("ffl-motion-opened:week")).toBe("1");
  expect(firstOpen("week")).toBe(false);
  expect(firstOpen("roster")).toBe(true);
  expect(firstOpen("week")).toBe(false);
});

it("returns false on storage read or write errors", () => {
  vi.stubGlobal("sessionStorage", { getItem: () => { throw Error("blocked"); } });
  expect(firstOpen("week")).toBe(false);
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => { throw Error("full"); } });
  expect(firstOpen("week")).toBe(false);
});

it("caps the stagger at twelve", () => {
  expect([0, 1, 12, 13, 100].map(staggerIndex)).toEqual([0, 1, 12, 12, 12]);
});

it("follows navigation order in both directions", () => {
  const order = ["week", "roster", "scouting", "league", "trade", "lab"];
  expect(swipeDirection("week", "roster", order)).toBe("r");
  expect(swipeDirection("roster", "week", order)).toBe("l");
  expect(swipeDirection("lab", "lab", order)).toBe("l");
});

it("flashes for 200 ms × MOTION_SLOW after a change, never on first render, and cleans up", () => {
  hooks.ref.current = "first";
  hooks.state = false;
  expect(useValueFlash("first")).toBe("");
  hooks.effect!();
  expect(hooks.set).not.toHaveBeenCalled();
  useValueFlash("second");
  const cleanup = hooks.effect!();
  expect(hooks.set).toHaveBeenLastCalledWith(true);
  hooks.state = true;
  expect(useValueFlash("second")).toBe("m-flash-on");
  vi.advanceTimersByTime(200 * MOTION_SLOW - 1);
  expect(hooks.set).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(hooks.set).toHaveBeenLastCalledWith(false);
  if (cleanup) cleanup();
  useValueFlash("third");
  const cancel = hooks.effect!();
  if (cancel) cancel();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["off", "reduced"])("clone and sibling helpers do nothing when animation is %s", (animation) => {
  vi.stubGlobal("document", { documentElement: { dataset: { animation } } });
  const el = { cloneNode: vi.fn(), children: undefined } as unknown as HTMLElement;
  swipeOutClone(el, "r", 210, false);
  flipSiblings(el, new Map());
  expect(el.cloneNode).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("replays a class around a layout read on the same element", () => {
  const order: string[] = [];
  const el = { classList: { remove: (name: string) => order.push("remove " + name), add: (name: string) => order.push("add " + name) }, getBoundingClientRect() { order.push("layout"); return {}; } } as unknown as HTMLElement;
  replay(el, "m-tab");
  expect(order).toEqual(["remove m-tab", "layout", "add m-tab"]);
});

it("MOTION_SLOW equals the --m-slow token in motion.css", () => {
  const css = readFileSync(join(process.cwd(), "src/ui/motion.css"), "utf8");
  const token = /--m-slow:\s*([0-9.]+);/.exec(css);
  expect(token?.[1]).toBe("1");
  expect(Number(token?.[1])).toBe(MOTION_SLOW);
});

it("no screen plays slower the first time it opens", () => {
  const css = readFileSync(join(process.cwd(), "src/ui/motion.css"), "utf8");
  expect(css).not.toContain("data-first");
  expect(css.match(/--m-speed:\s*[^;]+;/g)).toEqual(["--m-speed: 1;"]);
});
