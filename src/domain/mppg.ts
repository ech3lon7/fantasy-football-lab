import { lineMatchup, LINES_WEIGHT, formatLinesTime } from "./betting-lines";
import { num, str } from "./contracts";
import type { Model, Player } from "./valuation";
import { nextRefreshDefaults } from "./next-refresh";
import { mppgRange, type MppgRange } from "./mppg-range";
import { computeDefenseStats, type DefensePositionStat } from "./matchups";
import { FORECAST_POSITIONS, FORECAST_SHARE, type ForecastEntry } from "./weekly-forecast";
import { AVAILABILITY_QUESTIONABLE_DNP, availabilityExplanation, playerAvailability, type PlayerAvailability } from "./availability";

export const MPPG_EARLY_GAMES = 3;
export const MPPG_EARLY_RELIABILITY = 0.5;
export const MPPG_CAP = 0.5;
export const MPPG_METHOD_NOTE = "MPPG is this week's starter forecast. It starts from a mix of your Expected PPG and ESPN's weekly projection (the mix depends on position) and trims part of any hot streak more than 2 points above the season average. It then adjusts for the betting lines: how many points the sportsbooks expect the player's team to score compared with the week's average (for defences, how many their opponent is expected to score, reversed), counted at half strength and limited to 50% either way. If ESPN projects 0, MPPG is 0. Normal: half of weeks. Bad / great: 1 in 10 below / above. It exists only for the imported week and only picks weekly starters; trades and grades use Expected PPG. Players listed Out or Doubtful on the NFL injury report, or on a reserve list, have no MPPG; Questionable players who did not practise count at 25%. Injury reports and rosters update nightly. Betting lines, schedules, injury reports and rosters: nflverse (CC-BY 4.0).";

export const MPPG_FORECAST_NOTE = "MPPG is this week's starter forecast. For RB, WR and TE it is 30% the nightly forecast and 70% ESPN's weekly projection; for QB, half of each. The nightly forecast already counts scoring history, usage, depth-chart moves and betting lines. A player without both numbers uses the old formula and is marked Old formula. Kickers and defences always use the old formula: ESPN's projection, mixed with Expected PPG for defences, adjusted for the betting lines. If ESPN projects 0, MPPG is 0. Normal: half of weeks. Bad / great: 1 in 10 below / above. It exists only for the imported week and only picks weekly starters; trades and grades use Expected PPG. Players listed Out or Doubtful on the NFL injury report, or on a reserve list, have no MPPG; Questionable players who did not practise count at 25%. Forecasts, injury reports and rosters update nightly. Lab → Settings can switch back to the old formula. Betting lines, schedules, injury reports and rosters: nflverse (CC-BY 4.0).";
// The explanation that matches the formula in use.
export const mppgMethodNote = (m: Model) => (m.availability?.forecast ? MPPG_FORECAST_NOTE : MPPG_METHOD_NOTE);

// The position mix and hot-streak fade are unchanged; betting lines provide the matchup.
export const MPPG_ESPN_SHARE: Record<string, number> = { QB: 0.75, RB: 0.45, WR: 0.55, TE: 0, K: 1, "D/ST": 0.6 };
export const MPPG_EFFECT_CAP = 0.5;
export const MPPG_STREAK_THRESHOLD = 2;
export const MPPG_STREAK_FADE = 0.55;

