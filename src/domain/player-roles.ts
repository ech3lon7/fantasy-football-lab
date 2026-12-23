import type { NflverseData } from "../storage/nflverse-data";
import { playerAvailability, teamCode } from "./availability";
import { cmpId, num } from "./contracts";
import type { Model, Player } from "./valuation";

// Each player's job on his NFL team (approved position-status proposal). It labels and advises only: MPPG, grades and Optimize ignore it.
export const ROLE_GAMES = 4;
export const SPLIT_SHARE = 0.3;
// With shares closer than this in the games both played, the depth chart says who is first.
export const CLOSE_SHARE = 0.15;
const LAST_USEFUL_WR = 3;

const POSITIONS = ["RB", "WR", "TE"];
export interface PlayerRole {
  // RB, RB 1, RB 2, RB backup, TE 1, TE 2, TE backup, WR 1, WR 2 and so on.
  label: string;
  pos: string;
  nfl: string;
  // 1 for the team's first player at the position.
  order: number;
  // The team splits the work between its first two backs or tight ends.
  split: boolean;
  // His part of the team's carries and targets at his position.
  share: number;
  // Set when the share counts only the games this teammate played too.
  when: string | null;
  // A teammate who is out and would be listed ahead of him.
  without: string | null;
}
export type PlayerRoles = ReadonlyMap<string, PlayerRole>;

// Out this week by the workbook, the injury report or a reserve list. A fantasy IR spot alone does not count.
export function ruledOut(m: Model, p: Player): boolean {
  const status = playerAvailability(m, p)?.status;
  return p.out || status === "Out" || status === "Doubtful" || status === "IR";
}

interface Worker { p: Player; games: Map<number, number>; share: number }

// Null when the nightly usage can't be used, so screens show plain positions and give no role advice.
export function playerRoles(data: NflverseData | null, m: Model): PlayerRoles | null {
  if (!data?.players || !data.usage || data.manifest.season !== num(m.dataset.tables.ModelContext[0]?.Season)) return null;
  const usage = data.usage.filter((u) => u.week < m.current);
  if (!usage.length) return null;
  const idOf = new Map<string, string>(), posOf = new Map<string, string>();
  for (const x of data.players) if (x.gsis) { idOf.set(x.gsis, x.espn); posOf.set(x.gsis, x.pos); }
  const weeks = new Map<string, Set<number>>();
  for (const u of usage) {
    const team = teamCode(u.team);
    weeks.set(team, (weeks.get(team) ?? new Set()).add(u.week));
  }
  const recent = new Map([...weeks].map(([team, all]) => [team, new Set([...all].sort((a, b) => b - a).slice(0, ROLE_GAMES))]));
  // Work at each position by team and week, and each player's own work for each team.
  const total = new Map<string, number>(), own = new Map<string, Map<number, number>>();
  for (const u of usage) {
    const team = teamCode(u.team);
    if (!u.gsis || !recent.get(team)!.has(u.week)) continue;
    const id = idOf.get(u.gsis), pos = (id && m.byId.get(id)?.pos) || posOf.get(u.gsis), work = (u.carries ?? 0) + (u.targets ?? 0);
    const key = `${team}/${pos}/${u.week}`;
    total.set(key, (total.get(key) ?? 0) + work);
    if (!id) continue;
    const mine = own.get(`${team}/${id}`) ?? new Map<number, number>();
    own.set(`${team}/${id}`, mine.set(u.week, (mine.get(u.week) ?? 0) + work));
  }
  const rank = new Map((data.depth?.rows ?? []).flatMap((r) => (r.espn ? [[`${teamCode(r.team)}/${r.espn}`, r.rank] as const] : [])));
  const groups = new Map<string, Worker[]>(), missing = new Map<string, Worker[]>();
  const partOf = (p: Player, played: Iterable<number>, games: Map<number, number>) => {
    let work = 0, all = 0;
    for (const week of played) { work += games.get(week) ?? 0; all += total.get(`${teamCode(p.nfl)}/${p.pos}/${week}`) ?? 0; }
    return all ? work / all : 0;
  };
  for (const p of m.players) {
    const games = POSITIONS.includes(p.pos) ? own.get(`${teamCode(p.nfl)}/${p.id}`) : undefined;
    if (!games) continue;
    const into = ruledOut(m, p) ? missing : groups, key = `${teamCode(p.nfl)}/${p.pos}`;
    into.set(key, [...(into.get(key) ?? []), { p, games, share: partOf(p, games.keys(), games) }]);
  }
  const roles = new Map<string, PlayerRole>();
  for (const [key, list] of groups) {
    const chart = (w: Worker) => rank.get(`${teamCode(w.p.nfl)}/${w.p.id}`) ?? Infinity;
    list.sort((a, b) => b.share - a.share || chart(a) - chart(b) || cmpId(a.p.id, b.p.id));
    const together = () => {
      const both = list.length > 1 ? [...list[1].games.keys()].filter((week) => list[0].games.has(week)) : [];
      return both.length ? { first: partOf(list[0].p, both, list[0].games), second: partOf(list[1].p, both, list[1].games), games: both.length } : null;
    };
    let shared = together();
    if (shared && chart(list[1]) < chart(list[0]) && shared.first - shared.second < CLOSE_SHARE) {
      [list[0], list[1]] = [list[1], list[0]];
      shared = together();
    }
    const split = list.length > 1 && list[0].p.pos !== "WR" && (shared?.second ?? list[1].share) >= SPLIT_SHARE;
    list.forEach((w, i) => {
      const { pos, nfl } = w.p, order = i + 1;
      const label = pos === "WR" ? `WR ${order}` : order === 1 ? (pos === "RB" && !split ? "RB" : `${pos} 1`) : order === 2 && split ? `${pos} 2` : `${pos} backup`;
      const part = order === 2 && pos !== "WR" && shared && shared.games < w.games.size;
      const without = (missing.get(key) ?? []).filter((x) => x.share >= w.share || (chart(x) < chart(w) && w.share - x.share < CLOSE_SHARE)).sort((a, b) => b.share - a.share || cmpId(a.p.id, b.p.id))[0];
      roles.set(w.p.id, {
        label, pos, nfl, order, split, share: part ? shared!.second : w.share,
        when: part && !without ? list[0].p.name : null, without: without?.p.name ?? null,
      });
    });
  }
  return roles;
}

