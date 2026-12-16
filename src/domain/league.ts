import { leagueSchema, n, str, type Dataset, type League, type LeagueMatchup, type Row } from "./contracts";

// One raw Excel table: its rows, or the reason it could not be read. Null means the workbook has no such sheet.
export type LeagueTable = { rows: Row[]; utc: string | null } | { problem: string } | null;

export const MATCHUP_COLUMNS = [
  "Week", "Stage", "HomePoints", "AwayPoints", "DataStatus", "MatchupWeeks", "MatchupID",
  "HomeTeamID", "AwayTeamID", "HomeMatchupTotal", "AwayMatchupTotal", "SourceUTC",
];
export const SETTING_COLUMNS = ["Category", "Setting", "Value", "ESPNField", "DataStatus", "SourceUTC"];
const REQUIRED_SETTINGS = ["Number of playoff teams", "Playoff weeks", "Playoff round schedule", "Regular-season matchups"];
const STATUS: Record<string, LeagueMatchup["status"]> = {
  "Recorded week": "recorded",
  Provisional: "provisional",
  Scheduled: "scheduled",
  Bye: "bye",
  "Awaiting ESPN pairing": "awaiting",
};
const REGULAR = "Regular season";
const DAY = 86400000;
const teamId = (value: unknown) => (str(value) === "" ? null : str(value));

// Check every matchup row; the first problem rejects the whole sheet.
function parseMatchups(rows: Row[], teams: Set<string>): LeagueMatchup[] {
  const seen = new Set<string>();
  const groups = new Map<number, Row[]>();
  const parsed = rows.map((row): LeagueMatchup => {
    const week = n(row.Week),
      status = STATUS[str(row.DataStatus)],
      weeks = str(row.MatchupWeeks).split(",").map((part) => Number(part.trim())),
      matchupId = n(row.MatchupID),
      homeId = teamId(row.HomeTeamID),
      awayId = teamId(row.AwayTeamID);
    if (week === null || !Number.isInteger(week) || week < 1 || week > 18) throw Error("a week number is not valid");
    if (str(row.DataStatus) === "Score unavailable") throw Error(`week ${week} has a recorded game without points`);
    if (!status) throw Error(`week ${week} has an unknown status "${str(row.DataStatus).slice(0, 40)}"`);
    if (!weeks.every((w) => Number.isInteger(w) && w >= 1 && w <= 18) || !weeks.includes(week))
      throw Error(`week ${week} has invalid matchup weeks`);
    for (const id of [homeId, awayId]) {
      if (id === null) continue;
      if (!teams.has(id)) throw Error(`week ${week} has an unknown team ID ${id}`);
      if (seen.has(`${week}/${id}`)) throw Error(`team ID ${id} appears twice in week ${week}`);
      seen.add(`${week}/${id}`);
    }
    const two = status === "recorded" || status === "provisional" || status === "scheduled";
    if (two && (!homeId || !awayId)) throw Error(`week ${week} has a matchup without two teams`);
    if (status === "bye" && (homeId === null) === (awayId === null)) throw Error(`week ${week} has an invalid bye`);
    if (status !== "awaiting" && matchupId === null) throw Error(`week ${week} has a matchup without an ID`);
    if (status === "recorded" && (n(row.HomePoints) === null || n(row.AwayPoints) === null))
      throw Error(`week ${week} has a recorded game without points`);
    if (matchupId !== null) groups.set(matchupId, [...(groups.get(matchupId) ?? []), row]);
    return {
      week, stage: str(row.Stage), matchupId, weeks, homeId, awayId, status,
      homePoints: n(row.HomePoints), awayPoints: n(row.AwayPoints),
    };
  });
  // Each matchup keeps the same teams, and its weekly points add up to its total. ESPN's live total can run ahead of
  // the weekly points while games are being played, so a round with an unfinished week is not added up yet.
  const live = new Set(parsed.filter((m) => m.status === "provisional").map((m) => m.week));
  for (const [id, group] of groups) {
    const unfinished = group.some((row) => live.has(Number(row.Week)));
    for (const side of ["Home", "Away"] as const) {
      if (new Set(group.map((row) => teamId(row[`${side}TeamID`]))).size > 1) throw Error(`matchup ${id} changes teams between weeks`);
      if (unfinished) continue;
      const points = group.reduce((total, row) => total + (n(row[`${side}Points`]) ?? 0), 0);
      for (const row of group) {
        const total = n(row[`${side}MatchupTotal`]);
        if (total !== null && Math.abs(total - points) > 0.0101) throw Error(`matchup ${id} points do not add up to its total`);
      }
    }
  }
  // Unplayed games carry 0 in Excel. Points stay blank until the week is recorded; a bye follows the other games that week.
  const finished = new Set(parsed.filter((m) => m.status === "recorded").map((m) => m.week));
  for (const m of parsed) if (m.status === "provisional" || m.status === "scheduled") finished.delete(m.week);
  return parsed.map((m) =>
    m.status === "recorded" || (m.status === "bye" && finished.has(m.week)) ? m : { ...m, homePoints: null, awayPoints: null },
  );
}

