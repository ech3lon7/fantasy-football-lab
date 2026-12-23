import { cmpId } from "../contracts";
import { formatStat, fundamentalsFor, type FundamentalsRow } from "../fundamentals";
import { slumpOf, slumpText } from "../slump";
import { formFor, mppgOf, signsFor, type CheckData } from "../start-check";
import type { Model } from "../valuation";

// The player card's "Things to know" list (approved start-check proposal, section 3.1).
export const LINE_POINTS = 0.3;
export const MAX_LINES = 6;

export interface KnowLine { key: string; tone: "good" | "bad"; title: string; detail: string; points: number | null }

const round1 = (x: number) => Math.round(x * 10) / 10;
const f1 = (x: number) => x.toFixed(1);
const pct = (x: number) => formatStat(x, "pct");

// Passes, carries or targets to expect this week, from his own games. An older file has no such number, so the line names none.
export function workload(volume: FundamentalsRow["volume"], up: boolean): string {
  const parts = ([["passes", "pass"], ["carries", "carry"], ["targets", "target"]] as const).flatMap(([many, one]) => {
    const n = volume?.[many];
    return n === undefined ? [] : [`${n} ${n === 1 ? one : many}`];
  });
  return parts.length ? `${up ? "About" : "Only about"} ${parts.join(" and ")} expected` : up ? "A big workload is expected" : "A small workload is expected";
}

type Phrase = (x: { value: number; team: string; pos: string; lately: string; volume: FundamentalsRow["volume"] }) => [good: string, bad: string];
const shareOf = (what: string): Phrase => ({ value, team, lately }) => [`${pct(value)} of ${team} ${what}${lately}`, `Only ${pct(value)} of ${what}${lately}`];
const perGame = (what: string): Phrase => ({ value }) => [`${f1(value)} ${what}`, `Only ${f1(value)} ${what}`];
const said = (good: string, bad: string): Phrase => () => [good, bad];

interface Measure {
  key: string;
  // Close relatives of the same measure: one line, with their points added.
  also?: string[];
  // The same share over his last three games. The line shows whichever period explains it best, and prefers key.
  recent?: string;
  // What the rank measures, or the per-game unit, when the title has no number.
  ranks?: string;
  unit?: string;
  say: Phrase;
}
const MEASURES: Measure[] = [
  { key: "car_pg", unit: "carries", say: said("Adds points with his legs", "Rarely runs") },
  { key: "snap_season", recent: "r_snap", also: ["t_snap"], say: ({ value, lately }) => [`On the field for ${pct(value)} of snaps${lately}`, `On the field for only ${pct(value)} of snaps${lately}`] },
  { key: "exp_att", also: ["r_att_pg", "att_pg"], say: ({ volume }) => [workload(volume, true), workload(volume, false)] },
  { key: "cshare", recent: "r_cshare", also: ["t_csh"], say: shareOf("carries") },
  { key: "tshare", recent: "r_tshare", also: ["t_tsh"], say: shareOf("targets") },
  { key: "airshare", say: shareOf("air yards") },
  { key: "tgt_pg", say: perGame("targets a game") },
  { key: "exp_opp", say: ({ volume }) => [workload(volume, true), workload(volume, false)] },
  { key: "ptd_pg", say: perGame("touchdown passes a game") },
  { key: "qb_rz_pg", unit: "throws", say: said("Throws often near the end zone", "Rarely throws near the end zone") },
  { key: "gl_car_pg", unit: "carries", say: said("Runs near the goal line", "Rarely runs near the goal line") },
  { key: "gl_share", say: shareOf("goal-line carries") },
  { key: "rz_car_pg", unit: "carries", say: said("Gets carries near the end zone", "Few carries near the end zone") },
  { key: "rz_tgt_pg", unit: "targets", say: said("Gets targets near the end zone", "Few targets near the end zone") },
  { key: "tdshare", say: shareOf("touchdowns") },
  { key: "rz_tgt_share", say: shareOf("red-zone targets") },
  { key: "ez_tgt_share", say: shareOf("end-zone targets") },
  { key: "qb_epa_att", ranks: "value per pass", say: said("Moves the ball when he throws", "Struggles to move the ball when he throws") },
  { key: "ypc", say: perGame("yards a carry") },
  { key: "epa_opp", ranks: "value per touch", say: said("Makes the most of his touches", "Does little with his touches") },
  { key: "nontd_per_opp", ranks: "points per touch, without touchdowns", say: ({ pos }) => (pos === "RB" ? ["Gains a lot per touch", "Gains little per touch"] : ["Gains a lot per target", "Gains little per target"]) },
  { key: "epa_tgt", ranks: "value per target", say: said("Makes the most of his targets", "Does little with his targets") },
  { key: "def_resid", say: said("Soft matchup", "Tough matchup") },
  { key: "implied", say: ({ value }) => [`His team should score about ${Math.round(value)}`, `His team should score only about ${Math.round(value)}`] },
  { key: "total", say: said("A high-scoring game is expected", "A low-scoring game is expected") },
  { key: "spread", say: ({ value }) => (value >= 0 ? [`Favored by ${f1(value)}`, `Favored by only ${f1(value)}`] : [`Underdog by only ${f1(-value)}`, `Underdog by ${f1(-value)}`]) },
  { key: "qb_delta_pts", say: said("Better passer than his team has had", "Worse passer than his team has had") },
  { key: "qfull", say: said("Questionable, full practice", "Questionable, full practice") },
];
const UNRANKED = ["def_resid", "implied", "total", "spread"];
// Their points also count the betting line, so a rank would not match the number in the title.
const WORKLOAD = ["exp_att", "exp_opp"];
// Shares this far apart count as a real difference between the season and his last three games.
const SHIFT = 0.05;

