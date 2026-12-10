import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const entrySchema = z.object({
  status: z.enum(["fresh", "carried over", "missing"]),
  rows: z.number().int().nonnegative(),
  sourceUTC: timestamp.nullable(),
});
const manifestSchema = z.object({
  version: z.literal(1),
  season: z.number().int(),
  runUTC: timestamp,
  nflreadpy: z.literal("0.1.5"),
  files: z.strictObject({
    "players.json": entrySchema,
    "injuries.json": entrySchema,
    "rosters.json": entrySchema,
    "usage.json": entrySchema,
    "depth.json": entrySchema,
    "forecast.json": entrySchema.optional(),
  }),
});
const playersSchema = z.array(z.object({
  espn: z.string(), gsis: z.string(), pfr: z.string().nullable(),
  name: z.string(), pos: z.string(), team: z.string().nullable(),
}));
const injuriesSchema = z.array(z.object({
  gsis: z.string().nullable(), week: z.number().int(), team: z.string(),
  report: z.string().nullable(), practice: z.string().nullable(), injury: z.string().nullable(),
}));
const rostersSchema = z.array(z.object({
  gsis: z.string().nullable(), week: z.number().int(), team: z.string(), status: z.string(),
}));
const usageSchema = z.array(z.object({
  gsis: z.string().nullable(), week: z.number().int(), team: z.string(), opp: z.string(),
  targets: z.number().nullable(), carries: z.number().nullable(),
  receptions: z.number().nullable(), snapPct: z.number().nullable(),
}));
const depthSchema = z.object({
  asOf: timestamp,
  rows: z.array(z.object({
    team: z.string(), pos: z.string(), rank: z.number().int(),
    espn: z.string().nullable(), gsis: z.string().nullable(), name: z.string(),
  })),
});

const depthMove = z.enum(["promoted to starter", "demoted from starter", "moved down", "moved up", "off chart", "new on chart", "unchanged", "no depth data"]);
export const forecastSchema = z.object({
  version: z.literal(1), season: z.number().int(), week: z.number().int().nullable(), runUTC: timestamp,
  lightgbm: z.string(), trainingRows: z.number().int().nonnegative(),
  calibration: z.record(z.string(), z.array(z.number()).length(3)), depthMultipliers: z.record(z.string(), z.number()), credit: z.string(),
  teams: z.array(z.object({ team: z.string(), expectedQB: z.string().nullable(), previousQB: z.string().nullable(),
    qbStatus: z.enum(["expected", "unconfirmed", "previous starter", "none"]) })),
  rows: z.array(z.object({
    gsis: z.string(), espn: z.string().nullable(), name: z.string().nullable(), pos: z.enum(["QB", "RB", "WR", "TE"]),
    team: z.string(), opp: z.string(), report: z.string().nullable(), raw: z.number(), calibration: z.number(),
    depthMove, depthMultiplier: z.number(), model: z.number(),
    contrib: z.object({ base: z.number(), history: z.number(), usage: z.number(), lines: z.number(), qb: z.number(), other: z.number() }),
    qb: z.object({ expectedStarter: z.boolean(), start: z.number(), bench: z.number() }).optional(),
  })),
});

export interface NflverseData {
  manifest: z.infer<typeof manifestSchema>;
  players: z.infer<typeof playersSchema> | null;
  injuries: z.infer<typeof injuriesSchema> | null;
  rosters: z.infer<typeof rostersSchema> | null;
  usage: z.infer<typeof usageSchema> | null;
  depth: z.infer<typeof depthSchema> | null;
  forecast: z.infer<typeof forecastSchema> | null;
}

export async function loadNflverseData(): Promise<NflverseData | null> {
  const root = `${import.meta.env.BASE_URL}nflverse/`;
  async function read<T>(name: string, schema: z.ZodType<T>): Promise<T | null> {
    try {
      const response = await fetch(root + name);
      if (!response.ok) return null;
      const parsed = schema.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
  const manifest = await read("manifest.json", manifestSchema);
  if (!manifest) return null;
  const file = <T>(name: Exclude<keyof NflverseData["manifest"]["files"], "forecast.json">, schema: z.ZodType<T>) =>
    manifest.files[name].status === "missing" ? Promise.resolve(null) : read(name, schema);
  const [players, injuries, rosters, usage, depth, forecast] = await Promise.all([
    file("players.json", playersSchema), file("injuries.json", injuriesSchema),
    file("rosters.json", rostersSchema), file("usage.json", usageSchema), file("depth.json", depthSchema),
    manifest.files["forecast.json"] && manifest.files["forecast.json"].status !== "missing"
      ? read("forecast.json", forecastSchema) : Promise.resolve(null),
  ]);
  return { manifest, players, injuries, rosters, usage, depth, forecast };
}
