import type { NflverseData } from "../../storage/nflverse-data";
import { FUNDAMENTAL_GROUPS } from "../../storage/nflverse-data";
import { cmpId } from "../contracts";
import { formatStat, fundamentalsFor, signedPoints, type FundamentalGroup, type FundamentalsRow } from "../fundamentals";
import type { Model } from "../valuation";
import { comparePlayers, onePlayer, rankAmong, type Ranking } from "./player-compare";
import { together } from "./things-to-know";

// The Numbers tab's "Fundamentals this week": every stat behind his score, ranked against the players on teams in the league (approved
// numbers-visual proposal). Display only. Versus keeps the ranks among every player at the position.
type Data = NonNullable<NflverseData["fundamentals"]>;
export interface BreakdownStat {
  key: string; label: string;
  // The small text under the label.
  value: string;
  // Null when he has no number to rank; the reason then says why. The solid dot is his last 3 games when the stat has both numbers, and
  // before is then his season.
  rank: Ranking | null; reason: string;
  // The whole line as one sentence for screen readers.
  spoken: string;
}
export interface BreakdownChange { key: string; label: string; detail: string; up: boolean; points: string; spoken: string }
export interface BreakdownGroup {
  name: FundamentalGroup; points: string;
  stats: BreakdownStat[];
  // Depends on only: what changed, largest effect first. up is whether the thing itself went up or came back, not whether it helps him.
  changes: BreakdownChange[];
  // Shown when the group has nothing to list.
  empty: string;
}
export interface Breakdown { total: number | null; average: string; key: string; hasBoth: boolean; groups: BreakdownGroup[] }

interface RowDef { key: string; label: string; recent?: string; unit?: string }
const ROWS: RowDef[] = [
  { key: "att_pg", recent: "r_att_pg", label: "Passes a game" },
  { key: "car_pg", label: "Carries a game" },
  { key: "snap_season", recent: "r_snap", label: "Snaps" },
  { key: "cshare", recent: "r_cshare", label: "Share of carries" },
  { key: "tshare", recent: "r_tshare", label: "Share of targets" },
  { key: "airshare", label: "Share of air yards" },
  { key: "tgt_pg", label: "Targets a game" },
  { key: "exp_att", label: "Work expected" },
  { key: "exp_opp", label: "Work expected" },
  { key: "ptd_pg", label: "Touchdown passes", unit: " a game" },
  { key: "qb_rz_pg", label: "Red-zone passes", unit: " a game" },
  { key: "gl_car_pg", label: "Goal-line carries", unit: " a game" },
  { key: "gl_share", label: "Goal-line carries", unit: " of team" },
  { key: "rz_car_pg", label: "Red-zone carries", unit: " a game" },
  { key: "rz_tgt_pg", label: "Red-zone targets", unit: " a game" },
  { key: "rz_tgt_share", label: "Red-zone targets", unit: " of team" },
  { key: "ez_tgt_share", label: "End-zone targets", unit: " of team" },
  { key: "tdshare", label: "Team touchdowns", unit: " of team" },
  { key: "qb_epa_att", label: "Value per pass" },
  { key: "ypc", label: "Yards a carry" },
  { key: "epa_opp", label: "Value per touch" },
  { key: "epa_tgt", label: "Value per target" },
  { key: "nontd_per_opp", label: "Points without TDs" },
  { key: "def_resid", label: "", unit: " points" },
  { key: "implied", label: "Team points", unit: " expected" },
  { key: "total", label: "Game total" },
  { key: "spread", label: "Point spread" },
];
// Their rank also counts the betting line, so a number here would not match the passes, carries or targets expected.
const WORKLOAD = ["exp_att", "exp_opp"];

const SITUATION_OF: Record<string, string> = {
  qb_out: "qb_out", qb_back: "qb_back", vac_tgt: "tgt_out", ret_tgt: "tgt_back", vac_car: "car_out", ret_car: "car_back", ol_out: "ol_out",
};
const TRENDS: Record<string, { lately: string; season: string; what: string }> = {
  t_snap: { lately: "r_snap", season: "snap_season", what: "Snaps" },
  t_csh: { lately: "r_cshare", season: "cshare", what: "Carries" },
  t_tsh: { lately: "r_tshare", season: "tshare", what: "Targets" },
};
const CHANGES: Record<string, string> = {
  qdnp: "Questionable, no practice", qlim: "Questionable, limited practice", qfull: "Questionable, full practice",
  vac_tgt: "Pass-catchers out", ret_tgt: "Pass-catchers returning", vac_car: "Runners out", ret_car: "Runners returning", qb_out: "Starting QB out", qb_back: "Starting QB back",
};
const SHARE_OF: Record<string, string> = { vac_tgt: "targets", ret_tgt: "targets", vac_car: "carries", ret_car: "carries" };
const MIN_POINTS = 0.05;

// Whether the change itself went up or came back. Players out and practice worries are down.
const isUp = (key: string, value: number) =>
  ["is_starter", "qb_delta_pts"].includes(key) || TRENDS[key] ? value > 0 : ["qb_back", "ret_tgt", "ret_car"].includes(key);

