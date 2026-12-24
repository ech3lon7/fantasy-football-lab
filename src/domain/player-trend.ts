import type { NflverseData } from "../storage/nflverse-data";
import { num, type Row } from "./contracts";

// Represents a single week's data point containing actual scoring and dual moving averages
export interface PlayerTrendPoint {
  week: number;
  points: number;
  fastMA: number;
  slowMA: number;
  // Pass attempts for QBs, carries plus targets for everyone else; null when a QB's attempts are unknown.
  volume: number | null;
  // The carries, targets and catches behind the volume; null when the workbook has no count.
  carries: number | null;
  targets: number | null;
  catches: number | null;
}

// The coming week: his forecast points, and where both moving averages would land if he scored exactly that
export interface ExpectedTrendPoint {
  week: number;
  points: number;
  fastMA: number;
  slowMA: number;
}

// Directional state of the player trend relative to moving average baseline
export type TrendStatus = "bullish" | "bearish" | "neutral";
export type TrendTone = "good" | "bad" | "orange" | "neutral";

// Summary assessment of the player's momentum and volume confirmation
export interface PlayerTrendSummary {
  series: PlayerTrendPoint[];
  latest: {
    week: number;
    points: number;
    fastMA: number;
    slowMA: number;
    spread: number;
    status: TrendStatus;
    confirmed: boolean;
    tone: TrendTone;
    label: string;
    badge: string;
    goldenCross: boolean;
    deathCross: boolean;
  } | null;
}

// Check whether a player's trend exhibits a newly formed golden cross (fast MA crossed above slow MA in latest game)
export function isGoldenCross(
  trend: PlayerTrendSummary | null | undefined,
): boolean {
  return trend?.latest?.goldenCross ?? false;
}

// Check whether a player's trend exhibits a newly formed death cross (fast MA crossed below slow MA in latest game)
export function isDeathCross(
  trend: PlayerTrendSummary | null | undefined,
): boolean {
  return trend?.latest?.deathCross ?? false;
}

const countOf = (value: Row[string]): number | null =>
  value === null || value === undefined || value === "" ? null : num(value);

// Words and tone for the gap between the averages. The last game's workload backs up a rise; unknown workload says nothing about it.
function readMomentum(spread: number, volume: number | null, pos: string) {
  const baseline = pos === "QB" ? 25 : pos === "RB" ? 10 : 5;
  const confirmed = volume !== null && volume >= baseline;
  const gap = `${spread >= 0 ? "+" : ""}${spread.toFixed(2)} MA`, short = `${spread >= 0 ? "+" : ""}${spread.toFixed(1)} MA`;
  const read = (status: TrendStatus, tone: TrendTone, label: string, badge: string) => ({ status, confirmed, tone, label, badge });
  if (spread <= -1.5) return read("bearish", "bad", `Bearish (${gap})`, `📉 ${short}`);
  if (spread < 1.5) return read("neutral", "neutral", `Consolidating (${gap})`, `⚖️ ${short}`);
  if (volume === null) return read("bullish", "good", `Bullish (${gap})`, `📈 ${short}`);
  return confirmed
    ? read("bullish", "good", `Bullish (${gap}) · Volume Confirmed`, `📈 ${short}`)
    : read("bullish", "orange", `Efficiency Spike (${gap} · Low Volume)`, `⚡ ${short}`);
}

