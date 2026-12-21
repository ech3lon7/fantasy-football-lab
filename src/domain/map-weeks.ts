import { z } from "zod";
import { chanceText, MAX_CHANCE, STARTABLE, type WeekRatings } from "./breakout-games";
import { cmpId, num, str } from "./contracts";
import { kickoffOf, type CheckData } from "./start-check";
import type { Model } from "./valuation";
import { isShown, MAP_POSITIONS, MAP_VIEWS, mapDots, matchOrder, playerMap, type MapChoice, type MapPosition } from "./view/player-map";

// Saved weeks for Best of the week and Breakout games (approved saved-map-weeks proposal). Each player's numbers are kept as
// the maps showed them and lock at his kickoff. Nothing is rebuilt later, and no forecast, rank, lineup or verdict reads this.
export type PastView = "week" | "bigGame";
export const WEEKS_KEPT = 18;
const PICKS = 5, BIG_GAME_OVER = 8;

const savedPlayerSchema = z.object({
  name: z.string(), short: z.string(), pos: z.enum(MAP_POSITIONS), owner: z.string(), opponent: z.string(),
  mppg: z.number(), fundamentals: z.number(), mppgRank: z.number().int(), fundamentalsRank: z.number().int(),
  // onWeek: he was on Best of the week. both: startable by both. chance and usual are null when he wasn't on Breakout games.
  onWeek: z.boolean(), both: z.boolean(), forecast: z.number().nullable(), chance: z.number().nullable(), usual: z.number().nullable(), signs: z.array(z.string()),
});
const cutoffSchema = z.object({ mppg: z.number(), fundamentals: z.number() }).nullable();
const savedWeekSchema = z.object({
  season: z.number().int(), week: z.number().int(), players: z.record(z.string(), savedPlayerSchema),
  cutoffs: z.object({ QB: cutoffSchema, RB: cutoffSchema, WR: cutoffSchema, TE: cutoffSchema }),
});
export const mapWeeksSchema = z.object({ version: z.literal(1), weeks: z.array(savedWeekSchema) });
export type SavedPlayer = z.infer<typeof savedPlayerSchema>;
export type SavedWeek = z.infer<typeof savedWeekSchema>;
export type MapWeeks = z.infer<typeof mapWeeksSchema>;
export const NO_WEEKS: MapWeeks = { version: 1, weeks: [] };

const seasonOf = (m: Model) => num(m.dataset.tables.ModelContext[0]?.Season);
const round = (x: number) => Math.round(x * 1000) / 1000;

// Save what the two maps show now for every player whose game hasn't started. Returns the same object when nothing changed.
export function recordWeek(saved: MapWeeks, m: Model, data: CheckData, now: number): MapWeeks {
  const map = playerMap(m, data, "", now), season = seasonOf(m), week = m.current;
  if (!map.week.players.size || !map.week.hasFacts) return saved;
  // A player without a known kickoff can't be locked, so he isn't saved.
  const open = (id: string) => { const p = m.byId.get(id), kickoff = p ? kickoffOf(m, data.weather, p) : null; return kickoff !== null && now < kickoff; };
  const old = saved.weeks.find((w) => w.season === season && w.week === week);
  const players: SavedWeek["players"] = Object.fromEntries(Object.entries(old?.players ?? {}).filter(([id]) => !open(id)));
  const onWeek = new Set(mapDots(map, "week", "All").map((d) => d.player.id)), onBig = new Set(mapDots(map, "bigGame", "All").filter((d) => !d.player.week?.bigGame?.below).map((d) => d.player.id));
  // Players below the tested pool are never saved for Breakout games, so they never count toward its picks or grades.
  const cutoffs: WeekRatings["cutoffs"] = { ...(old?.cutoffs ?? { QB: null, RB: null, WR: null, TE: null }) };
  for (const p of map.players) {
    if (!p.week || !open(p.id) || (!onWeek.has(p.id) && !onBig.has(p.id))) continue;
    const big = onBig.has(p.id) ? p.week.bigGame : null;
    players[p.id] = {
      name: p.name, short: p.short, pos: p.pos, owner: p.owner, opponent: p.week.opponent,
      mppg: round(p.week.mppg), fundamentals: round(p.week.fundamentals), mppgRank: p.week.ranks.mppg, fundamentalsRank: p.week.ranks.fundamentals,
      onWeek: onWeek.has(p.id), both: p.marks.week, forecast: p.forecast === null ? null : round(p.forecast),
      chance: big ? round(big.chance) : null, usual: big ? round(big.usual) : null, signs: big ? big.signs.map((s) => s.title) : [],
    };
    cutoffs[p.pos] = map.week.cutoffs[p.pos];
  }
  if (!Object.keys(players).length) return saved;
  const next: SavedWeek = { season, week, players: Object.fromEntries(Object.entries(players).sort(([a], [b]) => cmpId(a, b))), cutoffs };
  if (old && JSON.stringify(old) === JSON.stringify(next)) return saved;
  const weeks = [...saved.weeks.filter((w) => w !== old), next].sort((a, b) => a.season - b.season || a.week - b.week);
  return { version: 1, weeks: weeks.slice(-WEEKS_KEPT) };
}

