import { str } from "../contracts";
import { nextRefreshContext, nextRefreshDefaults } from "../next-refresh";
import { playedHistory } from "../opportunity";
import {
  calculateLeagueAverageVolume,
  calculatePlayerTrend,
  expectedTrendPoint,
  withPassAttempts,
  type ExpectedTrendPoint,
  type PassAttempts,
  type PlayerTrendSummary,
} from "../player-trend";
import { playerSignals, type Model, type Player } from "../valuation";
import { teamColors } from "./nfl-colors";

// Format a number for display, keeping unavailable values null so the interface can show a quiet dash.
const f = (x: number | null, digits = 1): string | null =>
  x === null || !Number.isFinite(x) ? null : x.toFixed(digits);

export type Provenance = "fact" | "espn" | "model";

export interface RadarAxis {
  key: string;
  label: string;
  value: number | null;
  average: number | null;
  // Position of the value and of the position average on a 0 to 1 scale; the average always sits at 0.5.
  scaled: number | null;
  scaledAverage: number;
}

export interface CalcStep {
  label: string;
  display: string | null;
  note: string;
}

import { calculateMppg, type MppgResult } from "../mppg";
import { playerMatchups, type PlayerWeeklyMatchup } from "../matchups";

export interface PlayerCard {
  id: string;
  header: {
    name: string;
    pos: string;
    nfl: string;
    owner: string;
    injury: string;
    colors: { background: string; ink: string };
    labels: string[];
    eppg: string | null;
    floor: string | null;
    ceiling: string | null;
    spread: string | null;
    rangeReason: string;
    // 3.2 MPPG in player card header
    mppg: MppgResult;
    // For example "64% this player's games · 36% WR history"; null when no positional reference applies.
    blendLine: string | null;
    recent: string | null;
    surplus: string | null;
  };
  matchups: PlayerWeeklyMatchup[];
  story: string[];
  radar: RadarAxis[];
  // expected is the coming week on the chart, from his MPPG; null on a bye, when he is out or when ESPN projects 0.
  chart: { trend: PlayerTrendSummary; expected: ExpectedTrendPoint | null; leagueAvgVolume: number };
  calculation: CalcStep[];
  status: string;
}

// Axes compare the player with the mean of every player at the same position that has the value.
function radarAxes(m: Model, p: Player): RadarAxis[] {
  const defs: [string, string, (x: Player) => number | null][] = [
    ["recent", "Recent PPG", (x) => x.recent],
    ["expected", "Expected PPG", (x) => x.blendedExpected],
    ["value", "Value PPG", (x) => x.value],
    ["index", "Surplus index", (x) => x.index],
    ["workload", "Opportunities / game", (x) => x.opportunity.recentRate],
    ["snaps", "Snap share", (x) => x.opportunity.snapShare],
  ];
  const peers = m.players.filter((x) => x.pos === p.pos);
  return defs.map(([key, label, read]) => {
    const own = read(p);
    const values = peers
      .map(read)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const average = values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : null;
    // Twice the average reaches the edge of the chart; an average of zero or less cannot anchor a scale.
    const scaled =
      own === null || average === null || average <= 0
        ? null
        : Math.min(1, Math.max(0, own / (2 * average)));
    return { key, label, value: own, average, scaled, scaledAverage: 0.5 };
  });
}