// Calculates dual weighted moving averages (2-game Fast WMA vs 5-game Slow WMA) and trend momentum
export function calculatePlayerTrend(
  history: Row[],
  pos: string,
  projectedPPG?: number | null,
): PlayerTrendSummary {
  // Filter history to valid played games with recorded scores, ordered chronologically by week
  const validGames = history
    .filter(
      (r) =>
        r.HistoryStatus === "Valid" &&
        num(r.Games) > 0 &&
        r.Points !== null &&
        r.Points !== undefined,
    )
    .sort((a, b) => num(a.Week) - num(b.Week));

  if (validGames.length === 0) {
    return { series: [], latest: null };
  }

  const series: PlayerTrendPoint[] = [];

  // Iterate chronologically through played games to calculate Fast (2-game) and Slow (5-game) WMAs
  for (let i = 0; i < validGames.length; i++) {
    const row = validGames[i];
    const week = num(row.Week);
    const points = num(row.Points);

    // Measure opportunities: pass attempts for QBs; carries plus targets for skill positions
    const volume =
      pos === "QB"
        ? countOf(row.PassAttempts)
        : num(row.RushAttempts) + num(row.Targets);

    // Fast 2-game WMA: weights [1, 2] giving 66.7% weight to the latest game
    let fastMA = points;
    if (i >= 1) {
      const prevPoints = num(validGames[i - 1].Points);
      fastMA = (1 * prevPoints + 2 * points) / 3;
    }

    // Slow 5-game WMA: weights [1, 2, 3, 4, 5] across trailing games, anchored by projection if early
    const availablePoints: number[] = [];
    const count = Math.min(i + 1, 5);
    for (let k = 0; k < count; k++) {
      availablePoints.unshift(num(validGames[i - k].Points));
    }

    let slowMA: number;
    if (count === 5) {
      // Full 5-game window
      const weightedSum =
        1 * availablePoints[0] +
        2 * availablePoints[1] +
        3 * availablePoints[2] +
        4 * availablePoints[3] +
        5 * availablePoints[4];
      slowMA = weightedSum / 15;
    } else if (
      projectedPPG !== null &&
      projectedPPG !== undefined &&
      Number.isFinite(projectedPPG)
    ) {
      // Early-season anchoring: pad missing games with the baseline projected PPG
      const missingCount = 5 - count;
      const fullPoints: number[] = [
        ...Array(missingCount).fill(projectedPPG),
        ...availablePoints,
      ];
      const weightedSum =
        1 * fullPoints[0] +
        2 * fullPoints[1] +
        3 * fullPoints[2] +
        4 * fullPoints[3] +
        5 * fullPoints[4];
      slowMA = weightedSum / 15;
    } else {
      // Standard linear weighting over available games when projection is absent
      let weightedSum = 0;
      let totalWeight = 0;
      for (let j = 0; j < count; j++) {
        const weight = j + 1;
        weightedSum += weight * availablePoints[j];
        totalWeight += weight;
      }
      slowMA = totalWeight > 0 ? weightedSum / totalWeight : points;
    }

    // Round values cleanly to two decimal places
    series.push({
      week,
      points: Math.round(points * 100) / 100,
      fastMA: Math.round(fastMA * 100) / 100,
      slowMA: Math.round(slowMA * 100) / 100,
      volume: volume === null ? null : Math.round(volume * 100) / 100,
      carries: countOf(row.RushAttempts),
      targets: countOf(row.Targets),
      catches: countOf(row.Receptions),
    });
  }

  // Derive latest momentum assessment from the most recent game
  const latestPoint = series[series.length - 1];
  const spread = Math.round((latestPoint.fastMA - latestPoint.slowMA) * 100) / 100;

  const momentum = readMomentum(spread, latestPoint.volume, pos);

  // Detect newly formed bullish MA crossover (golden cross):
  // Fast MA was <= Slow MA in the prior game and crossed above (> Slow MA) in the latest game
  let goldenCross = false;
  let deathCross = false;
  if (series.length >= 2) {
    const prevPoint = series[series.length - 2];
    goldenCross =
      prevPoint.fastMA <= prevPoint.slowMA &&
      latestPoint.fastMA > latestPoint.slowMA;
    deathCross =
      prevPoint.fastMA >= prevPoint.slowMA &&
      latestPoint.fastMA < latestPoint.slowMA;
  }

  return {
    series,
    latest: {
      week: latestPoint.week,
      points: latestPoint.points,
      fastMA: latestPoint.fastMA,
      slowMA: latestPoint.slowMA,
      spread,
      ...momentum,
      goldenCross,
      deathCross,
    },
  };
}

// Every QB's pass attempts by ESPN player ID and week.
export type PassAttempts = ReadonlyMap<string, ReadonlyMap<number, number>>;