function spreadText(value: number): string {
  return value === 0 ? "Even game" : `${value > 0 ? "Favored" : "Underdog"} by ${Math.abs(value).toFixed(1)}`;
}

export function breakdown(m: Model, data: Data, id: string): Breakdown | null {
  const player = m.byId.get(id), row = fundamentalsFor(data, id);
  if (!player || !row) return null;
  const defs = data.stats[row.pos] ?? [];
  // Only players expected to play this week: a player without a score has no matchup or game to compare.
  const others = comparePlayers(m, player).map((x) => fundamentalsFor(data, x.id)).filter((r): r is FundamentalsRow => r !== null && r.total !== null);
  const stat = (key: string | undefined) => {
    const i = key ? defs.findIndex((d) => d.key === key) : -1, values = row.stats[i];
    return i < 0 || !values ? null : { index: i, def: defs[i], value: values[0] };
  };
  type Stat = NonNullable<ReturnType<typeof stat>>;
  const text = (s: Stat) => formatStat(s.value, s.def.format);

  const stats = (group: FundamentalGroup): BreakdownStat[] => ROWS.flatMap((def) => {
    const main = stat(def.key), last3 = stat(def.recent), first = main ?? last3;
    if (!first || first.def.group !== group) return [];
    // Last 3 games lead; the season stands in when he has no recent number.
    const now = last3 && last3.value !== null ? last3 : main && main.value !== null ? main : null;
    const season = now === last3 && main && main.value !== null ? main : null;
    const unit = def.key === "nontd_per_opp" ? (row.pos === "RB" ? " a touch" : " a target") : def.unit ?? "";
    const label = def.key === "def_resid" ? `${row.opp} against ${row.pos}s` : def.label;
    const value = now === null ? "" : WORKLOAD.includes(def.key) ? "with the betting line" : def.key === "spread" ? spreadText(now.value!)
      : season ? `${text(now)} lately, ${text(season)} season` : `${text(now)}${unit}`;
    const pool = now === null ? [] : others.map((r) => r.stats[now.index]?.[0]).filter((v): v is number => v !== null && v !== undefined);
    const rank = now === null ? null : rankAmong(pool, now.value!, season?.value ?? null);
    const reason = now === null ? "No games to judge yet" : rank === null ? "No one to compare him with" : "";
    return [{ key: first.def.key, label, value, rank, reason, spoken: `${label}${value ? `: ${value}` : ""}. ${rank ? `${rank.place} of ${rank.of}` : reason}.` }];
  });

  const changes = (): BreakdownChange[] => defs.flatMap((def, i) => {
    const [value, , points] = row.stats[i] ?? [null, null, 0];
    if (def.group !== "Depends on" || value === null) return [];
    const situation = row.situations.find((s) => s.key === SITUATION_OF[def.key]), trend = TRENDS[def.key];
    if (!situation && (Math.abs(points) < MIN_POINTS || (def.key !== "is_starter" && !value))) return [];
    let label = CHANGES[def.key] ?? def.label, detail = SHARE_OF[def.key] ? `${formatStat(value, "pct")} of the team's ${SHARE_OF[def.key]}` : "";
    if (def.key === "ol_out") label = `${value} regular ${value === 1 ? "lineman" : "linemen"} out`;
    else if (def.key === "is_starter") label = value ? "Expected to start" : "Not expected to start";
    else if (def.key === "qb_delta_pts") label = value > 0 ? "Better passer than before" : "Worse passer than before";
    else if (situation) label = situation.label;
    if (situation) detail = together(situation.who.filter(Boolean));
    if (trend) {
      label = `${trend.what} ${value > 0 ? "rising" : "falling"}`;
      const lately = stat(trend.lately), season = stat(trend.season);
      detail = lately && season && lately.value !== null && season.value !== null ? `${text(lately)} lately, ${text(season)} season` : `${formatStat(value, "spct")} against his season`;
    }
    const shown = signedPoints(points);
    return [{ key: def.key, label, detail, up: isUp(def.key, value), worth: points, points: shown, spoken: `${label}${detail ? `, ${detail}` : ""}: ${shown} points.` }];
  }).sort((a, b) => Math.abs(b.worth) - Math.abs(a.worth) || cmpId(a.key, b.key))
    .map(({ key, label, detail, up, points, spoken }) => ({ key, label, detail, up, points, spoken }));

  const groups = FUNDAMENTAL_GROUPS.map((name): BreakdownGroup => {
    const points = signedPoints(row.groups[name]), last = name === "Depends on";
    return {
      name, points, stats: last ? [] : stats(name), changes: last ? changes() : [],
      empty: !last ? "No games to judge yet." : Math.abs(row.groups[name]) < 0.25 ? "Small changes only." : "Several small things.",
    };
  });
  return {
    total: row.total, average: `An average ${row.pos} scores ${data.base[row.pos].toFixed(1)}.`,
    key: `Each mark is ${onePlayer[row.pos]} on a team in your league who should play this week.`,
    hasBoth: groups.some((g) => g.stats.some((x) => x.rank !== null && x.rank.before !== null)), groups,
  };
}