export interface MppgResult {
  range: MppgRange | null;
  value: number | null; spread: number | null; floor: number | null; ceiling: number | null;
  eppg: number | null; source: "matchup" | "eppg-only" | "unavailable";
  reason: string; importedAt: string | null; buildLine: string;
  // Informational defence matchup after early-game halving and the 50% cap.
  matchupPct: number | null; rawMatchupPct: number | null; opponent: string | null;
  defenseGames: number | null; capped: boolean;
  espnWeekly: number | null;
  // The share of the base taken from ESPN's weekly projection (0 when ESPN has none).
  espnShare: number;
  // How much of a hot streak is taken off the base (never below 0).
  streakFade: number;
  // EPPG and ESPN mixed, minus the streak fade, before the matchup; unrounded.
  base: number;
  lineTeam: string | null; lineImplied: number | null; lineAverage: number | null; linePct: number | null; linesUTC: string | null;
  scoringLevel: number;
  // The applied betting-line effect; null when lines are unavailable.
  matchupEffect: number | null;
  // True when the weighted effect was limited to ±MPPG_EFFECT_CAP.
  effectCapped: boolean;
  // Retired flags retained for consumers.
  matchupUnweighted: boolean;
  matchupIgnored: boolean;
  espnZero: boolean;
  availability: (PlayerAvailability & { factor: number }) | null;
  // Present only while the new weekly number is in use: its parts, or null when this player fell back to the old formula.
  forecast?: { entry: ForecastEntry; oldValue: number } | null;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

// Not on an NFL team: the workbook lists his team as FA until an import shows a new one (approved unavailable-players proposal).
export const NO_TEAM = "Not on an NFL team";
export const hasNoTeam = (p: Pick<Player, "nfl">) => (p.nfl ?? "").trim().toUpperCase() === "FA";

// Compute the starter forecast with betting-line matchups.
export function calculateMppg(m: Model, p: Player, targetWeek = m.current, defenseStats?: Map<string, DefensePositionStat>): MppgResult {
  const eppg = p.blendedExpected ?? null;
  const importedAt = m.dataset.sourceUTC ?? null;
  const espn = p.weekly ?? null;
  const empty = (reason: string): MppgResult => ({ range: null, value: null, spread: null, floor: null, ceiling: null, eppg, source: "unavailable", reason, importedAt, buildLine: "", matchupPct: null, rawMatchupPct: null, opponent: null, defenseGames: null, capped: false,
    lineTeam: null, lineImplied: null, lineAverage: null, linePct: null, linesUTC: null,
    espnWeekly: espn, espnShare: 0, streakFade: 0, base: 0, scoringLevel: 0, matchupEffect: null, effectCapped: false, matchupUnweighted: false, matchupIgnored: false, espnZero: false, availability: null });
  if (targetWeek !== m.current) return empty(`MPPG is available only for the imported week (Week ${m.current})`);
  if (hasNoTeam(p)) return empty(NO_TEAM);
  const scheduled = m.dataset.tables.ModelSchedule.find((r) => (str(r.ProTeamID) === p.nflId || str(r.NFLTeam) === p.nfl) && num(r.Week) === targetWeek);
  if (p.bye === targetWeek || (scheduled && (num(scheduled.HasGame) === 0 || num(scheduled.ByeWeek) === 1))) return empty("Bye week");
  if (p.out || p.slot === 21 || ["OUT", "INJURY_RESERVE", "IR", "SUSPENSION", "SUSPENDED", "SSPD", "SUSP"].includes((p.injury || "").toUpperCase())) return empty("Out");
  if (eppg === null || !Number.isFinite(eppg)) return empty("No Expected PPG");
  const available = playerAvailability(m, p);
  const factor = available?.status === "Out" || available?.status === "Doubtful" || available?.status === "IR" ? 0
    : available?.status === "Questionable" && available.dnp ? AVAILABILITY_QUESTIONABLE_DNP : 1;
  const availability = available ? { ...available, factor } : null;
  if (available && factor === 0) {
    const result = { ...empty(availabilityExplanation(available)), availability };
    if (available.teamNow) result.buildLine += ` · Now with ${available.teamNow} (nflverse roster)`;
    return result;
  }
  const opponent = scheduled ? str(scheduled.Opponent || scheduled.OpponentID || "") : "";
  const stat = opponent ? (defenseStats ?? computeDefenseStats(m)).get(`${opponent}/${p.pos}`) : undefined;
  const usable = !!stat && stat.gamesPlayed > 0 && Number.isFinite(stat.allowedPerGameRaw) && Number.isFinite(stat.leagueAverageRaw) && stat.leagueAverageRaw > 0;
  const raw = usable ? stat.allowedPerGameRaw / stat.leagueAverageRaw - 1 : null;
  const reliability = usable && stat.gamesPlayed <= MPPG_EARLY_GAMES ? MPPG_EARLY_RELIABILITY : 1;
  const adjusted = raw === null ? 0 : raw * reliability;
  const applied = Math.max(-MPPG_CAP, Math.min(MPPG_CAP, adjusted));
  const capped = Math.abs(adjusted) > MPPG_CAP;

  // Design T. The ESPN share, the hot-streak fade and the base.
  const espnZero = espn === 0;
  const share = espn === null ? 0 : (MPPG_ESPN_SHARE[p.pos] ?? 0);
  const fade = p.recent == null || p.actual == null ? 0 : MPPG_STREAK_FADE * Math.max(0, p.recent - p.actual - MPPG_STREAK_THRESHOLD);
  const base = (1 - share) * eppg + share * (espn ?? 0) - fade;
  const line = lineMatchup(m.lines, targetWeek, p.nfl, p.pos);
  const weighted = line ? LINES_WEIGHT * line.pct : null;
  const effectCapped = weighted !== null && Math.abs(weighted) > MPPG_EFFECT_CAP;
  const effect = weighted === null ? null : espnZero ? 0 : Math.max(-MPPG_EFFECT_CAP, Math.min(MPPG_EFFECT_CAP, weighted));
  let value = espnZero ? 0 : Math.max(0, round1(base * (1 + (effect ?? 0))));
  if (factor === AVAILABILITY_QUESTIONABLE_DNP) value = Math.max(0, round1(value * AVAILABILITY_QUESTIONABLE_DNP));
  // The new weekly number: the nightly forecast and ESPN, weighted by position. A projection of 0 stays 0; a missing source keeps the old formula.
  const nightly = m.availability?.week === targetWeek ? m.availability.forecast : undefined;
  const entry = espn === null ? undefined : nightly?.entries[p.id];
  const forecast = !nightly || espnZero || !FORECAST_POSITIONS.includes(p.pos) ? undefined : entry ? { entry, oldValue: value } : null;
  const ours = FORECAST_SHARE[p.pos] ?? 0;
  if (forecast) value = Math.max(0, round1(factor * (ours * forecast.entry.model + (1 - ours) * espn!)));

  const refresh = nextRefreshDefaults(m, p);
  const spread = refresh.spread === null ? null : round1(refresh.spread);
  const floor = spread === null ? null : Math.max(0, round1(value - spread));
  const ceiling = spread === null ? null : round1(value + spread);

  // The explanation, in parts joined with " · ".
  let buildLine: string;
  if (espnZero) buildLine = "ESPN projects 0 this week";
  else if (forecast) buildLine = `${Math.round(ours * 100)}% forecast ${forecast.entry.model.toFixed(1)} + ${Math.round((1 - ours) * 100)}% ESPN ${espn!.toFixed(1)}`;
  else {
    const sharePct = Math.round(share * 100);
    let basePart = `Base ${base.toFixed(1)} = `;
    if (share === 0) basePart += `EPPG ${eppg.toFixed(1)}${espn === null ? " (no ESPN projection)" : ""}`;
    else if (share === 1) basePart += `ESPN ${(espn ?? 0).toFixed(1)}`;
    else basePart += `${100 - sharePct}% EPPG ${eppg.toFixed(1)} + ${sharePct}% ESPN ${(espn ?? 0).toFixed(1)}`;
    if (fade > 0) basePart += ` − hot streak ${fade.toFixed(1)}`;
    const matchupPart = line
      ? `× (1 ${(effect ?? 0) < 0 ? "−" : "+"} ${Math.round(Math.abs(effect ?? 0) * 100)}%${effectCapped ? ", limited" : ""}) · ${p.pos === "D/ST" ? "opponent " : ""}${line.team} expected ${line.implied.toFixed(1)} pts vs ${line.average.toFixed(1)} average (lines as of ${formatLinesTime(m.lines!.fetchedUTC)})`
      : "betting lines unavailable";
    buildLine = `${basePart} · ${matchupPart}`;
  }
  if (available?.status === "Questionable") buildLine += ` · ${availabilityExplanation(available)}`;
  if (available?.teamNow) buildLine += ` · Now with ${available.teamNow} (nflverse roster)`;
  const range = mppgRange(m, p.pos, value);
  if (range && value > 0) buildLine += range.group === "level"
    ? ` · Range from ${range.games} games by ${p.pos}${p.pos === "D/ST" ? "" : "s"} at this forecast level this season`
    : ` · Range from ${range.games} ${p.pos} games this season`;
  const result: MppgResult = { range, value, spread, floor, ceiling, eppg, source: line ? "matchup" : "eppg-only", reason: line ? "" : "Betting lines unavailable", importedAt, buildLine, availability, matchupPct: usable ? applied : null, rawMatchupPct: raw, opponent: opponent || null, defenseGames: usable ? stat!.gamesPlayed : null, capped,
    espnWeekly: espn, espnShare: share, streakFade: fade, base, lineTeam: line?.team ?? null, lineImplied: line?.implied ?? null, lineAverage: line?.average ?? null, linePct: line?.pct ?? null, linesUTC: m.lines?.fetchedUTC ?? null, scoringLevel: 1, matchupEffect: effect, effectCapped, matchupUnweighted: false, matchupIgnored: false, espnZero };
  return forecast === undefined ? result : { ...result, forecast };
}
