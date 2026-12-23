import { teamCode } from "../availability";
import { cmpId, num, str } from "../contracts";
import { bigGameText, chanceText, MAX_CHANCE, poolSize, shownChance, STARTABLE, weekRatings, type Teammate, type WeekRating, type WeekRatings } from "../breakout-games";
import { fundamentalsFor, shortName, signedPoints } from "../fundamentals";
import { hasNoTeam } from "../mppg";
import { formFor, isOut, signsFor, type CheckData } from "../start-check";
import type { Model, Player } from "../valuation";
import { TEAMS } from "./things-to-know";

// The Scouting map (approved scouting-map proposal). It places and marks players; no rating, forecast or verdict changes.
export const MAP_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type MapPosition = (typeof MAP_POSITIONS)[number];
// "week", "bigGame" and "trend" are the approved weekly-charts proposal.
export type MapView = "week" | "bigGame" | "trend" | "breakout" | "best" | "ranks" | "points";
export const MAP_MIN_GAMES = 4;
// The ranks the map shows, and the last season rank the breakout sign was tested on.
const SHOWN: Record<MapPosition, number> = { QB: 31, RB: 60, WR: 75, TE: 32 };
const BREAKOUT_LAST: Record<MapPosition, number> = { QB: 28, RB: 60, WR: 75, TE: 30 };
const PLACES = 8;
const MISSED_GAMES = 3;
// Trending: 6 games, so 3 recent games face at least 3 earlier ones. His last game must be one of his team's last 2 (a bye isn't a game),
// so one missed game is allowed (approved unavailable-players proposal).
const TREND_GAMES = 6, TREND_TEAM_GAMES = 2, TREND_CHANGE = 4, TREND_REACH = 1.5;
// The top of the chance axis, just above the highest chance shown.
export const BIG_GAME_TOP = 0.27;

export interface MapPlayer {
  id: string; name: string; short: string; pos: MapPosition; nfl: string;
  // noTeam: not on an NFL team (FA in the workbook).
  owner: string; free: boolean; mine: boolean; out: boolean; noTeam: boolean;
  games: number; average: number; total: number; recent: number | null; expected: number;
  // This week's nightly forecast. Null when there is none, when he is out, and for a QB who isn't expected to start.
  forecast: number | null;
  ranks: { average: number; total: number; recent: number | null; expected: number; forecast: number | null };
  // Season and forecast ranks among players with a forecast only; the breakout sign was tested on these.
  forecastPool: { average: number; forecast: number } | null;
  overall: { average: number; expected: number };
  // How many players on teams at his position he is expected to outscore, out of how many.
  beats: number; owned: number;
  // On the season's maps: inside the shown ranks, or a rising player.
  season: boolean;
  // This week's ratings; null when he is out or a number is missing.
  week: WeekRating | null;
  // His last 3 games against the ones before; null without enough games. hot and cold: which side of Trending he is on.
  trend: { before: number; change: number; hot: boolean; cold: boolean } | null;
  marks: Record<MapView, boolean>;
  // 1 rising, -1 falling, 0 neither; only for marked players.
  arrows: Record<MapView, -1 | 0 | 1>;
}
export interface PlayerMap {
  players: MapPlayer[];
  // Expected PPG of the middle player on a team at each position; null when no one there is on a team.
  typical: Record<MapPosition, number | null>;
  hasForecast: boolean; week: WeekRatings;
}

// Ranks from 1, highest first; ties keep the order of player ids. Players without the value get no rank.
function rankBy<T extends { id: string }>(list: T[], value: (x: T) => number | null): Map<string, number> {
  const known = list.flatMap((x) => { const v = value(x); return v === null ? [] : [{ id: x.id, v }]; });
  return new Map(known.sort((a, b) => b.v - a.v || cmpId(a.id, b.id)).map((x, i) => [x.id, i + 1]));
}

// The last week each player played, from the workbook's game history.
function lastWeeks(m: Model): Map<string, number> {
  const last = new Map<string, number>();
  for (const row of m.dataset.tables.ModelHistory) {
    const week = num(row.Week), id = str(row.PlayerID);
    if (num(row.Games) > 0 && week < m.current && week > (last.get(id) ?? 0)) last.set(id, week);
  }
  return last;
}