// Key teammates: the situation that names them and which way it should push.
const TEAMMATES: { key: string; situation: string; helps: boolean; detail: (share: string, names: string) => string }[] = [
  { key: "vac_tgt", situation: "tgt_out", helps: true, detail: (share) => `${share} of the targets are up for grabs` },
  { key: "vac_car", situation: "car_out", helps: true, detail: (share) => `${share} of the carries are up for grabs` },
  { key: "qb_out", situation: "qb_out", helps: false, detail: () => "His team's starting QB" },
  { key: "qb_back", situation: "qb_back", helps: true, detail: () => "His team's starting QB" },
  { key: "ol_out", situation: "ol_out", helps: false, detail: (_, names) => names },
];

export const TEAMS: Record<string, string> = {
  ARI: "Arizona's", ATL: "Atlanta's", BAL: "Baltimore's", BUF: "Buffalo's", CAR: "Carolina's", CHI: "Chicago's", CIN: "Cincinnati's", CLE: "Cleveland's",
  DAL: "Dallas's", DEN: "Denver's", DET: "Detroit's", GB: "Green Bay's", HOU: "Houston's", IND: "Indianapolis's", JAX: "Jacksonville's", KC: "Kansas City's",
  LA: "the Rams'", LAC: "the Chargers'", LV: "Las Vegas's", MIA: "Miami's", MIN: "Minnesota's", NE: "New England's", NO: "New Orleans's", NYG: "the Giants'",
  NYJ: "the Jets'", PHI: "Philadelphia's", PIT: "Pittsburgh's", SEA: "Seattle's", SF: "San Francisco's", TB: "Tampa Bay's", TEN: "Tennessee's", WAS: "Washington's",
};
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
export const together = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "");

