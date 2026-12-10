import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  lastOpened: { current: null as string | null },
  openPlayer: vi.fn(),
}));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useRef: () => hooks.lastOpened,
  useEffect: (effect: () => void) => effect(),
  useContext: () => ({ openPlayer: hooks.openPlayer }),
}));
import { PlayerRouteOpener } from "../src/features/next/PlayerCard";

describe("PlayerRouteOpener", () => {
  beforeEach(() => {
    hooks.lastOpened.current = null;
    hooks.openPlayer.mockClear();
  });
  it("opens the same address once across false/true/false/true readiness", () => {
    for (const ready of [false, true, false, true]) PlayerRouteOpener({ route: "player/101", ready });
    expect(hooks.openPlayer.mock.calls).toEqual([["101"]]);
  });
  it("opens a new player address again", () => {
    PlayerRouteOpener({ route: "player/101", ready: true });
    PlayerRouteOpener({ route: "player/102", ready: true });
    expect(hooks.openPlayer.mock.calls).toEqual([["101"], ["102"]]);
  });
  it("opens the same player again after leaving its address", () => {
    PlayerRouteOpener({ route: "player/101", ready: true });
    PlayerRouteOpener({ route: "trade", ready: false });
    PlayerRouteOpener({ route: "player/101", ready: true });
    expect(hooks.openPlayer.mock.calls).toEqual([["101"], ["101"]]);
  });
});