function parseSettings(rows: Row[], season: number, teamCount: number): NonNullable<League["settings"]> {
  const value = (setting: string) => rows.find((row) => str(row.Setting) === setting)?.Value ?? null;
  if (n(value("Season")) !== season) throw Error(`its season is not ${season}`);
  if (n(value("Number of teams")) !== teamCount) throw Error(`its number of teams is not ${teamCount}`);
  for (const setting of REQUIRED_SETTINGS) if (str(value(setting)) === "") throw Error(`"${setting}" is missing`);
  return rows
    .filter((row) => str(row.Setting) !== "League ID")
    .map((row) => ({
      category: str(row.Category), setting: str(row.Setting), value: row.Value ?? null,
      status: str(row.DataStatus), field: str(row.ESPNField),
    }));
}

// A value outside the stored limits skips the sheet here, so it can never fail the whole dataset later.
const checked = <T,>(schema: { safeParse: (value: unknown) => { success: boolean } }, data: T): T => {
  if (!schema.safeParse(data).success) throw Error("a value is not valid");
  return data;
};
const stamp = (utc: string) => `${utc.slice(0, 16).replace("T", " ")} UTC`;

// Build the optional league section. A bad sheet becomes a warning and never blocks the workbook.
export function parseLeague(
  matchups: LeagueTable, settings: LeagueTable, tables: Dataset["tables"], sourceUTC: string | null,
): League | undefined {
  if (!matchups && !settings) return undefined;
  const context = tables.ModelContext[0],
    teams = new Set(tables.ModelTeams.map((row) => str(row.TeamID)));
  const warnings: string[] = [];
  const read = <T,>(name: string, table: LeagueTable, max: number, parse: (rows: Row[]) => T) => {
    if (!table) return { data: null, utc: null };
    try {
      if ("problem" in table) throw Error(table.problem);
      const rows = table.rows.filter((row) => Object.values(row).some((value) => str(value) !== ""));
      if (!rows.length) throw Error("it has no rows");
      if (rows.length > max) throw Error(`it has more than ${max} rows`);
      const data = parse(rows);
      if (table.utc && sourceUTC && Math.abs(Date.parse(table.utc) - Date.parse(sourceUTC)) > DAY)
        warnings.push(`${name} was refreshed ${stamp(table.utc)}, but the player data ${stamp(sourceUTC)}.`);
      return { data, utc: table.utc };
    } catch (error) {
      warnings.push(`${name} not imported: ${error instanceof Error ? error.message : "it could not be read"}. Everything else was imported.`);
      return { data: null, utc: null };
    }
  };
  const m = read("Matchups", matchups, 1000, (rows) => checked(leagueSchema.shape.matchups, parseMatchups(rows, teams))),
    s = read("League_Settings", settings, 200, (rows) =>
      checked(leagueSchema.shape.settings, parseSettings(rows, Number(context?.Season), tables.ModelTeams.length)));
  return { matchups: m.data, matchupsUTC: m.utc, settings: s.data, settingsUTC: s.utc, warnings };
}

