import type { LinesSnapshot } from "../betting-lines";
import { lineMatchup } from "../betting-lines";
import { cmpId } from "../contracts";
import { FUNDAMENTAL_GROUPS } from "../../storage/nflverse-data";
import {
  fundamentalsFor, groupStats, headToHead, POSITION_ROW, positionAverage,
  type FundamentalGroup, type FundamentalsData, type FundamentalsRow, type HeadToHead,
} from "../fundamentals";
import { computeDefenseStats } from "../matchups";
import { calculateMppg, NO_TEAM, type MppgResult } from "../mppg";
import { nextRefreshDefaults } from "../next-refresh";
import { byStart, isTossUp, slumpOf, type Slump } from "../slump";
import type { Model, Player } from "../valuation";
import { teamColors } from "./nfl-colors";
import { oddsReading, outscoreProbability } from "./odds";
import { matchOrder } from "./player-map";
import { ordinal, together } from "./things-to-know";

// Versus for two to four players (approved versus-four-players proposal). Display only: nothing here changes MPPG,
// fundamentals, a lineup or a verdict.
export const VERSUS_MAX = 4;
export const VERSUS_MIN = 2;
const FIELD_MIN = 30, FIELD_STEP = 5, RING_FULL = 25;

export const versusIds = (raw: string | undefined): string[] => [...new Set((raw ?? "").split(",").filter(Boolean))].slice(-VERSUS_MAX);

// The saved players who are in this snapshot; the others can't be compared, so they don't take up a place.
export const versusPresent = (m: Model, raw: string | undefined): string[] => versusIds(raw).filter((id) => m.byId.has(id));

// Put a player in, keeping the order added. When four are already in nothing changes, and full asks who should leave.
export function addToVersus(ids: string[], id: string): { ids: string[]; full: boolean } {
  if (ids.includes(id)) return { ids, full: false };
  return ids.length < VERSUS_MAX ? { ids: [...ids, id], full: false } : { ids, full: true };
}
// The new player takes the place of the one who leaves.
export const replaceInVersus = (ids: string[], leaves: string, joins: string): string[] =>
  ids.includes(joins) ? ids : ids.map((id) => (id === leaves ? joins : id));

// Up to 8 players whose name matches, leaving out those already compared; players on fantasy teams come first.
export function versusSuggestions(m: Model, ids: string[], text: string): Player[] {
  const list = m.players.filter((p) => !ids.includes(p.id)).sort((a, b) =>
    Number(b.owner !== "0") - Number(a.owner !== "0") || (b.blendedExpected ?? -1) - (a.blendedExpected ?? -1) || cmpId(a.id, b.id));
  return matchOrder(list, text);
}

export type RoleTier = "gold" | "silver" | "bronze" | "plain";
export interface VersusPlayer {
  id: string;
  first: string;
  last: string;
  // The surname used in sentences and labels; tells two players with the same surname apart.
  label: string;
  name: string;
  pos: string;
  nfl: string;
  colors: { background: string; ink: string };
  // The player the others are measured against.
  beat: boolean;
  canBeat: boolean;
  mppg: number | null;
  // Shares of the field's width (0 to 1); null when there is nothing to draw.
  at: number | null;
  strip: { left: number; width: number } | null;
  // Why he has no MPPG; null when he has one.
  noMppg: string | null;
  // Set while he is in a slump: he is listed and named behind anyone close to him.
  slump: Slump | null;
  // Chance to outscore the player to beat, and his MPPG against him. Null for the player to beat, or when unknown.
  chance: number | null;
  mppgGap: string | null;
  role: { rank: number; tier: RoleTier; best: boolean } | null;
  // For a D/ST, the points its opponent is expected to score, where fewest is best.
  team: { points: number; rank: string; caption: string; best: boolean } | null;
  fundamentals: { total: number; ring: number; gap: string | null; toward: Toward | null } | null;
  // Sentences for the line under the groups; each is null when it doesn't apply.
  reading: string | null;
  reason: string | null;
  plays: string | null;
  since: string | null;
}
// Whose edge it is: the player to beat's, the other player's, or nobody's.
export type Toward = "beat" | "other" | "even";
export interface VersusLane { id: string; edge: number | null; toward: Toward | null; share: number }
export interface VersusCell { value: string; rank: string | null; points: number }
export interface VersusGroup {
  name: FundamentalGroup | typeof POSITION_ROW;
  lanes: VersusLane[];
  // Every stat behind the group; one cell per player in screen order, null when it doesn't apply to him.
  stats: { key: string; label: string; cells: (VersusCell | null)[] }[];
}
export interface VersusBoard {
  players: VersusPlayer[];
  beat: string;
  // With two players, the player to beat's own chance to outscore the other; the two always add up to 100%.
  beatChance: number | null;
  banner: { kind: "start" | "close" | "none"; title: string; why: string };
  field: { max: number; ticks: number[] };
  groups: VersusGroup[];
  numbers: { label: string; cells: { text: string | null; best: boolean }[] }[];
}