// From the nightly usage file, because the workbook has no attempts. Null when that file can't be used for this season.
export function passAttempts(data: NflverseData | null, season: number): PassAttempts | null {
  if (!data?.players || !data.usage || data.manifest.season !== season) return null;
  const idOf = new Map(data.players.filter((p) => p.gsis && p.pos === "QB").map((p) => [p.gsis, p.espn]));
  const all = new Map<string, Map<number, number>>();
  for (const u of data.usage) {
    const id = u.gsis ? idOf.get(u.gsis) : undefined;
    if (!id || u.attempts === null || u.attempts === undefined) continue;
    all.set(id, (all.get(id) ?? new Map<number, number>()).set(u.week, u.attempts));
  }
  return all.size ? all : null;
}

// A QB's trend with his pass attempts filled in where the workbook has none. Points, averages and crosses never change.
export function withPassAttempts(trend: PlayerTrendSummary, pos: string, games: ReadonlyMap<number, number> | undefined): PlayerTrendSummary {
  if (pos !== "QB" || !games || !trend.latest) return trend;
  const series = trend.series.map((g) => ({ ...g, volume: g.volume ?? games.get(g.week) ?? null }));
  return { series, latest: { ...trend.latest, ...readMomentum(trend.latest.spread, series[series.length - 1].volume, pos) } };
}

// Adds the coming week to a player's trend as if he scored his forecast. Null when there is no forecast, no completed game, or that week is
// already played. It never changes the trend itself, so the badge and the tags still use completed games only.
export function expectedTrendPoint(
  history: Row[],
  pos: string,
  projectedPPG: number | null | undefined,
  week: number,
  points: number | null,
): ExpectedTrendPoint | null {
  if (points === null || !Number.isFinite(points)) return null;
  const last = calculatePlayerTrend(history, pos, projectedPPG).latest;
  if (!last || last.week >= week) return null;
  const { series } = calculatePlayerTrend(
    [...history, { Week: week, Points: points, Games: 1, HistoryStatus: "Valid" }],
    pos,
    projectedPPG,
  );
  const { fastMA, slowMA, points: expected } = series[series.length - 1];
  return { week, points: expected, fastMA, slowMA };
}

// Standard positional league average weekly opportunities
export const DEFAULT_LEAGUE_AVG_VOLUME: Record<string, number> = {
  QB: 32.5, // Pass attempts
  RB: 14.0, // Touches (carries + targets)
  WR: 6.8,  // Targets
  TE: 4.6,  // Targets
  K: 0,
  "D/ST": 0,
};

// Calculates league average opportunities for a given position from historical games
export function calculateLeagueAverageVolume(
  history: Row[],
  players: Row[],
  pos: string,
  attempts: PassAttempts | null = null,
): number {
  const positionPlayers = new Set(
    players
      .filter((p) => String(p.Position) === pos)
      .map((p) => String(p.PlayerID)),
  );
  if (positionPlayers.size === 0) {
    return DEFAULT_LEAGUE_AVG_VOLUME[pos] ?? 5.0;
  }
  let total = 0;
  let games = 0;
  for (const h of history) {
    if (
      h.HistoryStatus === "Valid" &&
      num(h.Games) > 0 &&
      positionPlayers.has(String(h.PlayerID))
    ) {
      const vol =
        pos === "QB"
          ? countOf(h.PassAttempts) ?? attempts?.get(String(h.PlayerID))?.get(num(h.Week)) ?? 0
          : num(h.RushAttempts) + num(h.Targets);
      if (vol > 0) {
        total += vol;
        games++;
      }
    }
  }
  if (games >= 5) {
    return Math.round((total / games) * 10) / 10;
  }
  return DEFAULT_LEAGUE_AVG_VOLUME[pos] ?? 5.0;
}

// Benchmark target volume threshold and display label by position
export interface VolumeBenchmark {
  value: number;
  label: string;
}

export const TARGET_VOLUME_BENCHMARKS: Record<string, VolumeBenchmark> = {
  RB: { value: 18, label: "18 Touches" },
  WR: { value: 7, label: "7 Targets" },
  TE: { value: 6, label: "6 Targets" },
  QB: { value: 35, label: "35 Pass Att." },
};

// Returns the position-specific target volume benchmark or null if not applicable
export function getTargetVolumeBenchmark(pos: string): VolumeBenchmark | null {
  return TARGET_VOLUME_BENCHMARKS[pos] ?? null;
}