// Everything the player card shows, computed from model results; null when the player is not in the snapshot.
// attempts are the nightly pass attempts, which the workbook lacks; null until they load.
export function playerCard(m: Model, id: string, attempts: PassAttempts | null = null): PlayerCard | null {
  const p = m.byId.get(id);
  if (!p) return null;
  const owner =
    p.owner === "0"
      ? "Available / waivers"
      : str(
          m.dataset.tables.ModelTeams.find((t) => str(t.TeamID) === p.owner)
            ?.TeamName,
        ) || "Unknown team";
  const defaults = nextRefreshDefaults(m, p);
  const context = nextRefreshContext(m, p);
  const rows = playedHistory(m.dataset).get(p.id) ?? [];
  const trend = withPassAttempts(calculatePlayerTrend(rows, p.pos, p.projected), p.pos, attempts?.get(p.id)), mppg = calculateMppg(m, p);
  const labels = playerSignals(p).filter(
    (x) => x && !/^(none|no |—|n\.a\.)/i.test(x),
  );
  const story: string[] = [];
  if (p.blendedExpected !== null) {
    const parts = [
      p.actual !== null ? `${f(p.actual, 2)} actual` : null,
      p.projected !== null ? `${f(p.projected, 2)} ESPN season` : null,
    ].filter(Boolean);
    story.push(
      `Expected PPG is ${f(p.blendedExpected, 2)}${parts.length ? `, blending ${parts.join(" and ")} PPG` : ""}.`,
    );
  }
  if (defaults.lower !== null && defaults.higher !== null)
    story.push(
      `The next-game range runs from a floor of ${f(defaults.lower)} to a ceiling of ${f(defaults.higher)} points.`,
    );
  if (p.recent !== null && p.actual !== null) {
    const gap = p.recent - p.actual;
    story.push(
      `The last three games average ${f(p.recent, 2)}, ${Math.abs(gap) < 0.05 ? "level with" : `${f(Math.abs(gap), 2)} ${gap > 0 ? "above" : "below"}`} the season average of ${f(p.actual, 2)}.`,
    );
  }
  if (p.opportunity.recentRate !== null && p.opportunity.priorRate !== null)
    story.push(
      `Recent workload is ${f(p.opportunity.recentRate)} opportunities per game versus ${f(p.opportunity.priorRate)} earlier.`,
    );
  if (labels.length) story.push(`Active labels: ${labels.join(", ")}.`);
  if (p.uncertain) story.push("Availability is conditional.");
  return {
    id: p.id,
    header: {
      name: p.name,
      pos: p.pos,
      nfl: p.nfl,
      owner,
      injury: p.injury,
      colors: teamColors(p.nfl),
      labels,
      eppg: f(p.blendedExpected, 1),
      floor: f(defaults.lower),
      ceiling: f(defaults.higher),
      spread: f(defaults.spread, 1),
      blendLine: defaults.reference
        ? `${Math.round(defaults.personalWeight * 100)}% this player's games · ${Math.round((1 - defaults.personalWeight) * 100)}% ${p.pos} history`
        : null,
      rangeReason:
        defaults.lower === null
          ? context.issue || "Needs a usable EPPG and scoring variability."
          : "",
      recent: f(p.recent),
      surplus: f(p.index, 0),
      mppg,
    },
    matchups: playerMatchups(m, p),
    story,
    radar: radarAxes(m, p),
    chart: {
      trend,
      expected: expectedTrendPoint(rows, p.pos, p.projected, m.current, mppg.espnZero ? null : mppg.value),
      leagueAvgVolume: calculateLeagueAverageVolume(
        m.dataset.tables.ModelHistory,
        m.dataset.tables.ModelPlayers,
        p.pos,
        attempts,
      ),
    },
    calculation: [
      {
        label: "Actual PPG",
        display: f(p.actual, 2),
        note: "Completed played-game points divided by games played.",
      },
      {
        label: "Recent PPG",
        display: f(p.recent, 2),
        note: "Mean of the latest three played games.",
      },
      {
        label: "Observed PPG",
        display: f(p.observed, 2),
        note: "A weighted blend of actual and recent PPG.",
      },
      {
        label: "Actual-results weight",
        display: f(p.weight, 2),
        note: "Grows with games played; the rest goes to ESPN's season projection.",
      },
      {
        label: "ESPN season PPG",
        display: f(p.projected, 2),
        note: "Held fixed; ESPN may update it.",
      },
      {
        label: "Expected PPG",
        display: f(p.blendedExpected, 2),
        note: "Observed PPG blended with the ESPN season projection.",
      },
      {
        label: "Consistency loss",
        display: f(p.penalty, 2),
        note: "A deduction for scoring variability, applied after four played games.",
      },
      {
        label: "Value PPG",
        display: f(p.value, 2),
        note: "Expected PPG minus the consistency loss.",
      },
      {
        label: "Replacement Value PPG",
        display: f(p.baseline, 2),
        note: "Mean Value PPG of the top available players at this position.",
      },
      {
        label: "VORP",
        display: f(p.vorp, 1),
        note: "Value above replacement over the remaining available games.",
      },
      {
        label: "Surplus index",
        display: f(p.index, 0),
        note: "Relative remaining-season surplus above available replacements; not a market price.",
      },
    ],
    status: `Model data: ${p.status}. Replacement pool: ${p.baselineStatus}.`,
  };
}