const tenth = (x: number) => Math.round(x * 10);
const level = (a: number, b: number) => tenth(a) === tenth(b);
const gapText = (x: number) => (level(x, 0) ? "level" : `${Math.abs(x).toFixed(1)} ${x > 0 ? "ahead" : "behind"}`);

function nameParts(p: Player): { first: string; last: string } {
  const name = p.name.trim();
  if (p.pos === "D/ST") return { first: "", last: name.replace(/\s*D\/ST$/i, "") || name };
  const at = name.indexOf(" ");
  return at < 0 ? { first: "", last: name } : { first: name.slice(0, at), last: name.slice(at + 1).trim() };
}
function labelsFor(players: Player[]): Map<string, string> {
  const parts = players.map((p) => ({ p, ...nameParts(p) }));
  const count = (list: string[], x: string) => list.filter((y) => y === x).length;
  const lasts = parts.map((x) => x.last), initials = parts.map((x) => (x.first ? `${x.first[0]}. ${x.last}` : x.last));
  return new Map(parts.map((x, i) => [x.p.id, count(lasts, x.last) === 1 ? x.last : count(initials, initials[i]) === 1 ? initials[i] : x.p.name]));
}

// The swap strip under the photos (approved versus-swap proposal).
export const SWAP_POSITIONS = ["QB", "RB", "WR", "TE", "FLEX", "K", "D/ST"] as const;
export type SwapPosition = (typeof SWAP_POSITIONS)[number];
export const SWAP_FREE_AGENTS = 5;
export interface SwapPlayer {
  id: string;
  name: string;
  first: string;
  last: string;
  pos: string;
  nfl: string;
  colors: { background: string; ink: string };
  mppg: number | null;
  // Why he has no MPPG, in full and short enough to sit under a small photo; null when he has one.
  noMppg: string | null;
  short: string | null;
}
const shortReason = (reason: string) => (reason === "Bye week" ? "Bye" : reason === NO_TEAM ? "No team" : reason === "No Expected PPG" ? "No MPPG" : "Out");

// Players in MPPG order, those without one last.
function swapPlayers(m: Model, players: Player[]): SwapPlayer[] {
  const defense = computeDefenseStats(m);
  return players.map((p): SwapPlayer => {
    const q = calculateMppg(m, p, m.current, defense), reason = q.value === null ? q.reason : null;
    return { id: p.id, name: p.name, ...nameParts(p), pos: p.pos, nfl: p.nfl, colors: teamColors(p.nfl), mppg: q.value, noMppg: reason, short: reason === null ? null : shortReason(reason) };
  }).sort((a, b) => (b.mppg ?? -Infinity) - (a.mppg ?? -Infinity) || cmpId(a.id, b.id));
}