// sitting: the players you marked as sitting on Breakout games. now decides whose game has started.
export function playerMap(m: Model, data: CheckData, team: string, now: number, sitting: ReadonlySet<string> = new Set()): PlayerMap {
  const ratings = weekRatings(m, data, now, sitting), played = lastWeeks(m);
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
    // Ranks for Trending count only players who have played lately.
    const teamWeeks = (p: Player) => { const weeks: number[] = []; for (let w = m.current - 1; w > 0 && weeks.length < TREND_TEAM_GAMES; w--) if (w !== p.bye) weeks.push(w); return weeks; };
    const trends = list.flatMap((x) => x.recent !== null && x.p.games >= TREND_GAMES && teamWeeks(x.p).includes(played.get(x.id) ?? 0)
      ? [{ id: x.id, recent: x.recent, before: (x.total - 3 * x.recent) / (x.p.games - 3) }] : []);
    const trendOf = new Map(trends.map((x) => [x.id, x])), recentRank = rankBy(trends, (x) => x.recent), beforeRank = rankBy(trends, (x) => x.before);
    typical[pos] = owned.length ? owned[Math.floor(owned.length / 2)] : null;
    for (const x of list) {
      const { p } = x, r = average.get(x.id)!, next = expected.get(x.id)!, free = p.owner === "0";
      const inPool = x.forecast === null ? null : { average: poolAverage.get(x.id)!, forecast: forecast.get(x.id)! };
      const beats = owned.filter((v) => v < x.expected).length;
      const breakout = !!inPool && inPool.average > STARTABLE[pos] && inPool.average <= BREAKOUT_LAST[pos] && inPool.average - inPool.forecast >= PLACES;
      const up = r - next >= PLACES && next <= SHOWN[pos], down = next - r >= PLACES && r <= STARTABLE[pos] * 1.5;
      // His team's games so far: one fewer once its bye has passed.
      const teamGames = m.current - 1 - (p.bye > 0 && p.bye < m.current ? 1 : 0);
      const missed = teamGames - p.games >= MISSED_GAMES && r <= STARTABLE[pos] && total.get(x.id)! - r >= PLACES;
      const season = r <= SHOWN[pos] || next <= SHOWN[pos] || breakout, week = ratings.players.get(p.id) ?? null, t = trendOf.get(p.id);
      const change = t ? t.recent - t.before : 0, reach = STARTABLE[pos] * TREND_REACH;
      const trend = t ? {
        before: t.before, change, cold: beforeRank.get(p.id)! <= reach && change <= -TREND_CHANGE,
        hot: recentRank.get(p.id)! <= STARTABLE[pos] || (recentRank.get(p.id)! <= reach && change >= TREND_CHANGE),
      } : null;
      const noTeam = hasNoTeam(p), away = isOut(m, p) || noTeam;
      const weekly = !!week && (week.bigGame !== null || week.ranks.mppg <= SHOWN[pos] || week.ranks.fundamentals <= SHOWN[pos]);
      if (!season && !weekly && !trend?.hot && !trend?.cold) continue;
      players.push({
        id: p.id, name: p.name, short: shortName(p.name), pos, nfl: p.nfl, owner: p.owner, free, mine: p.owner === team, out: isOut(m, p), noTeam,
        games: p.games, average: x.average, total: x.total, recent: x.recent, expected: x.expected, forecast: x.forecast,
        ranks: { average: r, total: total.get(x.id)!, recent: recent.get(x.id) ?? null, expected: next, forecast: inPool?.forecast ?? null },
        forecastPool: inPool, overall: { average: 0, expected: 0 }, beats, owned: owned.length, season, week, trend,
        marks: {
          week: !!week?.startable.mppg && week.startable.fundamentals, bigGame: !!week?.bigGame?.signs.length, trend: !away && !!trend && Math.abs(trend.change) >= TREND_CHANGE,
          breakout, best: !noTeam && free && owned.length > 0 && beats >= owned.length / 4, ranks: !noTeam && (up || down), points: missed || total.get(x.id)! <= 5,
        },
        arrows: { week: 0, bigGame: 0, trend: 0, breakout: breakout ? 1 : 0, best: 0, ranks: noTeam ? 0 : up ? 1 : down ? -1 : 0, points: 0 },
      });
    }
  }
  // Every position together, for the rank map of all positions.
  const average = rankBy(players.filter((p) => p.season), (p) => p.average), expected = rankBy(players.filter((p) => p.season), (p) => p.expected);
  for (const p of players) if (p.season) p.overall = { average: average.get(p.id)!, expected: expected.get(p.id)! };
  return { players, typical, hasForecast: !!nightly, week: ratings };
}

