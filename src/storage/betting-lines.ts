import { openDB } from "idb";
import {
  LINES_URL,
  linesSnapshotSchema,
  parseLinesCsv,
  shouldRefreshLines,
  type LinesSnapshot,
} from "../domain/betting-lines";

const db = () =>
  openDB("fantasy-football-lab", 1, {
    upgrade(d) {
      d.createObjectStore("current");
    },
  });
export let lastLinesError: string | null = null;

export async function readLines(): Promise<LinesSnapshot | null> {
  const d = await db();
  const parsed = linesSnapshotSchema.safeParse(
    await d.get("current", "nflverse-lines"),
  );
  return parsed.success ? parsed.data : null;
}

export async function refreshLines(
  season: number,
): Promise<LinesSnapshot | null> {
  if (navigator.webdriver === true) return readLines();
  const cached = await readLines();
  if (!shouldRefreshLines(cached, season, Date.now())) return cached;
  try {
    const response = await fetch(LINES_URL);
    if (!response.ok) throw Error("Betting lines fetch failed.");
    const snapshot = parseLinesCsv(
      await response.text(),
      season,
      new Date().toISOString(),
    );
    const d = await db();
    await d.put("current", snapshot, "nflverse-lines");
    return snapshot;
  } catch {
    lastLinesError = new Date().toISOString();
    return cached?.season === season ? cached : null;
  }
}