// The owner's players at one position, then the free agents there with the highest MPPG.
export function swapStrip(m: Model, team: string, position: SwapPosition): { mine: SwapPlayer[]; free: SwapPlayer[] } {
  const fits = (p: Player) => (position === "FLEX" ? ["RB", "WR", "TE"].includes(p.pos) : p.pos === position);
  const pool = m.players.filter(fits);
  return {
    mine: team && team !== "0" ? swapPlayers(m, pool.filter((p) => p.owner === team)) : [],
    // evaluate already worked out everyone's MPPG for this week, so only the ones shown are worked out again.
    free: swapPlayers(m, pool.filter((p) => p.owner === "0" && p.mppg != null)
      .sort((a, b) => b.mppg! - a.mppg! || cmpId(a.id, b.id)).slice(0, SWAP_FREE_AGENTS)),
  };
}

// The players already in, for the photos while there are too few to compare.
export const versusWaiting = (m: Model, ids: string[]): SwapPlayer[] => swapPlayers(m, ids.flatMap((id) => m.byId.get(id) ?? []));

// The position the strip opens on: the highest MPPG among those compared, or FLEX when nobody is.
export function swapStart(m: Model, ids: string[]): SwapPosition {
  const pos = versusWaiting(m, ids)[0]?.pos;
  return SWAP_POSITIONS.find((x) => x === pos) ?? "FLEX";
}

const tier = (rank: number): RoleTier => (rank <= 12 ? "gold" : rank <= 24 ? "silver" : rank <= 36 ? "bronze" : "plain");
function roleRank(data: FundamentalsData, row: FundamentalsRow): number {
  return 1 + data.rows.filter((r) => r.pos === row.pos && r.total !== null && r.groups.Role > row.groups.Role).length;
}

const lineCode = (nfl: string) => (nfl === "LAR" ? "LA" : nfl === "WSH" ? "WAS" : nfl);
// Every team's expected points this week and each team's opponent: the Game group's numbers when the nightly file has
// them, otherwise the betting lines. One source for the whole screen, so it never shows two versions.
function teamPoints(m: Model, data: FundamentalsData | null): { points: Map<string, number>; opponent: Map<string, string> } {
  const points = new Map<string, number>(), opponent = new Map<string, string>();
  for (const row of data?.rows ?? []) {
    const value = row.stats[(data!.stats[row.pos] ?? []).findIndex((s) => s.key === "implied")]?.[0];
    if (value == null || points.has(row.team)) continue;
    points.set(row.team, value);
    if (row.opp) opponent.set(row.team, row.opp);
  }
  if (points.size) return { points, opponent };
  const lines: LinesSnapshot | null = m.lines ?? null;
  for (const game of lines?.games.filter((g) => g.week === m.current) ?? [])
    for (const [team, other] of [[game.home, game.away], [game.away, game.home]]) {
      opponent.set(team, other);
      const line = lineMatchup(lines, m.current, team, "WR");
      if (line) points.set(team, line.implied);
    }
  return { points, opponent };
}

