import { cmpId } from "../contracts";
import { fundamentalsFor, shortName } from "../fundamentals";
import { formFor, isOut, signsFor, type CheckData } from "../start-check";
import type { Model, Player } from "../valuation";

// The Scouting map (approved scouting-map proposal). It places and marks players; no rating, forecast or verdict changes.
export const MAP_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type MapPosition = (typeof MAP_POSITIONS)[number];
export type MapView = "breakout" | "best" | "form" | "ranks" | "points";
export const MAP_MIN_GAMES = 4;
// Startable ranks, the ranks the map shows, and the last season rank the breakout sign was tested on.
const STARTABLE: Record<MapPosition, number> = { QB: 12, RB: 24, WR: 30, TE: 12 };
const SHOWN: Record<MapPosition, number> = { QB: 31, RB: 60, WR: 75, TE: 32 };
const BREAKOUT_LAST: Record<MapPosition, number> = { QB: 28, RB: 60, WR: 75, TE: 30 };
const PLACES = 8;
const MISSED_GAMES = 3;
const FORM_LINES = ["scoring_up", "scoring_down", "long_slump"];

export interface MapPlayer {
  id: string; name: string; short: string; pos: MapPosition; nfl: string;
  owner: string; free: boolean; mine: boolean; out: boolean;
  games: number; average: number; total: number; recent: number | null; expected: number;
  // This week's nightly forecast. Null when there is none, when he is out, and for a QB who isn't expected to start.
  forecast: number | null;
  ranks: { average: number; total: number; recent: number | null; expected: number; forecast: number | null };
  // Season and forecast ranks among players with a forecast only; the breakout sign was tested on these.
  forecastPool: { average: number; forecast: number } | null;
  overall: { average: number; expected: number };
  // How many players on teams at his position he is expected to outscore, out of how many.
  beats: number; owned: number;
  marks: Record<MapView, boolean>;
  // 1 rising, -1 falling, 0 neither; only for marked players.
  arrows: Record<MapView, -1 | 0 | 1>;
}
export interface PlayerMap {
  players: MapPlayer[];
  // Expected PPG of the middle player on a team at each position; null when no one there is on a team.
  typical: Record<MapPosition, number | null>;
  hasForecast: boolean; hasForm: boolean;
}

// Ranks from 1, highest first; ties keep the order of player ids. Players without the value get no rank.
function rankBy<T extends { id: string }>(list: T[], value: (x: T) => number | null): Map<string, number> {
  const known = list.flatMap((x) => { const v = value(x); return v === null ? [] : [{ id: x.id, v }]; });
  return new Map(known.sort((a, b) => b.v - a.v || cmpId(a.id, b.id)).map((x, i) => [x.id, i + 1]));
}