// The finished weeks of this workbook's season, newest first.
export const pastWeeks = (saved: MapWeeks, m: Model): SavedWeek[] =>
  saved.weeks.filter((w) => w.season === seasonOf(m) && w.week < m.current).sort((a, b) => b.week - a.week);

export interface PastPlayer extends SavedPlayer {
  id: string; free: boolean; mine: boolean;
  // One of the map's picks: startable by both, or one of the five highest chances at his position.
  picked: boolean;
  // inWorkbook false: he has left the workbook, so nobody can tell and he isn't counted. score null: no recorded game.
  inWorkbook: boolean; score: number | null; finish: number | null;
  startable: boolean; bigGame: boolean;
}
export interface PastWeek { week: number; ready: boolean; players: PastPlayer[]; cutoffs: SavedWeek["cutoffs"] }

// A saved week with the real scores from this workbook. ready is false until the workbook has that week's scores.
export function pastWeek(saved: SavedWeek, m: Model, team: string, by: PastView): PastWeek {
  const scores = new Map<string, number>(), byPosition: Record<string, number[]> = {};
  for (const row of m.dataset.tables.ModelHistory) {
    if (num(row.Week) !== saved.week || num(row.Season) !== saved.season || num(row.Games) <= 0 || typeof row.Points !== "number") continue;
    const p = m.byId.get(str(row.PlayerID));
    if (!p) continue;
    scores.set(p.id, row.Points); (byPosition[p.pos] ??= []).push(row.Points);
  }
  const ready = m.current > saved.week && scores.size > 0;
  const entries = Object.entries(saved.players).filter(([, p]) => by === "week" ? p.onWeek : p.chance !== null);
  const top = new Set(by === "week" ? [] : MAP_POSITIONS.flatMap((pos) => entries.filter(([, p]) => p.pos === pos)
    .sort(([a, x], [b, y]) => y.chance! - x.chance! || cmpId(a, b)).slice(0, PICKS).map(([id]) => id)));
  const players = entries.map(([id, p]): PastPlayer => {
    const score = ready ? scores.get(id) ?? null : null, finish = score === null ? null : 1 + byPosition[p.pos].filter((x) => x > score).length;
    const startable = finish !== null && finish <= STARTABLE[p.pos];
    return {
      ...p, id, free: p.owner === "0", mine: p.owner === team, picked: by === "week" ? p.both : top.has(id), inWorkbook: m.byId.has(id), score, finish, startable,
      bigGame: startable && p.forecast !== null && score! - p.forecast >= BIG_GAME_OVER - 1e-9,
    };
  });
  return { week: saved.week, ready, players, cutoffs: saved.cutoffs };
}

export type PastMark = "hit" | "miss" | "plain";
// hit: it happened, picked or not. miss: the map picked him and it didn't.
export function pastMark(p: PastPlayer, by: PastView, ready: boolean): PastMark {
  return !ready || !p.inWorkbook ? "plain" : (by === "week" ? p.startable : p.bigGame) ? "hit" : p.picked ? "miss" : "plain";
}
export const PAST_LEGEND: Record<PastView, { hit: string; miss: string; big: string }> = {
  week: { hit: "Finished startable", miss: "Startable by both, but didn't", big: "Bigger: startable by both" },
  bigGame: { hit: "Had a big game", miss: "Top 5 chance, but didn't", big: "Bigger: top 5 chance" },
};

export interface PastDot { player: PastPlayer; x: number; y: number; marked: boolean; mark: PastMark }
export function pastDots(past: PastWeek, by: PastView, position: MapChoice["position"]): PastDot[] {
  return past.players.filter((p) => position === "All" || p.pos === position).map((player) => ({
    player, x: player.mppg, y: by === "week" ? player.fundamentals : Math.min(MAX_CHANCE, player.chance!), marked: player.picked, mark: pastMark(player, by, past.ready),
  }));
}
// Find a player on a saved week: the same rules as the live map, in MPPG order.
export function pastSuggestions(past: PastWeek, position: MapChoice["position"], show: string, text: string): PastPlayer[] {
  return matchOrder(past.players.filter((p) => (position === "All" || p.pos === position) && isShown({ free: p.owner === "0", owner: p.owner }, show))
    .sort((a, b) => a.mppgRank - b.mppgRank || cmpId(a.id, b.id)), text);
}
export function pastNotFoundText(past: PastWeek, position: MapChoice["position"], text: string): string {
  const found = matchOrder(past.players, text)[0];
  if (!found) return `No one on this week's map matches "${text.trim()}".`;
  return position !== "All" && found.pos !== position ? `${found.name} is a ${found.pos}. Choose ${found.pos} or All to find him.` : `Show is hiding ${found.name}. Choose Everyone to find him.`;
}