function bannerFor(m: Model, players: VersusPlayer[], availability: Map<string, string | null>, hasFile: boolean): VersusBoard["banner"] {
  const playing = players.filter((p) => p.mppg !== null);
  if (playing.length < VERSUS_MIN)
    return { kind: "none", title: "No pick", why: `${players.filter((p) => p.noMppg).map((p) => `${p.label}: ${p.noMppg}`).join(". ")}.` };
  const status = (p: VersusPlayer) => (availability.get(p.id) ? ` ${p.label}: ${availability.get(p.id)}.` : "");
  const [first] = playing, option = (p: VersusPlayer) => ({ player: m.byId.get(p.id)!, value: p.mppg! });
  // Players in a slump take no part in the pick unless one of them is still first.
  const pool = first.slump ? playing : playing.filter((p) => !p.slump);
  const cold = first.slump ? [first] : playing.filter((p) => p.slump && p.mppg! > first.mppg! - 1);
  const slump = cold.length ? ` ${together(cold.map((p) => p.label))} ${cold.length > 1 ? "are" : "is"} in a slump.` : "";
  const who = first.pos === "D/ST" ? "them" : "him";
  if (pool.length < VERSUS_MIN) {
    const top = playing.slice(1).reduce((a, b) => (b.mppg! > a.mppg! ? b : a)), behind = top.mppg! - first.mppg!;
    return {
      kind: "start", title: `Start ${first.label}`,
      why: tenth(behind) > 0 ? `MPPG has ${top.label} ahead by ${behind.toFixed(1)}, but he's in a slump.${status(first)}`
        : `MPPG has ${level(behind, 0) ? "them level" : `${who} ahead by ${(-behind).toFixed(1)}`}. ${top.label} is in a slump.${status(first)}`,
    };
  }
  const tied = pool.filter((p) => level(p.mppg!, first.mppg!));
  const lead = (first.mppg! - Math.max(...pool.filter((p) => p !== first).map((p) => p.mppg!))).toFixed(1);
  const without = pool.filter((p) => !p.fundamentals);
  const ranked = [...pool].filter((p) => p.fundamentals).sort((a, b) => b.fundamentals!.total - a.fundamentals!.total);
  const top = without.length ? [] : ranked.filter((p) => level(p.fundamentals!.total, ranked[0].fundamentals!.total));
  const margin = top.length === 1 ? (ranked[0].fundamentals!.total - ranked[1].fundamentals!.total).toFixed(1) : null;
  const none = !hasFile ? "No fundamentals this week." : without.length ? `No fundamentals for ${together(without.map((p) => p.label))}.` : null;
  const basis = none ?? (margin ? `Fundamentals pick ${top[0].label} by ${margin}.` : "Fundamentals are even.");
  const close = pool.filter((p) => p === first || isTossUp(m, option(first), option(p)));
  if (close.length > 1) {
    const gap = (first.mppg! - Math.min(...close.map((p) => p.mppg!))).toFixed(1), names = together(close.map((p) => p.label));
    return {
      kind: "close", title: "Toss-up",
      why: `MPPG has ${names} ${gap === "0.0" ? "level" : `within ${gap}`}. Leads this small are right about 52 times in 100.${slump} ${basis}${close.map(status).join("")}`,
    };
  }
  if (tied.length > 1) return { kind: "close", title: "Close call", why: `MPPG has ${together(tied.map((p) => p.label))} level. ${basis}` };
  if (!none && !top.includes(first))
    return {
      kind: "close", title: "Close call",
      why: `MPPG picks ${first.label} by ${lead}. Fundamentals ${margin ? `pick ${top[0].label} by ${margin}` : `have ${together(top.map((p) => p.label))} level on top`}. Lineups keep using MPPG.${slump}`,
    };
  const why = margin && !none ? `MPPG has ${who} ahead by ${lead} and fundamentals by ${margin}.` : `MPPG has ${who} ahead by ${lead}. ${basis}`;
  return { kind: "start", title: `Start ${first.label}`, why: why + slump + status(first) };
}

