import type { NflverseData } from "../../storage/nflverse-data";
import { FUNDAMENTAL_GROUPS } from "../../storage/nflverse-data";
import { cmpId } from "../contracts";
import { formatStat, signedPoints, type FundamentalGroup, type FundamentalsRow } from "../fundamentals";
import { ordinal, TEAMS, together, workload } from "./things-to-know";

// The Numbers tab's "Fundamentals this week": six tiles and the stats behind each (approved long-slump proposal, section 3).
type Data = NonNullable<NflverseData["fundamentals"]>;
export type TileWord = "Big plus" | "Plus" | "Even" | "Minus" | "Big minus";
export interface BreakdownLine {
  key: string; label: string;
  // The number beside the label; empty when the line has none.
  value: string;
  rank: string | null;
  points: string;
  // Where he ranks at his position, 0 worst to 1 best. Season is null when the line has one number only.
  season: number | null; now: number | null;
  // Depends on: what changed, in words.
  detail: string;
}
export interface BreakdownTile { name: FundamentalGroup; word: TileWord; points: string; reason: string; note: boolean; lines: BreakdownLine[] }
export interface Breakdown { pos: FundamentalsRow["pos"]; total: number | null; average: number; tiles: BreakdownTile[] }

interface RowDef { key: string; label: string; recent?: string; unit?: string }
const ROWS: RowDef[] = [
  { key: "att_pg", recent: "r_att_pg", label: "Passes a game" },
  { key: "car_pg", label: "Carries a game" },
  { key: "snap_season", recent: "r_snap", label: "Snaps" },
  { key: "cshare", recent: "r_cshare", label: "Share of carries" },
  { key: "tshare", recent: "r_tshare", label: "Share of targets" },
  { key: "airshare", label: "Share of air yards" },
  { key: "tgt_pg", label: "Targets a game" },
  { key: "exp_att", label: "Workload with the betting line" },
  { key: "exp_opp", label: "Workload with the betting line" },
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
  { key: "nontd_per_opp", label: "Points without touchdowns" },
  { key: "def_resid", label: "", unit: " points" },
  { key: "implied", label: "Team points expected" },
  { key: "total", label: "Game total" },
  { key: "spread", label: "Point spread" },
];
// Their points and rank also count the betting line, so a number here would not match the passes, carries or targets expected.
const WORKLOAD = ["exp_att", "exp_opp"];

// A tile's reason when a stat helps him and when it hurts him.
type Say = (value: string, team: string, lately: string) => [good: string, bad: string];
const share = (what: string): Say => (value, team, lately) => [`${value} of ${team} ${what}${lately}`, `Only ${value} of ${what}${lately}`];
const perGame = (what: string): Say => (value) => [`${value} ${what}`, `Only ${value} ${what}`];
const said = (good: string, bad: string): Say => () => [good, bad];
const REASONS: Record<string, Say> = {
  snap_season: (value, _, lately) => [`On the field for ${value} of snaps${lately}`, `Only ${value} of snaps${lately}`],
  r_snap: (value) => [`On the field for ${value} of snaps`, `Only ${value} of snaps`],
  cshare: share("carries"), tshare: share("targets"), airshare: share("air yards"), gl_share: share("goal-line carries"), tdshare: share("touchdowns"),
  rz_tgt_share: share("red-zone targets"), ez_tgt_share: share("end-zone targets"),
  tgt_pg: perGame("targets a game"), ptd_pg: perGame("touchdown passes a game"), ypc: perGame("yards a carry"),
  att_pg: said("Throws a lot", "Rarely throws"),
  car_pg: said("Adds points with his legs", "Rarely runs"),
  gl_car_pg: said("Runs near the goal line", "Rarely runs near the goal line"),
  qb_rz_pg: said("Throws often near the end zone", "Rarely throws near the end zone"),
  rz_car_pg: said("Gets carries near the end zone", "Few carries near the end zone"),
  rz_tgt_pg: said("Gets targets near the end zone", "Few targets near the end zone"),
  qb_epa_att: said("Moves the ball when he throws", "Struggles to move the ball"),
  epa_opp: said("Makes the most of his touches", "Does little with his touches"),
  epa_tgt: said("Makes the most of his targets", "Does little with his targets"),
  nontd_per_opp: said("Gains a lot per chance", "Gains little per chance"),
};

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

// Whether a change naturally helps him. A change explains a tile only when its points agree.
function helpsBy(key: string, up: boolean, pos: string): boolean {
  switch (key) {
    case "is_starter": case "t_snap": case "t_csh": case "t_tsh": case "qb_delta_pts": return up;
    case "vac_tgt": case "qb_back": return pos !== "QB";
    case "vac_car": return pos === "RB";
    case "qb_out": return pos === "QB";
    default: return false;
  }
}

const rounded = (points: number) => Number(signedPoints(points).replace("−", "-"));
export function tileWord(points: number): TileWord {
  const x = rounded(points);
  return x >= 1.5 ? "Big plus" : x >= 0.3 ? "Plus" : x > -0.3 ? "Even" : x > -1.5 ? "Minus" : "Big minus";
}

interface Found extends BreakdownLine { worth: number }
interface Ranked extends Found { helps: boolean; reason: { value: string; lately: string } | null }
interface Change extends Found { explains: boolean }

