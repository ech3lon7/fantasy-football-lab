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
    "fundamentals.json": entrySchema.optional(),
    "weather.json": entrySchema.optional(),
    "nextgen.json": entrySchema.optional(),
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
  // Missing from files published before v2.18.1.
  attempts: z.number().nullable().optional(),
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

export const FUNDAMENTAL_GROUPS = ["Role", "Scoring chances", "Efficiency", "Matchup", "Game", "Depends on"] as const;
const fundamentalGroup = z.enum(FUNDAMENTAL_GROUPS);
export const fundamentalsSchema = z.object({
  version: z.literal(1), season: z.number().int(), week: z.number().int().nullable(), runUTC: timestamp, credit: z.string(),
  trainingRows: z.number().int().nonnegative(), base: z.record(z.string(), z.number()),
  stats: z.record(z.string(), z.array(z.object({
    key: z.string(), group: fundamentalGroup, label: z.string(),
    format: z.enum(["pct", "spct", "num0", "num1", "num2", "snum1", "snum2", "flag"]), ranked: z.boolean(),
    // Whether a higher value raises the score.
    helps: z.boolean().optional(),
  }))),
  playRates: z.record(z.string(), z.number()),
  rows: z.array(z.object({
    gsis: z.string(), espn: z.string().nullable(), name: z.string().nullable(), pos: z.enum(["QB", "RB", "WR", "TE"]),
    team: z.string(), opp: z.string(), total: z.number().nullable(),
    groups: z.object(Object.fromEntries(FUNDAMENTAL_GROUPS.map((g) => [g, z.number()])) as Record<(typeof FUNDAMENTAL_GROUPS)[number], z.ZodNumber>),
    // Each stat in the order of stats[pos]: value (null when unknown), rank at the position this week (null when not ranked), points.
    stats: z.array(z.tuple([z.number().nullable(), z.number().int().nullable(), z.number()])),
    plays: z.object({ text: z.string(), rate: z.number().nullable() }),
    situations: z.array(z.object({
      key: z.enum(["qb_out", "qb_back", "tgt_out", "tgt_back", "car_out", "car_back", "ol_out"]), label: z.string(),
      effect: z.number().int().nullable(), who: z.array(z.string()), chip: z.boolean(),
    })),
    since: z.object({ week: z.number().int(), change: z.number(), text: z.string() }).nullable(),
    // Start-check signs (strong, light or good) and the tested breakout sign. Files from before v2.2.0 have neither.
    signs: z.array(z.object({
      key: z.string(), level: z.enum(["strong", "light", "good"]), title: z.string(), detail: z.string(),
      stat: z.string().optional(), points: z.number().optional(),
    })).optional(),
    // Recent form (information only) and the passes, carries or targets to expect. Files from before v2.3.0 have neither.
    form: z.array(z.object({ key: z.string(), tone: z.enum(["good", "bad"]), title: z.string(), detail: z.string() })).optional(),
    volume: z.object({ passes: z.number().int().optional(), carries: z.number().int().optional(), targets: z.number().int().optional() }).nullable().optional(),
    stash: z.string().nullable().optional(),
    // What the Breakout games chart needs, for him and for his teammates. Files from before v2.6.0 don't have it.
    breakout: z.object({
      games: z.number().int(), share: z.number().nullable(), lastWeek: z.number().int().nullable(), snaps: z.number().nullable(), seasonSnaps: z.number().nullable(),
      targets: z.number().nullable(), targetShare: z.number().nullable(),
    }).optional(),
  })),
});

export const weatherSchema = z.object({
  version: z.literal(1), season: z.number().int(), week: z.number().int().nullable(), runUTC: timestamp, credit: z.string(),
  games: z.array(z.object({
    home: z.string(), away: z.string(), kickoffUTC: timestamp.nullable(), roof: z.enum(["outdoors", "retractable", "indoors"]),
    temp: z.number().nullable(), wind: z.number().nullable(), gust: z.number().nullable(), snow: z.number().nullable(), rain: z.number().nullable(),
  })),
});

// Each tracked game from Next Gen Stats, for the reasons on the player card. No forecast reads them.
export const nextGenSchema = z.object({
  version: z.literal(2), season: z.number().int(), week: z.number().int().nullable(), runUTC: timestamp, credit: z.string(),
  receiving: z.array(z.object({ gsis: z.string(), week: z.number().int(), targets: z.number().nullable(), catches: z.number().nullable(), depth: z.number().nullable(), sep: z.number().nullable(), yacx: z.number().nullable() })),
  rushing: z.array(z.object({ gsis: z.string(), week: z.number().int(), att: z.number().nullable(), ryoe: z.number().nullable(), exp: z.number().nullable() })),
  passing: z.array(z.object({ gsis: z.string(), week: z.number().int(), att: z.number().nullable(), cpoe: z.number().nullable(), comp: z.number().nullable(), air: z.number().nullable() })),
});

export interface NflverseData {
  manifest: z.infer<typeof manifestSchema>;
  players: z.infer<typeof playersSchema> | null;
  injuries: z.infer<typeof injuriesSchema> | null;
  rosters: z.infer<typeof rostersSchema> | null;
  usage: z.infer<typeof usageSchema> | null;
  depth: z.infer<typeof depthSchema> | null;
  forecast: z.infer<typeof forecastSchema> | null;
  // Undefined when the manifest does not list the file; null when it is listed but missing or unreadable.
  fundamentals?: z.infer<typeof fundamentalsSchema> | null;
  // Kickoff times and weather for the week; undefined and null as for fundamentals.
  weather?: z.infer<typeof weatherSchema> | null;
  // Next Gen Stats by game; undefined and null as for fundamentals.
  nextGen?: z.infer<typeof nextGenSchema> | null;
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
  const file = <T>(name: Exclude<keyof NflverseData["manifest"]["files"], "forecast.json" | "fundamentals.json" | "weather.json" | "nextgen.json">, schema: z.ZodType<T>) =>
    manifest.files[name].status === "missing" ? Promise.resolve(null) : read(name, schema);
  // Optional files: undefined when the manifest does not list them, null when missing or unreadable.
  const optional = <T>(name: "fundamentals.json" | "weather.json" | "nextgen.json", schema: z.ZodType<T>): Promise<T | null | undefined> => {
    const listed = manifest.files[name];
    return !listed ? Promise.resolve(undefined) : listed.status === "missing" ? Promise.resolve(null) : read(name, schema);
  };
  const [players, injuries, rosters, usage, depth, forecast, fundamentals, weather, nextGen] = await Promise.all([
    file("players.json", playersSchema), file("injuries.json", injuriesSchema),
    file("rosters.json", rostersSchema), file("usage.json", usageSchema), file("depth.json", depthSchema),
    manifest.files["forecast.json"] && manifest.files["forecast.json"].status !== "missing"
      ? read("forecast.json", forecastSchema) : Promise.resolve(null),
    optional("fundamentals.json", fundamentalsSchema), optional("weather.json", weatherSchema),
    optional("nextgen.json", nextGenSchema),
  ]);
  return { manifest, players, injuries, rosters, usage, depth, forecast, ...(fundamentals === undefined ? {} : { fundamentals }), ...(weather === undefined ? {} : { weather }), ...(nextGen === undefined ? {} : { nextGen }) };
}