// Signs first, strongest first; then his recent form; then what moves his fundamentals score by LINE_POINTS or more, biggest first. A stat is
// listed only when more of it helps, so a line never says that a good number hurts him.
export function thingsToKnow(m: Model, data: CheckData, id: string): KnowLine[] {
  const p = m.byId.get(id);
  if (!p) return [];
  const signs = signsFor(m, data, p);
  const lines: KnowLine[] = signs.map((s) => ({ key: s.key, tone: s.level === "good" ? "good" : "bad", title: s.title, detail: s.detail, points: s.points ?? null }));
  // The slump line says more than the nightly "Scoring is down" lines, so it takes their place.
  const slump = mppgOf(m, p).value === null ? null : slumpOf(m, p);
  if (slump) lines.push({ key: "slump", tone: "bad", title: "In a slump", detail: slumpText(slump), points: null });
  // "His hot streak may cool off" already says that his scoring is up.
  const form = formFor(data, p).filter((x) => !(slump && ["scoring_down", "long_slump"].includes(x.key))).filter((x) => x.key !== "scoring_up" || !signs.some((s) => s.key === "breakout"));
  lines.push(...form.map((x): KnowLine => ({ key: `form_${x.key}`, tone: x.tone, title: x.title, detail: x.detail, points: null })));
  const row = data.fundamentals ? fundamentalsFor(data.fundamentals, id) : null;
  if (!row || !data.fundamentals) return lines.slice(0, MAX_LINES);
  const defs = data.fundamentals.stats[row.pos] ?? [];
  const stat = (key: string) => {
    const i = defs.findIndex((d) => d.key === key), values = row.stats[i];
    return i < 0 || !values ? null : { def: defs[i], value: values[0], rank: values[1], points: values[2] };
  };
  const team = TEAMS[row.team] ?? "his team's";
  const found: KnowLine[] = [];
  for (const { key, also = [], recent, ranks, unit, say } of MEASURES) {
    const main = stat(key), last3 = recent ? stat(recent) : null;
    const points = round1([main, last3, ...also.map(stat)].reduce((sum, x) => sum + (x?.points ?? 0), 0)), up = points > 0;
    if (Math.abs(points) < LINE_POINTS) continue;
    // How far his last three games beat the season in the direction this line points.
    const shift = main?.value != null && last3?.value != null ? (last3.value - main.value) * (up ? 1 : -1) : 0;
    const latest = last3?.value != null && (main?.value == null || shift >= 0.02 || (key === "snap_season" && shift > -0.02));
    const lead = latest ? last3 : main;
    if (!lead || lead.value === null || lead.def.helps === false || (key === "qfull" && lead.value < 0.5)) continue;
    const slipping = key === "snap_season" && !up && shift >= SHIFT;
    // His form line already gives the same two snap shares.
    if (slipping && form.some((x) => x.detail.includes("of snaps"))) continue;
    const [good, bad] = slipping ? ["", "Snaps are slipping"] : say({ value: lead.value, team, pos: row.pos, lately: latest ? " lately" : "", volume: row.volume });
    const place = lead.rank === null || slipping || UNRANKED.includes(key) || WORKLOAD.includes(key) ? null : `${ordinal(lead.rank)} among ${row.pos}s${ranks ? ` in ${ranks}` : ""}`;
    const detail = [
      slipping ? `${pct(last3!.value!)} in his last 3 games, ${pct(main!.value!)} for the season` : null,
      !latest && shift <= -SHIFT ? `${pct(last3!.value!)} lately` : null,
      unit ? `${f1(lead.value)} ${unit} a game` : null,
      WORKLOAD.includes(key) ? "His points here also count the betting line" : null,
      key === "total" ? `${f1(lead.value)} total points in the betting line` : null,
      key === "implied" || key === "spread" ? "From the betting line" : null,
      key === "def_resid" ? `${row.opp} allows ${row.pos}s ${f1(Math.abs(lead.value))} points a game ${lead.value >= 0 ? "more" : "less"} than expected` : null,
      key === "qfull" ? "Players in this spot played 92% of the time" : null,
      place,
    ].filter(Boolean).join(", ");
    found.push({ key, tone: up ? "good" : "bad", title: up ? good : bad, detail, points });
  }
  for (const { key, situation, helps, detail } of TEAMMATES) {
    const s = stat(key), known = row.situations.find((x) => x.key === situation);
    const points = s ? round1(s.points) : 0;
    if (!s || !known || signs.some((x) => x.key === situation) || Math.abs(points) < LINE_POINTS || (points > 0) !== helps) continue;
    const names = known.who.filter(Boolean).map((x) => x.replace(/ \([^)]*\)$/, ""));
    if (!names.length) continue;
    const verb = known.label.includes("may return") ? "may return" : `${names.length > 1 ? "are" : "is"} ${situation === "qb_back" ? "back" : "out"}`;
    const title = situation === "ol_out" ? `${names.length} regular linemen are out` : `${together(names)} ${verb}`;
    found.push({ key, tone: helps ? "good" : "bad", title, detail: detail(formatStat(s.value, "pct"), together(names)), points });
  }
  found.sort((a, b) => Math.abs(b.points!) - Math.abs(a.points!) || cmpId(a.key, b.key));
  return [...lines, ...found].slice(0, MAX_LINES);
}
