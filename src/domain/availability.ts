import { z } from "zod";
import { formatLinesTime } from "./betting-lines";
import type { Model, Player } from "./valuation";
import type { NflverseData } from "../storage/nflverse-data";
import { forecastSnapshotSchema } from "./weekly-forecast";

export const AVAILABILITY_QUESTIONABLE_DNP = 0.25;
export const AVAILABILITY_CREDIT = "Injury reports and rosters: nflverse (CC-BY 4.0)";

const reportSchema = z.enum(["Out", "Doubtful", "Questionable"]);
const entrySchema = z.object({
  report: reportSchema.nullable(), dnp: z.boolean(), reserve: z.boolean(), team: z.string().nullable(),
});
export const availabilitySnapshotSchema = z.object({
  version: z.literal(1), season: z.number(), week: z.number(),
  injuriesUTC: z.iso.datetime({ offset: true }).nullable(),
  rostersUTC: z.iso.datetime({ offset: true }).nullable(),
  entries: z.record(z.string(), entrySchema),
  // This week's forecast, present only while the new weekly number is in use.
  forecast: forecastSnapshotSchema.optional(),
});
export type AvailabilityEntry = z.infer<typeof entrySchema>;
export type AvailabilitySnapshot = z.infer<typeof availabilitySnapshotSchema>;
export interface PlayerAvailability {
  status: "Out" | "Doubtful" | "Questionable" | "IR" | null;
  dnp: boolean;
  teamNow: string | null;
  sourceUTC: string | null;
}

export function buildAvailability(data: NflverseData | null, season: number, week: number): string {
  if (!data || data.manifest.season !== season || !data.players || (!data.injuries && !data.rosters)) return "";
  const espnOf = new Map(data.players.filter((p) => p.gsis && p.espn).map((p) => [p.gsis, p.espn]));
  const entries: Record<string, AvailabilityEntry> = {};
  const entry = (id: string) => entries[id] ??= { report: null, dnp: false, reserve: false, team: null };
  for (const row of data.injuries ?? []) {
    const id = row.gsis ? espnOf.get(row.gsis) : undefined;
    if (row.week !== week || !id) continue;
    const report = reportSchema.safeParse(row.report);
    Object.assign(entry(id), { report: report.success ? report.data : null, dnp: row.practice?.startsWith("Did Not Participate") === true });
  }
  for (const row of data.rosters ?? []) {
    const id = row.gsis ? espnOf.get(row.gsis) : undefined;
    if (row.week !== week || !id) continue;
    Object.assign(entry(id), { reserve: row.status === "RES", team: row.team });
  }
  const snapshot: AvailabilitySnapshot = {
    version: 1, season, week, entries,
    injuriesUTC: data.manifest.files["injuries.json"].sourceUTC,
    rostersUTC: data.manifest.files["rosters.json"].sourceUTC,
  };
  return JSON.stringify(snapshot);
}

export const teamCode = (team: string) => ({ LAR: "LA", WSH: "WAS" })[team] ?? team;
export function playerAvailability(m: Model, p: Player): PlayerAvailability | null {
  const snapshot = m.availability;
  if (!snapshot || snapshot.week !== m.current || p.pos === "D/ST") return null;
  const entry = snapshot.entries[p.id];
  if (!entry) return null;
  const status = entry.reserve ? "IR" : entry.report;
  return {
    status, dnp: entry.dnp,
    teamNow: entry.team && teamCode(entry.team) !== teamCode(p.nfl) ? entry.team : null,
    sourceUTC: status === "IR" ? snapshot.rostersUTC : status ? snapshot.injuriesUTC : null,
  };
}

export function availabilityExplanation(availability: PlayerAvailability): string {
  const { status, dnp, sourceUTC } = availability;
  const updated = sourceUTC ? `, updated ${formatLinesTime(sourceUTC)}` : "";
  if (status === "IR") return `On a reserve list (nflverse roster${updated})`;
  if (status === "Out" || status === "Doubtful") return `${status} on the NFL injury report (nflverse${updated})`;
  if (status === "Questionable" && dnp) return `× 0.25: Questionable, did not practise (NFL injury report${updated})`;
  if (status === "Questionable") return `Questionable on the NFL injury report${sourceUTC ? ` (updated ${formatLinesTime(sourceUTC)})` : ""}`;
  return "";
}

export function availabilityTag(m: Model, p: Player): { text: "Out" | "Doubt" | "Q" | "IR"; title: string } | null {
  const availability = playerAvailability(m, p);
  if (!availability?.status) return null;
  const text = { Out: "Out", Doubtful: "Doubt", Questionable: "Q", IR: "IR" } as const;
  return { text: text[availability.status], title: availabilityExplanation(availability) };
}