// "RB 2", or "RB ?" when he has not played for this team in its last four games. Plain without roles, for other positions and for players who are out.
export function roleLabel(roles: PlayerRoles | null | undefined, m: Model | null, p: { id: string; pos: string }): string {
  if (!roles || !POSITIONS.includes(p.pos)) return p.pos;
  const role = roles.get(p.id), player = m?.byId.get(p.id);
  return role?.label ?? (player && !ruledOut(m!, player) ? `${p.pos} ?` : p.pos);
}

// "RB 2: 30% of DEN's RB work"
export function roleText(role: PlayerRole): string {
  const name = role.label === "RB" ? "Lead back" : role.label;
  return `${name}: ${Math.round(role.share * 100)}% of ${role.nfl}'s ${role.pos} work${role.when ? ` when ${role.when} plays` : ""}${role.without ? ` while ${role.without} is out` : ""}`;
}

// A backup, a second tight end or a fourth receiver: too small a role for any spot.
export const smallRole = (role: PlayerRole): boolean => (role.pos === "WR" ? role.order > LAST_USEFUL_WR : role.order > 1 && role.label !== "RB 2");
export const flexOnly = (role: PlayerRole): boolean => role.label === "RB 2";
export const weakFor = (role: PlayerRole, slot: string): boolean => smallRole(role) || (flexOnly(role) && slot !== "FLEX");

// "RB 2 in DEN's split" or "TE backup for KC"
export const roleShort = (role: PlayerRole): string => (role.split && role.order === 2 ? `${role.label} in ${role.nfl}'s split` : `${role.label} for ${role.nfl}`);
// "leads JAX's backfield" or "is DET's TE 1"
export const roleStrength = (role: PlayerRole): string => (role.label === "RB" ? `leads ${role.nfl}'s backfield` : `is ${role.nfl}'s ${role.label}`);
