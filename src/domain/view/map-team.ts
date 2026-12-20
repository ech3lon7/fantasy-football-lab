import { z } from "zod";
import { num } from "../contracts";
import { signedPoints } from "../fundamentals";
import { CLOSE_CALL, hasStarted, mppgOf, playerVerdicts, teamBar, winChance, type CheckData, type TeamBar } from "../start-check";
import type { Model } from "../valuation";
import { MAP_POSITIONS, type MapDot, type MapPlayer, type MapPosition, type MapView } from "./player-map";

// What the Scouting map says about your own team (approved map-for-your-team proposal). It repeats the app's verdicts and
// changes none: a ring and the player's card always agree.
export interface TeamView {
  bars: Record<MapPosition, TeamBar>;
  // Free agents who would start for you this week, and those worth picking up.
  starts: ReadonlySet<string>; pickups: ReadonlySet<string>;
}
export function teamView(m: Model, data: CheckData, team: string, lineupsRaw: string | undefined, now: number, players: MapPlayer[]): TeamView | null {
  if (!m.players.some((p) => p.owner === team)) return null;
  const starts = new Set<string>(), pickups = new Set<string>();
  for (const p of players) {
    const verdicts = p.free ? playerVerdicts(m, data, team, lineupsRaw, p.id, now) : null;
    if (verdicts?.start.tone === "good") starts.add(p.id);
    if (verdicts?.roster.tone === "good") pickups.add(p.id);
  }
  const bar = (pos: MapPosition) => teamBar(m, data, team, lineupsRaw, pos, now);
  return { bars: { QB: bar("QB"), RB: bar("RB"), WR: bar("WR"), TE: bar("TE") }, starts, pickups };
}

const NOBODY: ReadonlySet<string> = new Set();
export const usesTeam = (by: MapView) => by === "week" || by === "bigGame" || by === "best";
// The free agents this map rings.
export const helpedOn = (view: TeamView | null, by: MapView): ReadonlySet<string> =>
  !view || !usesTeam(by) ? NOBODY : by === "best" ? view.pickups : view.starts;
// The line on this map: where it goes on the map's axis, and its label. Null for all positions, and with an empty spot.
export interface TeamLine { axis: "x" | "y"; value: number; text: string }
export function teamLine(m: Model, view: TeamView | null, by: MapView, position: MapPosition | "All"): TeamLine | null {
  if (!view || position === "All" || !usesTeam(by)) return null;
  const bar = view.bars[position], p = by === "best" ? bar.keep : bar.start, value = !p ? null : by === "best" ? p.blendedExpected : mppgOf(m, p).value;
  return p && value !== null ? { axis: by === "best" ? "y" : "x", value, text: `Beats ${p.name} ${by === "best" ? "↑" : "→"}` } : null;
}
const LISTED = 5;
const listed = (names: string[]) => names.length > LISTED ? `${names.slice(0, LISTED).join(", ")} and ${names.length - LISTED} more` : names.join(", ");
// No second full stop after a Jr.
const sentence = (text: string) => text.endsWith(".") ? text : `${text}.`;
// The sentence above the chart, best first. Empty on the other maps and without a team or any dots.
export function helpText(dots: MapDot[], view: TeamView | null, by: MapView): string {
  if (!view || !usesTeam(by) || !dots.length) return "";
  const helped = helpedOn(view, by), list = dots.filter((d) => helped.has(d.player.id)).sort((a, b) => (by === "best" ? b.y - a.y : b.x - a.x)), n = list.length;
  const what = by === "best" ? "worth picking up" : "would start for you";
  return !n ? `No free agent here ${by === "best" ? "is " : ""}${what}.` : sentence(`${n} free agent${n === 1 ? "" : "s"} ${what}: ${listed(list.map((d) => d.player.name))}`);
}
export const RING_LEGEND = (by: MapView) => by === "best" ? "Ring: worth picking up" : "Ring: would start for you";

// Your weakest starter at his position, for the card's first compare button. Null when he is that player or a spot is empty.
export function compareWith(view: TeamView | null, p: MapPlayer): { id: string; name: string } | null {
  const bar = view?.bars[p.pos].start;
  return bar && bar.id !== p.id ? { id: bar.id, name: bar.name } : null;
}
// Below the app's close-call line either of them could win. False when a chance can't be known.
export function isTossUp(m: Model, a: string, b: string): boolean {
  const x = m.byId.get(a), y = m.byId.get(b), chance = x && y ? winChance(m, x, y) : null;
  return chance !== null && Math.max(chance, 100 - chance) < CLOSE_CALL;
}

// Each player's first MPPG of the week, kept on this device. It starts over every week.
const firstSchema = z.object({ mppg: z.number(), at: z.number() });
export const mapFirstSchema = z.object({ version: z.literal(1), season: z.number().int(), week: z.number().int(), players: z.record(z.string(), firstSchema) });
export type MapFirst = z.infer<typeof mapFirstSchema>;
export const NO_FIRST: MapFirst = { version: 1, season: 0, week: 0, players: {} };
const MOVED = 1;
const seasonOf = (m: Model) => num(m.dataset.tables.ModelContext[0]?.Season);
const round1 = (x: number) => Math.round(x * 10) / 10;

// Adds players seen for the first time this week, before their games. Returns the same object when nothing changed.
export function recordFirst(first: MapFirst, m: Model, data: CheckData, now: number): MapFirst {
  const season = seasonOf(m), same = first.season === season && first.week === m.current;
  // An older workbook must not wipe this week's numbers.
  if (!same && (first.season > season || (first.season === season && first.week > m.current))) return first;
  const players: MapFirst["players"] = same ? { ...first.players } : {};
  let added = 0;
  for (const p of m.players) {
    if (!(MAP_POSITIONS as readonly string[]).includes(p.pos) || players[p.id] || hasStarted(m, data.weather, p, now)) continue;
    const value = mppgOf(m, p).value;
    if (value !== null && value > 0) { players[p.id] = { mppg: value, at: now }; added++; }
  }
  return added ? { version: 1, season, week: m.current, players } : first;
}

export interface Move { id: string; name: string; from: number; to: number; change: number; text: string }
// Who has moved by at least a point since his first number this week, biggest first. Only on the two weekly maps, before his game.
export function movesOn(dots: MapDot[], by: MapView, first: MapFirst, m: Model): Move[] {
  if ((by !== "week" && by !== "bigGame") || first.season !== seasonOf(m) || first.week !== m.current) return [];
  return dots.flatMap(({ player: p }): Move[] => {
    const old = first.players[p.id];
    if (!old || !p.week || p.week.played) return [];
    const from = round1(old.mppg), to = round1(p.week.mppg), change = round1(to - from);
    if (Math.abs(change) < MOVED) return [];
    const day = new Date(old.at).toLocaleDateString("en-US", { weekday: "long" });
    return [{ id: p.id, name: p.name, from, to, change, text: `MPPG moved from ${from.toFixed(1)} to ${to.toFixed(1)} since ${day}.` }];
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
}
export const movesText = (moves: Move[]) => moves.length ? `Moved this week: ${listed(moves.map((x) => `${x.name} ${signedPoints(x.change)}`))}.` : "";