// One line for the import review, or null when neither sheet was usable.
export function leagueSummary(league: League): string | null {
  const parts: string[] = [];
  if (league.matchups) {
    const weeks = league.matchups.map((m) => m.week),
      count = new Set(league.matchups.map((m) => m.matchupId).filter((id) => id !== null)).size;
    parts.push(`${count} matchups, weeks ${Math.min(...weeks)}–${Math.max(...weeks)}`);
  }
  if (league.settings) parts.push(`${league.settings.length} settings`);
  return parts.length ? `League sheets: ${parts.join(" · ")}` : null;
}

// Regular-season record from recorded games only; byes and playoff games never count.
export function leagueRecord(matchups: LeagueMatchup[], team: string) {
  const record = { wins: 0, losses: 0, ties: 0 };
  for (const m of matchups) {
    if (m.stage !== REGULAR || m.status !== "recorded" || (m.homeId !== team && m.awayId !== team)) continue;
    const mine = m.homeId === team ? m.homePoints! : m.awayPoints!,
      theirs = m.homeId === team ? m.awayPoints! : m.homePoints!;
    if (mine > theirs) record.wins++;
    else if (mine < theirs) record.losses++;
    else record.ties++;
  }
  return record;
}

const teamLabel = (d: Dataset, id: string | null) =>
  id === null ? "—" : str(d.tables.ModelTeams.find((row) => str(row.TeamID) === id)?.TeamName).trim() || id;
const span = (weeks: number[]) => (weeks.length > 1 ? `weeks ${weeks[0]}–${weeks.at(-1)}` : `week ${weeks[0]}`);

// The This week line: opponent, two-week round score so far and record. Null hides the line.
export function leagueWeekLine(d: Dataset, team: string, week: number): string | null {
  const matchups = d.league?.matchups;
  if (!matchups) return null;
  const now = matchups.filter((m) => m.week === week),
    mine = now.find((m) => m.homeId === team || m.awayId === team);
  if (!mine && !now.some((m) => m.status === "awaiting")) return null;
  const r = leagueRecord(matchups, team),
    record = `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ""}`;
  if (mine?.status === "bye") return `Bye ${mine.weeks.length > 1 ? `in ${span(mine.weeks)}` : "this week"} · ${record}`;
  const opponent = mine ? (mine.homeId === team ? mine.awayId : mine.homeId) : null;
  if (!mine || opponent === null) return `Opponent not decided yet · ${record}`;
  const parts = [`vs ${teamLabel(d, opponent)}`];
  if (mine.stage !== REGULAR) parts.push(`${mine.stage}, ${span(mine.weeks)}`);
  const played = mine.weeks.length > 1 ? matchups.filter((m) => m.matchupId === mine.matchupId && m.status === "recorded") : [];
  if (played.length) {
    const total = (id: string) =>
      Math.round(played.reduce((points, m) => points + (m.homeId === id ? m.homePoints! : m.awayPoints!), 0) * 100) / 100;
    const a = total(team), b = total(opponent),
      digits = a !== b && a.toFixed(1) === b.toFixed(1) ? 2 : 1;
    parts.push(`${a > b ? "Ahead" : a < b ? "Behind" : "Tied"} ${a.toFixed(digits)}–${b.toFixed(digits)} after week ${Math.max(...played.map((m) => m.week))}`);
  }
  return [...parts, record].join(" · ");
}

// Rows for the Audits table: team names instead of IDs, and blank points shown as missing.
export function leagueMatchupRows(d: Dataset) {
  return (d.league?.matchups ?? []).map((m) => ({
    Week: m.week, Stage: m.stage, Home: m.status === "bye" && m.homeId === null ? "Bye" : teamLabel(d, m.homeId), HomePoints: m.homePoints,
    Away: m.status === "bye" && m.awayId === null ? "Bye" : teamLabel(d, m.awayId), AwayPoints: m.awayPoints,
    Status: m.status, MatchupWeeks: m.weeks.join(", "),
  }));
}