interface MapText { group: "This week" | "The season"; label: string; summary: string; across: string; up: string; line: string | null; how: string; note: string; big?: string }
export const MAP_VIEWS: Record<MapView, MapText> = {
  week: {
    group: "This week", label: "Best of the week", summary: "Who should score the most this week", across: "MPPG this week", up: "Fundamentals score", line: "Startable by both ↑", big: "startable by both",
    how: "The best plays are at the top right, where MPPG and fundamentals agree. Big marks are startable by both.",
    note: "In 2022–2026, players rated startable by both finished startable 60% of the time. With only one of the two, it was 43–44%. The test used the nightly forecast in place of MPPG.",
  },
  bigGame: {
    group: "This week", label: "Breakout games", summary: "Who could blow past his forecast this week", across: "MPPG this week", up: "Chance of a big game", line: null, big: "has a breakout sign",
    how: "A big game is a startable score that beats his forecast by at least 8. Higher means likelier. Big marks have a breakout sign.",
    note: "In 2022–2026, the five highest at each position had a big game 22% of the time. Other players with the same forecast: 17%. Even the best picks miss about four times in five. At TE, the order did no better than the forecast, so trust the signs more.",
  },
  trend: {
    group: "This week", label: "Trending", summary: "Who is scoring the most lately", across: "Points a game, last 3", up: "Change from before", line: "Same as before", big: "changed by 4 or more",
    how: "Farther right, more points lately. Higher, a bigger jump from before. Steady stars sit at the bottom right and surprises at the top.",
    note: "Hot streaks often fade. Check Breakout games or Best available before you act on one.",
  },
  breakout: {
    group: "The season", label: "Rising players", summary: "Who the forecast likes more than his season so far", across: "Points a game this season", up: "This week's forecast", line: "Same as his season",
    how: "Above the line, the forecast expects more than he has scored. Big marks are players forecast at least 8 places above their season rank.",
    note: "In 2021–2026, 33% of players flagged like this scored like starters over their next four games. Similar players without the flag: 20%.",
  },
  best: {
    group: "The season", label: "Best available", summary: "Free agents better than players on teams", across: "Points a game this season", up: "Expected PPG from here", line: "Typical player on a team",
    how: "The higher he is, the more points a game he should score from here. Big stars beat at least a quarter of the players on teams at their position.", note: "",
  },
  ranks: {
    group: "The season", label: "Position ranks", summary: "Where he ranks now and from here", across: "Season rank", up: "Rank from here (Expected PPG)", line: "Same rank",
    how: "Number 1 is at the top right. Above the line, he should climb. Big marks should move at least 8 places.", note: "",
  },
  points: {
    group: "The season", label: "Fantasy points", summary: "Season total against points a game", across: "Total fantasy points", up: "Points a game", line: null,
    how: "Farther right, more points this season. Higher, more points a game. Big marks are the top 5 in total, or score like starters but have missed games.", note: "",
  },
};
export const COOLING_HOW = "Players who used to score well and have dropped by at least 4 points a game. The lower he is, the bigger the drop.";
export const mapViewIds = Object.keys(MAP_VIEWS) as MapView[];

