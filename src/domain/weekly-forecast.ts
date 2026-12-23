import { z } from "zod";
import type { NflverseData } from "../storage/nflverse-data";
import { formatLinesTime } from "./betting-lines";

// The saved choice: "old" keeps the previous MPPG formula; anything else uses the nightly forecast.
export const weeklyNumberKey = "weeklyNumber";
export type WeeklyNumber = "new" | "old";
export const readWeeklyNumber = (raw?: string): WeeklyNumber => (raw === "old" ? "old" : "new");

// The nightly forecast's share of MPPG by position; ESPN's weekly projection is the rest. Tested on 2019-2026.
export const FORECAST_SHARE: Record<string, number> = { QB: 0.5, RB: 0.3, WR: 0.3, TE: 0.3 };
export const FORECAST_STALE_MS = 36 * 3_600_000;
export const FORECAST_POSITIONS = ["QB", "RB", "WR", "TE"];

const entrySchema = z.object({
  model: z.number(),
  contrib: z.object({ history: z.number(), usage: z.number(), lines: z.number(), qb: z.number(), other: z.number() }),
  depthMove: z.string(),
  depthMultiplier: z.number(),
  qbUnconfirmed: z.boolean(),
});
export const forecastSnapshotSchema = z.object({
  week: z.number(),
  runUTC: z.iso.datetime({ offset: true }),
  entries: z.record(z.string(), entrySchema),
});
export type ForecastEntry = z.infer<typeof entrySchema>;

const usable = (data: NflverseData | null, season: number, week: number) =>
  data?.forecast && data.forecast.season === season && data.forecast.week === week && data.forecast.rows.length ? data.forecast : null;

// Add this week's forecast to the availability snapshot, which already reaches every worker and cache key.
// Without a matching forecast, or with the old formula chosen, the snapshot is returned unchanged.
export function addForecast(
  availabilityRaw: string, data: NflverseData | null, season: number, week: number, choice: WeeklyNumber,
): string {
  const forecast = usable(data, season, week);
  if (choice === "old" || !forecast) return availabilityRaw;
  const unconfirmed = new Set(forecast.teams.filter((t) => t.qbStatus === "unconfirmed").map((t) => t.team));
  const entries: Record<string, ForecastEntry> = {};
  for (const row of forecast.rows) {
    if (!row.espn) continue;
    const { history, usage, lines, qb, other } = row.contrib;
    entries[row.espn] = {
      model: row.model, contrib: { history, usage, lines, qb, other }, depthMove: row.depthMove,
      depthMultiplier: row.depthMultiplier, qbUnconfirmed: row.pos === "QB" && unconfirmed.has(row.team),
    };
  }
  const snapshot = availabilityRaw
    ? JSON.parse(availabilityRaw)
    : { version: 1, season, week, entries: {}, injuriesUTC: null, rostersUTC: null };
  return JSON.stringify({ ...snapshot, forecast: { week, runUTC: forecast.runUTC, entries } });
}

export const when = (utc: string) =>
  `${new Date(utc).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${formatLinesTime(utc)}`;

// Which formula MPPG uses and why: one sentence for Audits, and a notice for This week only when something needs attention.
export function forecastUse(
  data: NflverseData | null, season: number, week: number, choice: WeeklyNumber, now = Date.now(),
): { text: string; notice: string | null } {
  if (choice === "old")
    return { text: "MPPG uses the old formula: Weekly number is set to Old in Settings.", notice: null };
  const forecast = usable(data, season, week);
  if (!forecast) {
    const other = data?.forecast?.week;
    return {
      text: other ? `MPPG uses the old formula: the forecast is for Week ${other} and the workbook is Week ${week}.`
        : "MPPG uses the old formula: no forecast is available.",
      notice: `No forecast for Week ${week}, so MPPG uses the old formula.`,
    };
  }
  const stale = now - Date.parse(forecast.runUTC) > FORECAST_STALE_MS;
  return {
    text: `MPPG uses this forecast for Week ${week}.`,
    notice: stale ? `The MPPG forecast is from ${when(forecast.runUTC)}, more than 36 hours ago.` : null,
  };
}

const groups: [keyof ForecastEntry["contrib"], string][] = [
  ["history", "Scoring history"], ["usage", "Usage"], ["lines", "Betting lines"], ["qb", "QB situation"], ["other", "Other"],
];
const signed = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(1)}`;

// Up to three groups that moved the forecast at least half a point, largest first, then any role change.
export function forecastReasons(entry: ForecastEntry): string[] {
  const reasons = groups
    .map(([key, label]) => ({ label, value: entry.contrib[key] }))
    .filter((x) => Math.abs(x.value) >= 0.5)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .slice(0, 3)
    .map((x) => `${x.label} ${signed(x.value)}`);
  if (entry.depthMultiplier !== 1)
    reasons.push(`${entry.depthMove[0].toUpperCase()}${entry.depthMove.slice(1)}: ×${entry.depthMultiplier.toFixed(2)}`);
  return reasons;
}