// Everything the Versus screen shows, in the order to start them. beatId is the player to beat; without one that can be
// used, the first. Null when fewer than two of the players are in the snapshot.
export function versusBoard(m: Model, data: FundamentalsData | null, ids: string[], beatId?: string | null): VersusBoard | null {
  const cache = new Map<string, MppgResult>();
  const mppgOf = (p: Player) => {
    let result = cache.get(p.id);
    if (!result) cache.set(p.id, (result = calculateMppg(m, p)));
    return result;
  };
  const rowOf = new Map<string, FundamentalsRow | null>();
  const found = versusIds(ids.join(",")).flatMap((id) => m.byId.get(id) ?? []);
  if (found.length < VERSUS_MIN) return null;
  for (const p of found) rowOf.set(p.id, data ? fundamentalsFor(data, p.id) : null);
  const total = (p: Player) => rowOf.get(p.id)?.total ?? null;
  const order = byStart(m), start = (a: Player, b: Player) => {
    const x = mppgOf(a).value, y = mppgOf(b).value;
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    // Level players without a slump between them are still ordered by fundamentals.
    return x === y && !slumpOf(m, a) === !slumpOf(m, b) ? 0 : order({ player: a, value: x }, { player: b, value: y });
  };
  found.sort((a, b) => start(a, b) || (total(b) ?? -Infinity) - (total(a) ?? -Infinity) || cmpId(a.id, b.id));
  // Someone without an MPPG can be the player to beat only when nobody has one.
  const canBeat = (p: Player) => mppgOf(p).value !== null;
  const beat = found.find((p) => p.id === beatId && canBeat(p)) ?? found[0];
  const beatMppg = mppgOf(beat), labels = labelsFor(found);
  // The other player is side a, so his numbers come first in every sentence about him and a positive edge is his.
  const duels = new Map<string, HeadToHead>();
  for (const p of found) if (p.id !== beat.id) duels.set(p.id, headToHead(m, data, p.id, beat.id, mppgOf)!);

  const max = Math.max(FIELD_MIN, Math.ceil(Math.max(0, ...found.map((p) => mppgOf(p).ceiling ?? mppgOf(p).value ?? 0)) / FIELD_STEP) * FIELD_STEP);
  const ring = Math.max(RING_FULL, ...found.map((p) => total(p) ?? 0));
  const { points, opponent } = teamPoints(m, data);
  const all = [...points.values()];
  const samePosition = found.every((p) => p.pos === found[0].pos);
  const roles = new Map(found.flatMap((p) => {
    const row = rowOf.get(p.id);
    return data && row && row.total !== null ? [[p.id, roleRank(data, row)] as const] : [];
  }));
  const bestRole = samePosition && roles.size > 1 ? Math.min(...roles.values()) : null;
  const teamOf = new Map(found.flatMap((p) => {
    // His nightly row's team, which is the one the Game group used, even if the workbook has an older team.
    const own = rowOf.get(p.id)?.team ?? lineCode(p.nfl), code = p.pos === "D/ST" ? opponent.get(own) : own, value = code ? points.get(code) : undefined;
    return code && value !== undefined ? [[p.id, { code, value }] as const] : [];
  }));
  const bestTeam = (dst: boolean) => {
    const values = found.filter((p) => (p.pos === "D/ST") === dst && teamOf.has(p.id)).map((p) => teamOf.get(p.id)!.value);
    return values.length < 2 ? null : dst ? Math.min(...values) : Math.max(...values);
  };
  const best = { own: bestTeam(false), dst: bestTeam(true) };

  const players = found.map((p): VersusPlayer => {
    const q = mppgOf(p), row = rowOf.get(p.id) ?? null, duel = duels.get(p.id), team = teamOf.get(p.id), dst = p.pos === "D/ST", rank = roles.get(p.id);
    const chance = duel ? outscoreProbability({ mean: q.value, spread: q.spread }, { mean: beatMppg.value, spread: beatMppg.spread }) : null;
    const gap = duel && total(p) !== null && total(beat) !== null ? total(p)! - total(beat)! : null;
    const label = labels.get(p.id)!;
    return {
      id: p.id, ...nameParts(p), label, name: p.name, pos: p.pos, nfl: p.nfl, colors: teamColors(p.nfl),
      beat: p.id === beat.id, canBeat: canBeat(p),
      mppg: q.value, at: q.value === null ? null : q.value / max,
      strip: q.floor === null || q.ceiling === null ? null : { left: q.floor / max, width: (q.ceiling - q.floor) / max },
      noMppg: q.value === null ? q.reason : null,
      slump: q.value === null ? null : slumpOf(m, p),
      chance, mppgGap: duel && q.value !== null && beatMppg.value !== null ? gapText(q.value - beatMppg.value) : null,
      role: rank === undefined ? null : { rank, tier: tier(rank), best: rank === bestRole },
      team: team ? {
        points: team.value, best: team.value === (dst ? best.dst : best.own),
        rank: ordinal(1 + all.filter((x) => (dst ? x < team.value : x > team.value)).length),
        caption: dst ? `${team.code} points, the opponent` : `${team.code === lineCode(p.nfl) ? p.nfl : team.code} points`,
      } : null,
      fundamentals: total(p) === null ? null : {
        total: total(p)!, ring: Math.max(0, Math.min(1, total(p)! / ring)), gap: gap === null ? null : gapText(gap),
        toward: gap === null ? null : level(gap, 0) ? "even" : gap > 0 ? "other" : "beat",
      },
      reading: chance === null ? null : `${oddsReading(chance)}${Math.abs(chance - 0.5) < 0.05 ? "" : ` for ${chance > 0.5 ? label : labels.get(beat.id)}`} by MPPG`,
      reason: duel?.reason ? `Fundamentals: ${gap! > 0 ? label : labels.get(beat.id)} by ${Math.abs(gap!).toFixed(1)}. ${duel.reason}` : null,
      plays: row?.plays.text ?? null, since: row?.since?.text ?? null,
    };
  });

  const only = players.length === 2 ? players.find((p) => !p.beat)!.chance : null;

  // One bar per other player, all groups on one scale.
  const shown = data && [...rowOf.values()].some(Boolean) ? [...FUNDAMENTAL_GROUPS, ...([...duels.values()].some((h) => h.groups.some((g) => g.name === POSITION_ROW)) ? [POSITION_ROW] : [])] : [];
  const edge = (id: string, name: VersusGroup["name"]) => {
    const duel = duels.get(id)!;
    if (!duel.groups.length) return null;
    // Two players at one position share its average, so that row is even between them.
    return duel.groups.find((g) => g.name === name)?.edge ?? 0;
  };
  const others = players.filter((p) => !p.beat);
  const largest = Math.max(0, ...shown.flatMap((name) => others.map((p) => Math.abs(edge(p.id, name) ?? 0))));
  const groups = shown.map((name): VersusGroup => {
    const lists = players.map((p) => {
      const row = rowOf.get(p.id);
      return !data || !row ? [] : name === POSITION_ROW ? positionAverage(data, row) : groupStats(data, row, name);
    });
    const defs = new Map(lists.flat().map((s) => [s.key, name === POSITION_ROW ? "Average at his position" : s.label]));
    const keys = [...defs.keys()].sort((a, b) => Number(a === "rest") - Number(b === "rest"));
    return {
      name,
      lanes: others.map((p) => {
        const x = edge(p.id, name);
        return x === null ? { id: p.id, edge: null, toward: null, share: 0 }
          : level(x, 0) ? { id: p.id, edge: 0, toward: "even", share: 0 }
          : { id: p.id, edge: Math.abs(x), toward: x > 0 ? "other" : "beat", share: largest > 0 ? Math.abs(x) / largest : 0 };
      }),
      stats: keys.map((key) => ({
        key, label: defs.get(key)!,
        cells: lists.map((list) => {
          const s = list.find((x) => x.key === key);
          return s ? { value: s.value, rank: s.rank, points: s.points } : null;
        }),
      })),
    };
  });

  const rows: [string, (p: Player) => number | null, number][] = [
    ["Expected PPG", (p) => p.blendedExpected, 1],
    ["Floor, from Expected PPG", (p) => nextRefreshDefaults(m, p).lower, 1],
    ["Ceiling, from Expected PPG", (p) => nextRefreshDefaults(m, p).higher, 1],
    ["Recent PPG", (p) => p.recent, 1],
    ["Value PPG", (p) => p.value, 1],
    ["ESPN season PPG", (p) => p.projected, 1],
    ["Surplus index", (p) => p.index, 0],
  ];
  const numbers = rows.map(([label, value, digits]) => {
    const text = found.map((p) => value(p)?.toFixed(digits) ?? null), known = text.flatMap((x) => (x === null ? [] : [Number(x)]));
    const top = Math.max(...known), uneven = known.some((x) => x !== top);
    return { label, cells: text.map((x) => ({ text: x, best: x !== null && uneven && Number(x) === top })) };
  });

  // Shown after "Start …" when he isn't simply active.
  const status = new Map(players.map((p) => [p.id, p.plays && p.plays !== "Active" ? p.plays : null]));
  return {
    players, beat: beat.id, beatChance: only === null ? null : 1 - Math.round(only * 100) / 100, banner: bannerFor(m, players, status, !!data), groups, numbers,
    field: { max, ticks: Array.from({ length: max / FIELD_STEP - 1 }, (_, i) => (i + 1) * FIELD_STEP) },
  };
}