export function playerMap(m: Model, data: CheckData, team: string): PlayerMap {
  const nightly = m.availability?.forecast?.week === m.current ? m.availability.forecast.entries : null;
  const starterAt = data.fundamentals?.stats.QB?.findIndex((s) => s.key === "is_starter") ?? -1;
  const forecastOf = (p: Player): number | null => {
    const entry = nightly?.[p.id];
    if (!entry || isOut(m, p)) return null;
    if (p.pos === "QB" && (starterAt < 0 || fundamentalsFor(data.fundamentals!, p.id)?.stats[starterAt]?.[0] !== 1)) return null;
    return entry.model;
  };
  const typical: PlayerMap["typical"] = { QB: null, RB: null, WR: null, TE: null };
  const players: MapPlayer[] = [];
  for (const pos of MAP_POSITIONS) {
    const list = m.players.filter((p) => p.pos === pos && p.games >= MAP_MIN_GAMES && p.actual !== null && p.blendedExpected !== null)
      .map((p) => ({ p, id: p.id, average: p.actual!, total: p.actual! * p.games, recent: p.recent, expected: p.blendedExpected!, forecast: forecastOf(p) }));
    const average = rankBy(list, (x) => x.average), total = rankBy(list, (x) => x.total), recent = rankBy(list, (x) => x.recent), expected = rankBy(list, (x) => x.expected);
    const pool = list.filter((x) => x.forecast !== null), poolAverage = rankBy(pool, (x) => x.average), forecast = rankBy(pool, (x) => x.forecast);
    const owned = list.filter((x) => x.p.owner !== "0").map((x) => x.expected).sort((a, b) => a - b);
    typical[pos] = owned.length ? owned[Math.floor(owned.length / 2)] : null;
    for (const x of list) {
      const { p } = x, r = average.get(x.id)!, next = expected.get(x.id)!, free = p.owner === "0";
      const inPool = x.forecast === null ? null : { average: poolAverage.get(x.id)!, forecast: forecast.get(x.id)! };
      const beats = owned.filter((v) => v < x.expected).length;
      const breakout = !!inPool && inPool.average > STARTABLE[pos] && inPool.average <= BREAKOUT_LAST[pos] && inPool.average - inPool.forecast >= PLACES;
      const form = formFor(data, p).find((l) => FORM_LINES.includes(l.key));
      const up = r - next >= PLACES && next <= SHOWN[pos], down = next - r >= PLACES && r <= STARTABLE[pos] * 1.5;
      // His team's games so far: one fewer once its bye has passed.
      const played = m.current - 1 - (p.bye > 0 && p.bye < m.current ? 1 : 0);
      const missed = played - p.games >= MISSED_GAMES && r <= STARTABLE[pos] && total.get(x.id)! - r >= PLACES;
      if (r > SHOWN[pos] && next > SHOWN[pos] && !breakout) continue;
      players.push({
        id: p.id, name: p.name, short: shortName(p.name), pos, nfl: p.nfl, owner: p.owner, free, mine: p.owner === team, out: isOut(m, p),
        games: p.games, average: x.average, total: x.total, recent: x.recent, expected: x.expected, forecast: x.forecast,
        ranks: { average: r, total: total.get(x.id)!, recent: recent.get(x.id) ?? null, expected: next, forecast: inPool?.forecast ?? null },
        forecastPool: inPool, overall: { average: 0, expected: 0 }, beats, owned: owned.length,
        marks: { breakout, best: free && owned.length > 0 && beats >= owned.length / 4, form: !!form, ranks: up || down, points: missed || total.get(x.id)! <= 5 },
        arrows: { breakout: breakout ? 1 : 0, best: 0, form: !form ? 0 : form.tone === "good" ? 1 : -1, ranks: up ? 1 : down ? -1 : 0, points: 0 },
      });
    }
  }
  // Every position together, for the rank map of all positions.
  const average = rankBy(players, (p) => p.average), expected = rankBy(players, (p) => p.expected);
  for (const p of players) p.overall = { average: average.get(p.id)!, expected: expected.get(p.id)! };
  return { players, typical, hasForecast: !!nightly, hasForm: !!data.fundamentals };
}

interface MapText { label: string; summary: string; across: string; up: string; line: string | null; how: string; note: string }
export const MAP_VIEWS: Record<MapView, MapText> = {
  breakout: {
    label: "Breakout watch", summary: "Who the forecast likes more than his season so far", across: "Points a game this season", up: "This week's forecast", line: "Same as his season",
    how: "Above the line, the forecast expects more than he has scored. Big marks are players forecast at least 8 places above their season rank.",
    note: "In 2021–2026, 33% of players flagged like this scored like starters over their next four games. Similar players without the flag: 20%.",
  },
  best: {
    label: "Best available", summary: "Free agents better than players on teams", across: "Points a game this season", up: "Expected PPG from here", line: "Typical player on a team",
    how: "The higher he is, the more points a game he should score from here. Big stars beat at least a quarter of the players on teams at their position.", note: "",
  },
  form: {
    label: "Hot and cold", summary: "Last 3 games against the season", across: "Points a game this season", up: "Points a game, last 3", line: "Same as his season",
    how: "Above the line, he is scoring more lately. Big marks changed enough for the app to point it out.",
    note: "A hot streak alone isn't a good breakout sign, unless he's also getting more work.",
  },
  ranks: {
    label: "Position ranks", summary: "Where he ranks now and from here", across: "Season rank", up: "Rank from here (Expected PPG)", line: "Same rank",
    how: "Number 1 is at the top right. Above the line, he should climb. Big marks should move at least 8 places.", note: "",
  },
  points: {
    label: "Fantasy points", summary: "Season total against points a game", across: "Total fantasy points", up: "Points a game", line: null,
    how: "Farther right, more points this season. Higher, more points a game. Big marks are the top 5 in total, or score like starters but have missed games.", note: "",
  },
};
export const mapViewIds = Object.keys(MAP_VIEWS) as MapView[];