export function breakdown(data: Data, row: FundamentalsRow): Breakdown {
  const defs = data.stats[row.pos] ?? [];
  const stat = (key: string | undefined) => {
    const i = key ? defs.findIndex((d) => d.key === key) : -1, values = row.stats[i];
    return i < 0 || !values ? null : { def: defs[i], value: values[0], rank: values[1], points: values[2] };
  };
  const ranked = (key: string) => {
    const i = defs.findIndex((d) => d.key === key);
    return data.rows.filter((r) => r.pos === row.pos && r.stats[i]?.[1] != null).length;
  };
  type Stat = NonNullable<ReturnType<typeof stat>>;
  const place = (s: Stat) => (s.rank === null ? null : 1 - (s.rank - 1) / Math.max(1, ranked(s.def.key) - 1));
  const text = (s: Stat | null) => (s && s.value !== null ? formatStat(s.value, s.def.format) : null);

  const statLines = (group: FundamentalGroup): Ranked[] => ROWS.flatMap((def) => {
    const main = stat(def.key), last3 = stat(def.recent), first = main ?? last3, now = last3 ?? main;
    if (!first || !now || first.def.group !== group) return [];
    const two = main !== null && last3 !== null, worth = (main?.points ?? 0) + (last3?.points ?? 0);
    const unit = def.key === "nontd_per_opp" ? (row.pos === "RB" ? " a touch" : " a target") : def.unit ?? "", shown = text(now);
    // The reason names the season unless his last three games explain the points better, as in Things to know.
    const shift = two && main.value !== null && last3.value !== null ? (last3.value - main.value) * (worth > 0 ? 1 : -1) : null;
    const latest = two && last3.value !== null && (main.value === null || (shift !== null && (shift >= 0.02 || (def.key === "snap_season" && shift > -0.02))));
    const value = text(latest ? last3 : first);
    return [{
      key: main ? def.key : def.recent!, label: def.key === "def_resid" ? `${row.opp} against ${row.pos}s` : def.label, worth, points: signedPoints(worth), detail: "",
      value: WORKLOAD.includes(def.key) ? "" : shown === null ? "No games to judge yet" : `${shown}${unit}${two ? `, season ${text(main) ?? "—"}` : ""}`,
      rank: now.rank === null ? null : ordinal(now.rank), season: two ? place(main) : null, now: place(now),
      helps: first.def.helps !== false, reason: value === null ? null : { value, lately: latest ? " lately" : "" },
    }];
  });

  const changes = (): Change[] => {
    const lines = defs.flatMap((def, i): Change[] => {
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
        const lately = text(stat(trend.lately)), season = text(stat(trend.season));
        detail = lately && season ? `${lately} lately, ${season} season` : `${formatStat(value, "spct")} against his season`;
      }
      return [{ key: def.key, label, value: "", rank: null, worth: points, points: signedPoints(points), season: null, now: null, detail, explains: helpsBy(def.key, value > 0, row.pos) === points > 0 }];
    });
    lines.sort((a, b) => Math.abs(b.worth) - Math.abs(a.worth) || cmpId(a.key, b.key));
    const rest = Math.round((row.groups["Depends on"] - lines.reduce((sum, x) => sum + x.worth, 0)) * 1e6) / 1e6;
    if (Math.abs(rest) >= MIN_POINTS)
      lines.push({ key: "rest", label: "Everything else", value: "", rank: null, worth: rest, points: signedPoints(rest), season: null, now: null, detail: `Against the average ${row.pos}`, explains: false });
    return lines;
  };

  const tiles = FUNDAMENTAL_GROUPS.map((name): BreakdownTile => {
    const points = row.groups[name], word = tileWord(points), up = points >= 0, agrees = (x: Found) => (up ? x.worth > 0 : x.worth < 0);
    let reason: string, note = false, lines: Found[];
    if (name === "Depends on") {
      const found = changes();
      lines = found;
      reason = found.find((x) => x.explains && agrees(x))?.label ?? (word === "Even" ? "Small changes only" : "Several small things");
    } else {
      const found = statLines(name);
      lines = found;
      note = found.some((x) => !x.helps && Math.abs(x.worth) >= MIN_POINTS);
      const known = found.filter((x) => x.reason).sort((a, b) => Math.abs(b.worth) - Math.abs(a.worth));
      const best = known.find((x) => x.helps && agrees(x));
      const defense = stat("def_resid")?.value, team = stat("implied")?.value;
      if (name === "Matchup" && defense != null) reason = `${row.opp} allows ${row.pos}s ${Math.abs(defense).toFixed(1)} ${defense >= 0 ? "more" : "fewer"} points than expected`;
      else if (name === "Game" && team != null) reason = `His team should score about ${Math.round(team)}`;
      else if (word === "Even") reason = known.length ? `${known[0].label}: ${known[0].rank}` : "No games to judge yet";
      else if (!best) reason = "Several small things";
      else if (WORKLOAD.includes(best.key)) reason = workload(row.volume, up);
      else reason = REASONS[best.key](best.reason!.value, TEAMS[row.team] ?? "his team's", best.reason!.lately)[up ? 0 : 1];
    }
    return { name, word, points: signedPoints(points), reason, note, lines: lines.map(({ key, label, value, rank, points: p, season, now, detail }) => ({ key, label, value, rank, points: p, season, now, detail })) };
  });
  return { pos: row.pos, total: row.total, average: data.base[row.pos], tiles };
}