interface Tally { picks: number; hits: number; mppgHits: number; onMap: number }
// Best of the week is compared with the same number of players at each position taken by MPPG alone.
function tally(past: PastWeek, by: PastView, position: MapChoice["position"]): Tally {
  const sum: Tally = { picks: 0, hits: 0, mppgHits: 0, onMap: 0 }, happened = (p: PastPlayer) => by === "week" ? p.startable : p.bigGame;
  for (const pos of position === "All" ? MAP_POSITIONS : [position as MapPosition]) {
    const list = past.players.filter((p) => p.pos === pos && p.inWorkbook), picks = list.filter((p) => p.picked);
    const byMppg = [...list].sort((a, b) => b.mppg - a.mppg || cmpId(a.id, b.id)).slice(0, picks.length);
    sum.picks += picks.length; sum.hits += picks.filter(happened).length; sum.mppgHits += byMppg.filter(happened).length; sum.onMap += list.filter(happened).length;
  }
  return sum;
}
const share = (n: number, of: number) => `${Math.round(100 * n / of)}%`;
// How the map did that week, in one or two sentences.
export function gradeText(past: PastWeek, by: PastView, position: MapChoice["position"]): string {
  if (!past.ready) return `Import a workbook from Week ${past.week + 1} or later to see the results.`;
  const { picks, hits, mppgHits, onMap } = tally(past, by, position);
  if (!picks) return by === "week" ? "Nobody here was startable by both." : "Nobody here was on the map.";
  return by === "week"
    ? `Startable by both: ${hits} of ${picks} finished startable (${share(hits, picks)}). The top ${picks} by MPPG alone: ${mppgHits} of ${picks}.`
    : `The ${picks} highest chances: ${hits} had a big game. ${onMap} ${onMap === 1 ? "player" : "players"} on the map had one.`;
}
// The same over every saved week that has scores; empty until there are two.
export function totalText(saved: MapWeeks, m: Model, by: PastView, position: MapChoice["position"]): string {
  const weeks = pastWeeks(saved, m).map((w) => pastWeek(w, m, "", by)).filter((w) => w.ready), all = weeks.map((w) => tally(w, by, position));
  const add = (key: keyof Tally) => all.reduce((n, t) => n + t[key], 0), picks = add("picks");
  if (weeks.length < 2 || !picks) return "";
  return by === "week"
    ? `All ${weeks.length} saved weeks: ${add("hits")} of ${picks} (${share(add("hits"), picks)}). By MPPG alone: ${add("mppgHits")} of ${picks} (${share(add("mppgHits"), picks)}).`
    : `All ${weeks.length} saved weeks: ${add("hits")} of ${picks} top picks had a big game (${share(add("hits"), picks)}).`;
}
export const pastTitle = (past: PastWeek, by: PastView, position: MapChoice["position"]) =>
  `${MAP_VIEWS[by].label}, Week ${past.week}: ${position === "All" ? "all positions" : `${position}s`}`;

// What happened, for his card.
export function resultText(p: PastPlayer, by: PastView, ready: boolean): string {
  if (!ready) return "";
  if (!p.inWorkbook) return "He isn't in your workbook any more, so he isn't counted.";
  if (p.score === null) return "He didn't play.";
  const finished = `Finished ${p.pos} ${p.finish} with ${p.score.toFixed(1)} points.`;
  if (by === "week") return finished;
  const over = p.forecast === null ? null : p.score - p.forecast;
  return `${finished} ${p.bigGame ? "A big game" : "Not a big game"}${over === null ? "" : `: ${Math.abs(over).toFixed(1)} ${over < 0 ? "under" : "over"} his forecast`}.`;
}
// What the map said about him then.
export function pastReason(p: PastPlayer, by: PastView): string {
  if (by === "bigGame") return `${chanceText(p.chance!)} chance of a big game. Usually ${chanceText(p.usual!)} with his forecast.${p.signs.length ? ` ${p.signs.join(" · ")}.` : ""}`;
  return p.both ? "Startable by both." : p.mppgRank <= STARTABLE[p.pos] ? "Startable by MPPG only." : p.fundamentalsRank <= STARTABLE[p.pos] ? "Startable by fundamentals only." : "";
}
// Beside Breakout games: that week's highest chances, then the big games it ranked lower.
export function pastList(past: PastWeek, position: MapChoice["position"], shown: (p: PastPlayer) => boolean): { picks: PastPlayer[]; missed: PastPlayer[] } {
  const list = past.players.filter((p) => (position === "All" || p.pos === position) && shown(p));
  return {
    picks: list.filter((p) => p.picked).sort((a, b) => b.chance! - a.chance! || cmpId(a.id, b.id)),
    missed: list.filter((p) => !p.picked && p.bigGame && p.inWorkbook).sort((a, b) => b.score! - a.score! || cmpId(a.id, b.id)),
  };
}