export interface MapChoice { by: MapView; position: MapPosition | "All"; show: string }
// The saved choice; anything unknown, or a team no longer in the league, falls back to the first option.
export function readMapChoice(filters: Record<string, string>, teamIds: string[]): MapChoice {
  const by = mapViewIds.find((v) => v === filters.scoutingMapBy) ?? "breakout";
  const position = [...MAP_POSITIONS, "All" as const].find((p) => p === filters.scoutingMapPosition) ?? "RB";
  const saved = filters.scoutingMapShow ?? "", show = ["free", "owned"].includes(saved) || teamIds.includes(saved) ? saved : "all";
  return { by, position, show };
}
export const isShown = (p: MapPlayer, show: string) => show === "all" || (show === "free" ? p.free : show === "owned" ? !p.free : p.owner === show);

export interface MapDot { player: MapPlayer; x: number; y: number; marked: boolean; arrow: -1 | 0 | 1 }
// The chosen map's dots in the map's own units. A player without one of the two numbers isn't on that map.
export function mapDots(map: PlayerMap, by: MapView, position: MapChoice["position"]): MapDot[] {
  const at = (p: MapPlayer): [number, number | null] =>
    by === "breakout" ? [p.average, p.forecast] : by === "best" ? [p.average, p.expected] : by === "form" ? [p.average, p.recent]
      : by === "points" ? [p.total, p.average] : position === "All" ? [p.overall.average, p.overall.expected] : [p.ranks.average, p.ranks.expected];
  return map.players.flatMap((player) => {
    const [x, y] = at(player);
    return y === null || (position !== "All" && player.pos !== position) ? [] : [{ player, x, y, marked: player.marks[by], arrow: player.arrows[by] }];
  });
}

// The player a typed name points to: the best-ranked match on this map, looking at the chosen position first. Null under 2 letters.
export function findOnMap(map: PlayerMap, by: MapView, position: MapChoice["position"], text: string): MapPlayer | null {
  const query = text.trim().toLowerCase();
  if (query.length < 2) return null;
  const matches = mapDots(map, by, "All").map((d) => d.player).filter((p) => p.name.toLowerCase().includes(query)).sort((a, b) => a.ranks.average - b.ranks.average || cmpId(a.id, b.id));
  return matches.find((p) => position === "All" || p.pos === position) ?? matches[0] ?? null;
}

export function mapTitle(dots: MapDot[], by: MapView, position: MapChoice["position"]): string {
  const marked = dots.filter((d) => d.marked), free = marked.filter((d) => d.player.free).length;
  const found = by === "best" ? `${free} free agent${free === 1 ? "" : "s"} to look at`
    : `${marked.length} to look at, ${free} of them ${free === 1 ? "a free agent" : "free agents"}`;
  return `${MAP_VIEWS[by].label}: ${position === "All" ? "all positions" : `${position}s`} · ${found}`;
}

// Why a map is empty or has no big marks; null when nothing is missing.
export function mapNotice(map: PlayerMap, by: MapView): string | null {
  if (!map.players.length) return `The map needs players with at least ${MAP_MIN_GAMES} games.`;
  if (by === "breakout" && !map.hasForecast) return "Breakout watch needs this week's forecast, which isn't loaded or is turned off in Settings. The other maps still work.";
  if (by === "form" && !map.hasForm) return "This week's stats file isn't loaded, so no one is marked.";
  return null;
}

export const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
// Why he stands out on this map, in one sentence; empty when there is nothing to say.
export function mapReason(p: MapPlayer, by: MapView): string {
  if (by === "breakout" && p.marks.breakout) return `Among ${p.pos}s expected to play, he ranks ${ordinal(p.forecastPool!.average)} for the season. The forecast has him ${ordinal(p.forecastPool!.forecast)}.`;
  if (by === "best" && p.free && p.owned) return `Expected to outscore ${p.beats} of the ${p.owned} ${p.pos}s on teams.`;
  if (by === "ranks" && p.arrows.ranks) return `Should ${p.arrows.ranks > 0 ? "climb" : "slip"} from ${ordinal(p.ranks.average)} to ${ordinal(p.ranks.expected)}.`;
  if (by === "points" && p.marks.points && p.ranks.total - p.ranks.average >= PLACES) return `Only ${p.games} games: ${ordinal(p.ranks.average)} in points a game, ${ordinal(p.ranks.total)} in total.`;
  return "";
}
// The first two form lines and warnings from his player card.
export function mapLines(m: Model, data: CheckData, id: string): { title: string; good: boolean }[] {
  const p = m.byId.get(id);
  return p ? [...formFor(data, p).map((x) => ({ title: x.title, good: x.tone === "good" })), ...signsFor(m, data, p).map((x) => ({ title: x.title, good: x.level === "good" }))].slice(0, 2) : [];
}