export interface MapChoice { by: MapView; position: MapPosition | "All"; show: string; cooling: boolean }
// The saved choice; anything unknown, or a team no longer in the league, falls back to the first option.
export function readMapChoice(filters: Record<string, string>, teamIds: string[]): MapChoice {
  // "Hot and cold" became Trending.
  const by = mapViewIds.find((v) => v === (filters.scoutingMapBy === "form" ? "trend" : filters.scoutingMapBy)) ?? "week";
  const saved = [...MAP_POSITIONS, "All" as const].find((p) => p === filters.scoutingMapPosition) ?? "RB";
  const wanted = filters.scoutingMapShow ?? "", show = ["free", "owned"].includes(wanted) || teamIds.includes(wanted) ? wanted : "all";
  // Breakout games has no quarterbacks; the saved position stays for the other maps.
  return { by, position: by === "bigGame" && saved === "QB" ? "WR" : saved, show, cooling: filters.scoutingMapCooling === "on" };
}
// Faded on this map: on Trending, out or not on an NFL team; on Best available and Position ranks, not on an NFL team. A faded
// player keeps his dot but gets no big mark and isn't in the list or the title's counts (approved unavailable-players proposal).
export const isFaded = (p: Pick<MapPlayer, "out" | "noTeam">, by: MapView) => by === "trend" ? p.out || p.noTeam : (by === "best" || by === "ranks") && p.noTeam;
// After his name, wherever the map names him.
export const awayText = (p: Pick<MapPlayer, "out" | "noTeam">) => p.noTeam ? " (no team)" : p.out ? " (out)" : "";
export const FADED_LEGEND: Partial<Record<MapView, string>> = { trend: "Faded: out or not on an NFL team", best: "Faded: not on an NFL team", ranks: "Faded: not on an NFL team" };
export const isShown = (p: Pick<MapPlayer, "free" | "owner">, show: string) => show === "all" || (show === "free" ? p.free : show === "owned" ? !p.free : p.owner === show);

// Whether his game this week has started. Only Best of the week and Breakout games use it.
export const hasPlayed = (p: MapPlayer) => !!p.week?.played;
// What happened, for his card; empty before kickoff.
export function playedText(p: MapPlayer): string {
  const played = p.week?.played;
  if (!played) return "";
  if (played.score !== null) return `He scored ${played.score.toFixed(1)} this week. MPPG was ${p.week!.mppg.toFixed(1)}.`;
  return played.ready ? "Your workbook has no score for him this week." : "His game has started. Import a newer workbook after it ends to see his score.";
}
export const PLAYED_LEGEND = "Faded: game started, with his score";

// How many points better or worse his fundamentals are than usual for players at his position with his MPPG (approved
// map-for-your-team proposal): the distance from the straight line through that position's players on Best of the week.
export function fundamentalsEdge(list: { pos: MapPosition; mppg: number; fundamentals: number }[]): (p: { pos: MapPosition; mppg: number; fundamentals: number }) => number {
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
  const lines = new Map(MAP_POSITIONS.map((pos) => {
    const own = list.filter((p) => p.pos === pos), x = mean(own.map((p) => p.mppg)), y = mean(own.map((p) => p.fundamentals)), spread = own.reduce((sum, p) => sum + (p.mppg - x) ** 2, 0);
    return [pos, { x, y, slope: spread > 0 ? own.reduce((sum, p) => sum + (p.mppg - x) * (p.fundamentals - y), 0) / spread : 0 }] as const;
  }));
  return (p) => { const { x, y, slope } = lines.get(p.pos)!; return p.fundamentals - (y + slope * (p.mppg - x)); };
}

export function edgeOf(map: PlayerMap, p: MapPlayer): number | null {
  if (!p.week) return null;
  const shown = map.players.filter((x) => x.week && (x.week.ranks.mppg <= SHOWN[x.pos] || x.week.ranks.fundamentals <= SHOWN[x.pos]));
  if (!shown.some((x) => x.id === p.id)) return null;
  const edge = fundamentalsEdge(shown.map((x) => ({ pos: x.pos, mppg: x.week!.mppg, fundamentals: x.week!.fundamentals })));
  return edge({ pos: p.pos, mppg: p.week.mppg, fundamentals: p.week.fundamentals });
}

