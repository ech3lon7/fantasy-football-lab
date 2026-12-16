import { z } from "zod";
import { labelSettingDefaults } from "./label-rules";
export const MODEL_VERSION = "v5.2-port-1";
export const positions = ["QB", "RB", "WR", "TE", "K", "D/ST"] as const;
export type Position = (typeof positions)[number];
export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;
const cell = z.union([
  z.string().max(40000),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
export const tableNames = [
  "ModelContext",
  "ModelTeams",
  "ModelPlayers",
  "ModelHistory",
  "ModelSchedule",
  "ModelRosters",
] as const;
export const defaults = {
  PriorGames: 4,
  RecentWeight: 0.25,
  ConsistencyCoefficient: 0.1,
  ConsistencyCap: 0.1,
  MinConsistencyGames: 4,
  MinOpportunity: labelSettingDefaults.MinOpportunity,
  CarriesPerTD: 32.5,
  TargetsPerTD: 11,
  Premium: 0.3,
  FairBandPct: 0.05,
  ExcellentPct: 0.2,
  StealPct: 0.5,
  BadLossPct: 0.2,
  HorribleLossPct: 0.5,
  // Label defaults have one owner; existing imported/saved settings still override them.
  GemMinGames: labelSettingDefaults.GemMinGames,
  GemMinGap: labelSettingDefaults.GemMinGap,
  GemMinGapPct: labelSettingDefaults.GemMinGapPct,
  GemMinPriorGames: labelSettingDefaults.GemMinPriorGames,
  GemTrendFloor: labelSettingDefaults.GemTrendFloor,
  GemTrendPctFloor: labelSettingDefaults.GemTrendPctFloor,
  GemWRTargets: labelSettingDefaults.GemWRTargets,
  GemWRShare: labelSettingDefaults.GemWRShare,
  GemTETargets: labelSettingDefaults.GemTETargets,
  GemTEShare: labelSettingDefaults.GemTEShare,
  GemRBOpportunities: labelSettingDefaults.GemRBOpportunities,
  GemRBRushShare: labelSettingDefaults.GemRBRushShare,
  GemRBTargetShare: labelSettingDefaults.GemRBTargetShare,
  ReserveCutoff: 0.1,
  GradeDMinus: -0.35,
  GradeD: -0.3,
  GradeDPlus: -0.25,
  GradeCMinus: -0.2,
  GradeC: -0.15,
  GradeCPlus: -0.1,
  GradeBMinus: -0.05,
  GradeB: 0,
  GradeBPlus: 0.05,
  GradeAMinus: 0.1,
  GradeA: 0.15,
  GradeAPlus: 0.25,
};
export type Settings = typeof defaults;
export const settingsSchema = z
  .object(
    Object.fromEntries(
      Object.keys(defaults).map((k) => [k, z.number().finite()]),
    ) as Record<keyof Settings, z.ZodNumber>,
  )
  .strict()
  .superRefine((s, ctx) => {
    for (const [key, value] of Object.entries(s)) {
      const pct = [
        "RecentWeight",
        "ConsistencyCoefficient",
        "ConsistencyCap",
        "FairBandPct",
        "ExcellentPct",
        "StealPct",
        "BadLossPct",
        "HorribleLossPct",
        "GemMinGapPct",
        "GemTrendPctFloor",
        "GemWRShare",
        "GemTEShare",
        "GemRBRushShare",
        "GemRBTargetShare",
      ].includes(key);
      if (
        value < (key.startsWith("Grade") ? -1 : 0) ||
        ((pct || key.startsWith("Grade") || key === "ReserveCutoff") &&
          value > 1) ||
        value > 100
      )
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Value outside supported range",
        });
    }
    for (const key of ["PriorGames", "CarriesPerTD", "TargetsPerTD"] as const)
      if (s[key] <= 0)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Must be positive",
        });
    for (const key of [
      "MinConsistencyGames",
      "GemMinGames",
      "GemMinPriorGames",
    ] as const)
      if (!Number.isInteger(s[key]) || s[key] < 1 || s[key] > 17)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Use a whole number from 1 to 17",
        });
    if (s.Premium < 0.25 || s.Premium > 0.35)
      ctx.addIssue({
        code: "custom",
        path: ["Premium"],
        message: "Use 0.25–0.35",
      });
    if (!(
      s.FairBandPct > 0 &&
      s.FairBandPct < s.ExcellentPct &&
      s.ExcellentPct < s.StealPct &&
      s.FairBandPct < s.BadLossPct &&
      s.BadLossPct < s.HorribleLossPct
    ))
      ctx.addIssue({
        code: "custom",
        message: "Grade thresholds must be positive and ordered",
      });
    const bands = [
      s.GradeDMinus,
      s.GradeD,
      s.GradeDPlus,
      s.GradeCMinus,
      s.GradeC,
      s.GradeCPlus,
      s.GradeBMinus,
      s.GradeB,
      s.GradeBPlus,
      s.GradeAMinus,
      s.GradeA,
      s.GradeAPlus,
    ];
    if (bands.some((x, i) => i > 0 && x <= bands[i - 1]))
      ctx.addIssue({
        code: "custom",
        message: "Position grade thresholds must be strictly increasing",
      });
  });
