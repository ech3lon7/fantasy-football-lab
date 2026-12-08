import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINES_URL, type LinesSnapshot } from "../src/domain/betting-lines";
import {
  lastLinesError,
  readLines,
  refreshLines,
} from "../src/storage/betting-lines";

const memory = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb", () => ({
  openDB: async () => ({
    get: async (store: string, key: string) => memory.get(`${store}/${key}`),
    put: async (store: string, value: unknown, key: string) => {
      memory.set(`${store}/${key}`, value);
    },
  }),
}));
const now = "2026-12-08T20:05:00.000Z";
const cached = (season = 2026, fetchedUTC = now): LinesSnapshot => ({
  version: 1,
  season,
  fetchedUTC,
  games: [],
});
const seed = (value: unknown) => memory.set("current/nflverse-lines", value);
const csv =
  "season,game_type,week,gameday,gametime,away_team,home_team,spread_line,total_line\n2026,REG,11,2026-11-22,13:00,CLE,CIN,7,48";

describe("device betting lines", () => {
  beforeEach(() => {
    memory.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    vi.stubGlobal("navigator", { webdriver: false });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, text: async () => csv }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("reads only valid snapshots from the device key", async () => {
    expect(await readLines()).toBeNull();
    seed({ version: 2 });
    expect(await readLines()).toBeNull();
    seed(cached());
    expect(await readLines()).toEqual(cached());
  });
  it("never fetches under webdriver, even for an old season", async () => {
    vi.stubGlobal("navigator", { webdriver: true });
    seed(cached(2025));
    expect(await refreshLines(2026)).toEqual(cached(2025));
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps fresh cached lines without fetching", async () => {
    seed(cached());
    expect(await refreshLines(2026)).toEqual(cached());
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([null, cached(2025), cached(2026, "2026-12-08T19:04:00.000Z")])(
    "fetches and saves absent, other-season or stale lines",
    async (old) => {
      seed(old);
      const result = await refreshLines(2026);
      expect(fetch).toHaveBeenCalledWith(LINES_URL);
      expect(result).toMatchObject({
        version: 1,
        season: 2026,
        fetchedUTC: now,
        games: [{ home: "CIN", spread: 7 }],
      });
      expect(await readLines()).toEqual(result);
    },
  );
  it.each(["network", "http", "parse"])(
    "keeps this season's stale cache on %s failure and records the attempt time",
    async (failure) => {
      const old = cached(2026, "2026-12-08T19:04:00.000Z");
      seed(old);
      if (failure === "network")
        vi.mocked(fetch).mockRejectedValue(Error("offline"));
      else
        vi.mocked(fetch).mockResolvedValue({
          ok: failure !== "http",
          text: async () => "bad header",
        } as Response);
      expect(await refreshLines(2026)).toEqual(old);
      expect(await readLines()).toEqual(old);
      expect(lastLinesError).toBe(now);
    },
  );
  it("returns null after failure with no same-season cache", async () => {
    vi.mocked(fetch).mockRejectedValue(Error("offline"));
    expect(await refreshLines(2026)).toBeNull();
    seed(cached(2025));
    expect(await refreshLines(2026)).toBeNull();
    expect(await readLines()).toEqual(cached(2025));
  });
});