export function edgeText(edge: number | null): string {
  if (edge === null) return "";
  const points = signedPoints(edge);
  if (edge >= 0.5) return `Fundamentals edge ${points}: better than usual for his MPPG.`;
  if (edge <= -0.5) return `Fundamentals edge ${points}: worse than usual for his MPPG.`;
  return `Fundamentals edge ${points.replace(/^\+/, "")}: about usual for his MPPG.`;
}

export interface MapDot { player: MapPlayer; x: number; y: number; marked: boolean; arrow: -1 | 0 | 1 }
// The chosen map's dots in the map's own units. A player without one of the two numbers isn't on that map.
export function mapDots(map: PlayerMap, by: MapView, position: MapChoice["position"], cooling = false): MapDot[] {
  const at = (p: MapPlayer): [number, number | null] =>
    by === "week" ? [p.week?.mppg ?? 0, p.week && (p.week.ranks.mppg <= SHOWN[p.pos] || p.week.ranks.fundamentals <= SHOWN[p.pos]) ? p.week.fundamentals : null]
      : by === "bigGame" ? [p.week?.mppg ?? 0, p.week?.bigGame ? shownChance(p.week.bigGame) : null]
      : by === "trend" ? [p.recent ?? 0, p.trend && (cooling ? p.trend.cold : p.trend.hot) ? p.trend.change : null]
      : !p.season ? [0, null] : by === "breakout" ? [p.average, p.forecast] : by === "best" ? [p.average, p.expected] : by === "points" ? [p.total, p.average] : position === "All" ? [p.overall.average, p.overall.expected] : [p.ranks.average, p.ranks.expected];
  return map.players.flatMap((player) => {
    const [x, y] = at(player);
    return y === null || (position !== "All" && player.pos !== position) ? [] : [{ player, x, y, marked: player.marks[by], arrow: player.arrows[by] }];
  });
}