const leagueMatchupSchema = z
  .object({
    week: z.number().int().min(1).max(18),
    stage: z.string().max(100),
    matchupId: z.number().nullable(),
    weeks: z.array(z.number().int().min(1).max(18)).min(1).max(18),
    homeId: z.string().max(40).nullable(),
    homePoints: z.number().finite().nullable(),
    awayId: z.string().max(40).nullable(),
    awayPoints: z.number().finite().nullable(),
    status: z.enum(["recorded", "provisional", "scheduled", "bye", "awaiting"]),
  })
  .strict();
export const leagueSchema = z
  .object({
    matchups: z.array(leagueMatchupSchema).max(1000).nullable(),
    matchupsUTC: z.string().nullable(),
    settings: z
      .array(z.object({ category: z.string().max(200), setting: z.string().max(200), value: cell, status: z.string().max(100), field: z.string().max(200) }).strict())
      .max(200)
      .nullable(),
    settingsUTC: z.string().nullable(),
    warnings: z.array(z.string().max(500)).max(10),
  })
  .strict();
export type League = z.infer<typeof leagueSchema>;
export type LeagueMatchup = z.infer<typeof leagueMatchupSchema>;
export const datasetSchema = z
  .object({
    schemaVersion: z.literal(1),
    adapterVersion: z.literal("v5.2"),
    modelVersion: z.literal(MODEL_VERSION),
    hash: z.string().max(100),
    importedAt: z.string().datetime(),
    sourceUTC: z.string().nullable(),
    tables: z
      .object(
        Object.fromEntries(
          tableNames.map((k) => [
            k,
            z
              .array(z.record(z.string(), cell))
              .max(k === "ModelHistory" ? 200000 : 50000),
          ]),
        ) as Record<
          (typeof tableNames)[number],
          z.ZodArray<z.ZodRecord<z.ZodString, typeof cell>>
        >,
      )
      .strict(),
    settings: settingsSchema,
    issues: z.array(z.string().max(500)).max(1000),
    league: leagueSchema.optional(),
  })
  .strict();
export type Dataset = z.infer<typeof datasetSchema>;
export const draftSchema = z
  .object({
    teamA: z.string(),
    teamB: z.string(),
    give: z.array(z.string()).max(5),
    get: z.array(z.string()).max(5),
  })
  .strict();
export type Draft = z.infer<typeof draftSchema>;
export const stateSchema = z
  .object({
    preferredTeam: z.string(),
    settings: settingsSchema,
    draft: draftSchema,
    filters: z.record(z.string(), z.string()).default({}),
  })
  .strict();
export type AppState = z.infer<typeof stateSchema>;
export interface Workspace {
  dataset: Dataset | null;
  state: AppState;
  datasetRevision: number;
  stateRevision: number;
  pendingDataset: boolean;
  pendingState: boolean;
  requestId: string;
  stateRequestId: string;
  owner: string;
}
export const n = (x: unknown): number | null =>
  typeof x === "number" && Number.isFinite(x) ? x : null;
export const num = (x: unknown, fallback = 0): number =>
  n(x) ?? (typeof x === "boolean" ? Number(x) : fallback);
export const str = (x: unknown) => (x == null ? "" : String(x));
export const cmpId = (a: string, b: string) =>
  Number(a) - Number(b) || a.localeCompare(b);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null);
export const sd = (xs: number[], sample = true) => {
  const m = mean(xs);
  return m === null || xs.length < (sample ? 2 : 1)
    ? null
    : Math.sqrt(
        sum(xs.map((x) => (x - m) ** 2)) / (xs.length - (sample ? 1 : 0)),
      );
};
export const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const a = [...xs].sort((a, b) => a - b),
    i = (a.length - 1) * q,
    l = Math.floor(i);
  return a[l] + (a[Math.ceil(i)] - a[l]) * (i - l);
};
export function initialState(d: Dataset): AppState {
  const teams = d.tables.ModelTeams;
  const a =
    teams.find((t) => str(t.TeamName).toLowerCase() === "los chilones") ??
    teams[0];
  return {
    preferredTeam: str(a?.TeamID),
    settings: { ...d.settings },
    draft: {
      teamA: str(a?.TeamID),
      teamB: str(teams.find((t) => t.TeamID !== a?.TeamID)?.TeamID),
      give: [],
      get: [],
    },
    filters: {},
  };
}