// Find a player (approved map-side-lists proposal): up to 8 names, only from the dots this map, position and Show choice put on
// the chart. A name that starts with what you typed, or has a word that does, comes first; then the map's own order. Nothing
// under 2 letters. Picking one never changes the position or Show.
export const SUGGESTIONS = 8;
export function matchOrder<T extends { name: string }>(list: T[], text: string): T[] {
  const query = text.trim().toLowerCase();
  if (query.length < 2) return [];
  const score = (name: string) => { const n = name.toLowerCase(); return n.startsWith(query) ? 0 : n.split(/[\s.'-]+/).some((w) => w.startsWith(query)) ? 1 : n.includes(query) ? 2 : 3; };
  return list.map((x, i) => ({ x, i, s: score(x.name) })).filter((r) => r.s < 3).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, SUGGESTIONS).map((r) => r.x);
}
export function mapSuggestions(map: PlayerMap, by: MapView, position: MapChoice["position"], show: string, text: string, cooling = false): MapPlayer[] {
  return matchOrder(mapDots(map, by, position, cooling).map((d) => d.player).filter((p) => isShown(p, show)).sort(listOrder(by, cooling)), text);
}

// Why a name isn't among the suggestions. m: every player in the league, including those the map leaves out.
export function notFoundText(m: Model, map: PlayerMap, by: MapView, position: MapChoice["position"], show: string, text: string, cooling = false): string {
  const query = text.trim(), found = matchOrder(m.players.filter((p) => p.games > 0 || p.owner !== "0").sort((a, b) => b.games - a.games || cmpId(a.id, b.id)), query)[0]
    ?? matchOrder(m.players, query)[0];
  if (!found) return `No one here matches "${query}".`;
  const name = found.name, on = map.players.find((p) => p.id === found.id), label = MAP_VIEWS[by].label;
  if (!(MAP_POSITIONS as readonly string[]).includes(found.pos)) return `${name} is a ${found.pos}. The map has QBs, RBs, WRs and TEs.`;
  if (by === "bigGame" && found.pos === "QB") return `${name} is a QB. Breakout games has no quarterbacks.`;
  if (position !== "All" && found.pos !== position) return `${name} is a ${found.pos}. Choose ${found.pos} or All to find him.`;
  if (on && mapDots(map, by, position, cooling).some((d) => d.player.id === found.id)) return `Show is hiding ${name}. Choose Everyone to find him.`;
  const weekly = by === "week" || by === "bigGame";
  if (isOut(m, found) && (weekly || by === "breakout")) return `${name} is out this week.`;
  if (weekly && found.bye === m.current) return `${name}'s team is on bye this week.`;
  if (!weekly && found.games < MAP_MIN_GAMES) return `${name} has played ${found.games} ${found.games === 1 ? "game" : "games"}. The map needs ${MAP_MIN_GAMES}.`;
  if ((by === "bigGame" || by === "breakout") && (!on || on.forecast === null)) return `${name} has no forecast this week.`;
  if (by === "trend") return !on?.trend ? `${name} isn't on ${label}. It needs 6 games, and his last game must be one of his team's last 2.`
    : cooling ? `${name} hasn't cooled off. Turn off Cooling off to find him.` : on.trend.cold ? `${name} is cooling off. Turn on Cooling off to find him.`
    : `${name} isn't on ${label}. His scoring hasn't changed enough.`;
  return `${name} isn't on ${label}. He's outside the ranks it shows.`;
}

export function mapTitle(dots: MapDot[], by: MapView, position: MapChoice["position"], cooling = false): string {
  const where = position === "All" ? "all positions" : `${position}s`, freeOf = (list: MapDot[]) => list.filter((d) => d.player.free).length;
  if (by === "trend") { const counted = dots.filter((d) => !isFaded(d.player, by)); return `${cooling ? "Cooling off" : MAP_VIEWS.trend.label}: ${where} · ${counted.length} player${counted.length === 1 ? "" : "s"}, ${freeOf(counted)} of them free`; }
  const marked = dots.filter((d) => d.marked), free = freeOf(marked);
  if (by === "week" || by === "bigGame") {
    // The counts are for players you can still use.
    const left = marked.filter((d) => !hasPlayed(d.player)), gone = marked.length - left.length;
    if (dots.length && dots.every((d) => hasPlayed(d.player))) return `${MAP_VIEWS[by].label}: ${where} · every game has started`;
    return `${MAP_VIEWS[by].label}: ${where} · ${left.length} ${by === "week" ? "startable by both" : "with a sign"}, ${freeOf(left)} of them free${gone ? ` · ${gone} more already started` : ""}`;
  }
  const found = by === "best" ? `${free} free agent${free === 1 ? "" : "s"} to look at`
    : `${marked.length} to look at, ${free} of them ${free === 1 ? "a free agent" : "free agents"}`;
  return `${MAP_VIEWS[by].label}: ${where} · ${found}`;
}

// Why a map is empty or has no big marks; null when nothing is missing.
export function mapNotice(map: PlayerMap, by: MapView): string | null {
  if (!map.players.length) return `The map needs players with at least ${MAP_MIN_GAMES} games.`;
  if (by === "breakout" && !map.hasForecast) return "Rising players needs this week's forecast, which isn't loaded or is turned off in Settings. The other maps still work.";
  if ((by === "week" || by === "bigGame") && !map.week.players.size) return `${MAP_VIEWS[by].label} needs this week's fundamentals, which aren't loaded. The other maps still work.`;
  if (by === "bigGame" && !map.week.hasForecast) return "Breakout games needs this week's forecast, which isn't loaded or is turned off in Settings. The other maps still work.";
  if (by === "bigGame" && !map.week.hasFacts) return "Breakout games starts after the next nightly update. The other maps still work.";
  return null;
}

export const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
// Why he stands out on this map, in one sentence; empty when there is nothing to say.
export function mapReason(p: MapPlayer, by: MapView): string {
  if (isFaded(p, by)) return p.noTeam ? "Not on an NFL team, so he isn't counted here." : "Out this week, so he isn't counted as trending.";
  if (by === "week" && p.week) {
    const { startable: s, ranks } = p.week;
    return s.mppg && s.fundamentals ? `Startable by both: ${p.pos} ${ranks.mppg} in MPPG, ${p.pos} ${ranks.fundamentals} in fundamentals.` : s.mppg ? "Startable by MPPG only." : s.fundamentals ? "Startable by fundamentals only." : "";
  }
  if (by === "bigGame" && p.week?.bigGame?.below) return `${bigGameText(p.week.bigGame, p.pos)} chance of a big game. His forecast ranks below the top ${poolSize(p.pos)} ${p.pos}s, so this chance was tested separately.`;
  if (by === "bigGame" && p.week?.bigGame) return `${chanceText(p.week.bigGame.chance)} chance of a big game. Usually ${chanceText(p.week.bigGame.usual)} with his forecast.`;
  if (by === "trend" && p.trend) return `${p.trend.before.toFixed(1)} a game before, ${p.recent!.toFixed(1)} over his last 3.`;
  if (by === "breakout" && p.marks.breakout) return `Among ${p.pos}s expected to play, he ranks ${ordinal(p.forecastPool!.average)} for the season. The forecast has him ${ordinal(p.forecastPool!.forecast)}.`;
  if (by === "best" && p.free && p.owned) return `Expected to outscore ${p.beats} of the ${p.owned} ${p.pos}s on teams.`;
  if (by === "ranks" && p.arrows.ranks) return `Should ${p.arrows.ranks > 0 ? "climb" : "slip"} from ${ordinal(p.ranks.average)} to ${ordinal(p.ranks.expected)}.`;
  if (by === "points" && p.marks.points && p.ranks.total - p.ranks.average >= PLACES) return `Only ${p.games} games: ${ordinal(p.ranks.average)} in points a game, ${ordinal(p.ranks.total)} in total.`;
  return "";
}
// Breakout games: what the betting lines expect from his team, for his list row and his card. Empty without a line.
export const teamPointsTag = (p: MapPlayer) => p.week?.teamPoints ? ` · team ${p.week.teamPoints.expected.toFixed(1)}` : "";
export function teamPointsText(p: MapPlayer): string {
  const points = p.week?.teamPoints, name = (TEAMS[teamCode(p.nfl)] ?? "His team").replace(/'s?$/, "");
  if (!points) return "";
  return `${name[0].toUpperCase()}${name.slice(1)} ${name.startsWith("the ") ? "are" : "is"} expected to score ${points.expected.toFixed(1)}. The average team this week: ${points.average.toFixed(1)}.`;
}
// The first two form lines and warnings from his player card.
export function mapLines(m: Model, data: CheckData, id: string): { title: string; good: boolean }[] {
  const p = m.byId.get(id);
  return p ? [...formFor(data, p).map((x) => ({ title: x.title, good: x.tone === "good" })), ...signsFor(m, data, p).map((x) => ({ title: x.title, good: x.level === "good" }))].slice(0, 2) : [];
}

// The ranked list beside Breakout games, likeliest first; started picks the players whose games have begun. why: his signs, or "Strong fundamentals" when they alone lift him.
// below: ranked below the tested pool; usual is empty and why says so.
export interface BigGameRow { player: MapPlayer; chance: string; usual: string; why: string; score: string; below: boolean }
export function bigGameList(map: PlayerMap, position: MapChoice["position"], show: string, started = false): BigGameRow[] {
  return mapDots(map, "bigGame", position).map((d) => d.player).filter((p) => isShown(p, show) && hasPlayed(p) === started)
    .sort(listOrder("bigGame"))
    .map((player) => {
      const big = player.week!.bigGame!, { chance, usual, signs, below } = big, lifted = Math.min(MAX_CHANCE, chance) - Math.min(MAX_CHANCE, usual) >= 0.03;
      const score = player.week!.played?.score ?? null;
      return {
        player, below, score: score === null ? "—" : score.toFixed(1), chance: bigGameText(big, player.pos), usual: below ? "" : chanceText(usual),
        why: below ? `Below the top ${poolSize(player.pos)}: tested separately` : signs.length ? signs.map((s) => s.title).join(" · ") : lifted ? "Strong fundamentals" : "",
      };
    });
}

// Each map's list order (approved map-side-lists proposal); ties keep the order of player ids.
const placesMoved = (p: MapPlayer) => p.ranks.average - p.ranks.expected;
const risen = (p: MapPlayer) => p.forecastPool ? p.forecastPool.average - p.forecastPool.forecast : 0;
export function listOrder(by: MapView, cooling = false): (a: MapPlayer, b: MapPlayer) => number {
  const key: (p: MapPlayer) => number = by === "week" ? (p) => p.week?.mppg ?? 0
    : by === "bigGame" ? (p) => p.week?.bigGame ? shownChance(p.week.bigGame) + p.week.bigGame.chance * 1e-6 : 0
    : by === "trend" ? (p) => (cooling ? -1 : 1) * (p.trend?.change ?? 0)
    : by === "breakout" ? risen : by === "best" ? (p) => p.expected : by === "ranks" ? (p) => Math.abs(placesMoved(p)) : (p) => p.total;
  return (a, b) => key(b) - key(a) || cmpId(a.id, b.id);
}

// The list beside every other map. value: the number on the right. detail: the line under his name. score: his points once his game has started.
export interface MapRow { player: MapPlayer; value: string; detail: string; score: string }
export const LIST_TITLES: Record<MapView, string> = {
  week: "Best plays this week", bigGame: "Likeliest big games", trend: "Hottest lately", breakout: "Biggest risers",
  best: "Best free agents", ranks: "Biggest moves", points: "Most points",
};
export const listTitle = (by: MapView, cooling = false) => by === "trend" && cooling ? "Cooling off fastest" : LIST_TITLES[by];
// Rows shown before "Show more", and the most "Show more" reaches.
export const LIST_FIRST = 8, LIST_MOST = 25;
const f1 = (x: number) => x.toFixed(1);
const signed = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(1)}`;
export function mapList(map: PlayerMap, by: Exclude<MapView, "bigGame">, position: MapChoice["position"], show: string, cooling = false, started = false): MapRow[] {
  // Rising players and Position ranks list only their big marks; Best available lists free agents whatever Show says.
  const keep = (d: MapDot) => !isFaded(d.player, by) && (by === "best" ? d.player.free : isShown(d.player, show)) && (by !== "breakout" && by !== "ranks" || d.marked)
    && (by !== "week" || hasPlayed(d.player) === started);
  const where = (p: MapPlayer) => position === "All" ? `${p.pos} · ` : "";
  return mapDots(map, by, position, cooling).filter(keep).map((d) => d.player).sort(listOrder(by, cooling)).map((p): MapRow => {
    const score = p.week?.played?.score ?? null, row = { player: p, score: score === null ? "—" : score.toFixed(1) };
    if (by === "week") return { ...row, value: f1(p.week!.mppg), detail: `${p.pos} v ${p.week!.opponent} · fundamentals ${f1(p.week!.fundamentals)}${p.marks.week ? " · Startable by both" : ""}` };
    if (by === "trend") return { ...row, value: f1(p.recent!), detail: `${where(p)}${f1(p.trend!.before)} a game before · ${signed(p.trend!.change)}` };
    if (by === "breakout") return { ...row, value: ordinal(p.forecastPool!.forecast), detail: `${where(p)}Season ${ordinal(p.forecastPool!.average)}, forecast ${ordinal(p.forecastPool!.forecast)}` };
    if (by === "best") return { ...row, value: f1(p.expected), detail: `${where(p)}Season ${f1(p.average)} · beats ${p.beats} of ${p.owned} ${p.pos}s on teams` };
    if (by === "ranks") { const moved = placesMoved(p); return { ...row, value: `${moved > 0 ? "▲" : "▼"} ${Math.abs(moved)}`, detail: `${where(p)}${ordinal(p.ranks.average)} now, ${ordinal(p.ranks.expected)} from here` }; }
    return { ...row, value: f1(p.total), detail: `${where(p)}${f1(p.average)} a game · ${p.games} ${p.games === 1 ? "game" : "games"}` };
  });
}
// The Questionable regulars you can mark as sitting, by name. Marked players stay in the list, so you can undo it.
export const mayHaveToSit = (map: PlayerMap, position: MapChoice["position"]): Teammate[] =>
  map.week.questionable.filter((x) => position === "All" || x.pos === position);
export const sittingText = (names: string[]) =>
  `If ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} sit` : `${names[0]} sits`}. This is your guess, and only this chart uses it.`;
