import type { NflverseData } from "../storage/nflverse-data";
import { teamCode } from "./availability";
import { cmpId, num } from "./contracts";
import { fundamentalsFor, shortName, type FundamentalsData, type FundamentalsRow } from "./fundamentals";
import { formationTemplate, slotLabels, type FormationSlot, type SlotKind } from "./lineup-optimizer";
import { irAssignments, roster, weeklyLineup } from "./lineups";
import { calculateMppg, hasNoTeam, NO_TEAM, type MppgResult } from "./mppg";
import { flexOnly, roleShort, roleStrength, roleText, smallRole, weakFor, type PlayerRoles } from "./player-roles";
import { byStart, isTossUp, slumpOf, slumpReason, SLUMP_MARGIN } from "./slump";
import type { Model, Player } from "./valuation";
import { formationLineup } from "./view/formation";
import { combineSpreads, outscoreProbability } from "./view/odds";

// The start check (approved start-check proposal): warns about the lineup you set and about a player you may add.
// It explains and warns only; MPPG, Optimize and every other number stay as they are.
export type WeatherData = NonNullable<NflverseData["weather"]>;
// roles: each player's job on his NFL team; without it there is no role advice.
export interface CheckData { fundamentals: FundamentalsData | null; weather: WeatherData | null; roles?: PlayerRoles | null }
export type Sign = NonNullable<FundamentalsRow["signs"]>[number];
export type FormLine = NonNullable<FundamentalsRow["form"]>[number];

export const SWAP_GAP = 2;
export const DEPTH_GAP = 1;
export const MAX_REASONS = 3;
// A bench player with a stronger role is named even when his MPPG is this much lower.
export const ROLE_GAP = 1;
// A swap with a win chance under this reads "close call".
export const CLOSE_CALL = 60;

const round1 = (x: number) => Math.round(x * 10) / 10;
const f1 = (x: number) => x.toFixed(1);
const accepts = (slot: string, pos: string) => (slot === "FLEX" ? ["RB", "WR", "TE"].includes(pos) : pos === slot);
const nameOf = (p: Player) => (p.pos === "D/ST" ? p.name : shortName(p.name));
const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (n: number) => words[n] ?? String(n);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// This workbook's season and week only, as for the fundamentals.
export function usableWeather(data: NflverseData["weather"] | null | undefined, m: Model): WeatherData | null {
  return data && data.season === num(m.dataset.tables.ModelContext[0]?.Season) && data.week === m.current ? data : null;
}

const mppgCache = new WeakMap<Model, Map<string, MppgResult>>();
export function mppgOf(m: Model, p: Player): MppgResult {
  let cache = mppgCache.get(m);
  if (!cache) mppgCache.set(m, (cache = new Map()));
  let result = cache.get(p.id);
  if (!result) cache.set(p.id, (result = calculateMppg(m, p)));
  return result;
}
const valueOf = (m: Model, p: Player) => mppgOf(m, p).value ?? 0;
// Out in the workbook, or ruled out since by the nightly injury report or a reserve list.
export const isOut = (m: Model, p: Player) => { const r = mppgOf(m, p); return r.reason === "Out" || r.availability?.factor === 0; };

// An Eastern wall-clock time ("2026-12-20 13:00") as a timestamp.
export function easternTime(text: string): number | null {
  const guess = Date.parse(`${text.trim().replace(" ", "T")}:00Z`);
  if (!Number.isFinite(guess)) return null;
  const wall = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  });
  const part = Object.fromEntries(wall.formatToParts(guess).map((x) => [x.type, Number(x.value)]));
  return guess + (guess - Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute));
}

function gameOf(weather: WeatherData | null, p: Player) {
  const code = teamCode(p.nfl);
  return weather?.games.find((g) => teamCode(g.home) === code || teamCode(g.away) === code) ?? null;
}

// Kickoff from the nightly weather file, or from the betting-lines schedule when that file is missing.
export function kickoffOf(m: Model, weather: WeatherData | null, p: Player): number | null {
  const stored = gameOf(weather, p)?.kickoffUTC;
  const code = teamCode(p.nfl);
  const eastern = stored ? null : m.lines?.games.find((g) => g.week === m.current && (teamCode(g.home) === code || teamCode(g.away) === code))?.kickoffET;
  return stored ? Date.parse(stored) : eastern ? easternTime(eastern) : null;
}
export function hasStarted(m: Model, weather: WeatherData | null, p: Player, now: number): boolean {
  const kickoff = kickoffOf(m, weather, p);
  return kickoff !== null && now >= kickoff;
}

// A workbook refreshed this long after kickoff has the final score, not a running one.
const GAME_MS = 4 * 60 * 60 * 1000;
// His real points this week, or null. ready: the workbook is new enough to have them, so null then means no recorded game.
export function weekScore(m: Model, weather: WeatherData | null, p: Player): { score: number | null; ready: boolean } {
  const kickoff = kickoffOf(m, weather, p), refreshed = Date.parse(String(m.dataset.tables.ModelContext[0]?.RefreshUTC ?? ""));
  const ready = kickoff !== null && refreshed >= kickoff + GAME_MS, season = p.raw.Season_Actual_Points, before = p.raw.ActualPoints;
  return { ready, score: ready && num(p.raw.Current_Actual_Games) > 0 && typeof season === "number" ? Math.round((season - num(before)) * 100) / 100 : null };
}

// Measured on 2016-2026 outdoor games. Running backs, kickers and defenses have no weather sign.
export function weatherSign(weather: WeatherData | null, p: Player): Sign | null {
  const game = gameOf(weather, p);
  if (!game || game.roof === "indoors" || !["QB", "WR", "TE"].includes(p.pos)) return null;
  const maybe = game.roof === "retractable";
  const build = (strong: boolean, title: string, detail: string): Sign =>
    ({ key: "weather", level: strong && !maybe ? "strong" : "light", title, detail: maybe ? `${detail}. The roof may be closed` : detail });
  const cold = game.temp !== null && game.temp <= 25, qb = p.pos === "QB";
  if (game.wind !== null && game.wind >= 25) return build(true, "Very windy game", `Wind around ${Math.round(game.wind)} mph at kickoff. QBs, WRs and TEs scored 22–25% less than expected in wind like this`);
  if (cold && qb) return build(true, "Freezing game", `About ${Math.round(game.temp!)}°F at kickoff. QBs scored 19% less than expected at 25°F or colder`);
  if (game.wind !== null && game.wind >= 15) return build(false, "Windy game", `Wind around ${Math.round(game.wind)} mph at kickoff. QBs, WRs and TEs scored 7–8% less than expected in wind like this`);
  if (cold) return build(false, "Freezing game", `About ${Math.round(game.temp!)}°F at kickoff. WRs and TEs scored 13% less than expected at 25°F or colder`);
  return null;
}

const order = { strong: 0, light: 1, good: 2 };
// A player's signs, strongest first. A player with no MPPG this week has none: he isn't an option.
export function signsFor(m: Model, data: CheckData, p: Player): Sign[] {
  if (mppgOf(m, p).value === null) return [];
  const weather = weatherSign(data.weather, p);
  const signs = [...((data.fundamentals && fundamentalsFor(data.fundamentals, p.id)?.signs) || []), ...(weather ? [weather] : [])];
  return signs.map((s, i) => ({ s, i })).sort((a, b) => order[a.s.level] - order[b.s.level] || a.i - b.i).map(({ s }) => s);
}

// His last three games against the season, recent missed games and a promotion. Information only: it never changes a verdict.
export function formFor(data: CheckData, p: Player): FormLine[] {
  return (data.fundamentals && fundamentalsFor(data.fundamentals, p.id)?.form) || [];
}

// The chance, in whole percent, that the first player outscores the second: the head-to-head's figure. Null when it can't be known.
function winChance(m: Model, a: Player, b: Player | null): number | null {
  if (!b) return null;
  const x = mppgOf(m, a), y = mppgOf(m, b), chance = outscoreProbability({ mean: x.value, spread: x.spread }, { mean: y.value, spread: y.spread });
  return chance === null ? null : Math.round(chance * 100);
}

export interface Reason { who: string | null; text: string }
export interface SlotCheck {
  index: number; label: string; playerId: string | null; name: string | null; mppg: number | null;
  // swap: start someone else. risky: a strong sign. check: lighter signs or news to come. played: his game has started.
  verdict: "swap" | "risky" | "check" | "ok" | "played";
  swap: { id: string; name: string; short: string; mppg: number; gain: number; source: "bench" | "free agent"; chance: number | null; close: boolean;
    // Suggested because the starter is in a slump, not for more MPPG: the gain can be negative.
    slump: boolean } | null;
  reasons: Reason[];
  // What speaks against a swap: the suggested player's bad form and the starter's good form.
  against: Reason[];
  // Bench players too close to this starter to call, best first. Information, never a warning.
  tossUps: { id: string; short: string; mppg: number }[];
}
export interface StartCheck { slots: SlotCheck[]; flagged: SlotCheck[]; gain: number; headline: string; clear: string | null }

const FORM_KEYS = ["fill_in", "starter_back", "teammate_back", "touchdowns", "breakout", "not_starter", "lost_spot", "moved_down", "bench_risk"];
const DOUBTFUL_KEYS = ["no_practice", "limited", "no_status", "long_absence", "first_back"];
const sentence = (s: { title: string; detail: string }) => `${s.title}. ${s.detail}${s.detail.endsWith(".") ? "" : "."}`;

interface Option { p: Player; value: number }
interface Seat { index: number; slot: string; value: number; player: Player | null }
// By MPPG a flagged player isn't suggested for a spot held by an unflagged one 2.0 or less behind him.
const slumpBlocks = (m: Model, seat: Player | null, p: Player, gain: number) =>
  !!slumpOf(m, p) && !!seat && !slumpOf(m, seat) && gain <= SLUMP_MARGIN;
// The one-for-one bench swaps worth the most points in total, each worth at least SWAP_GAP. No player is used twice.
function bestSwaps(m: Model, seats: Seat[], bench: Option[]): Map<number, Option> {
  const gain = (seat: Seat, b: Option) => {
    const more = round1(b.value - seat.value);
    return accepts(seat.slot, b.p.pos) && !slumpBlocks(m, seat.player, b.p, more) ? more : -Infinity;
  };
  const options = bench.filter((b) => seats.some((seat) => gain(seat, b) >= SWAP_GAP));
  type Plan = { total: number; picks: [number, number][] };
  const memo = new Map<string, Plan>();
  const solve = (at: number, used: number): Plan => {
    if (at === seats.length) return { total: 0, picks: [] };
    const key = `${at}/${used}`;
    const known = memo.get(key);
    if (known) return known;
    let best = solve(at + 1, used);
    options.forEach((b, i) => {
      const more = gain(seats[at], b);
      if (used & (1 << i) || more < SWAP_GAP) return;
      // Between two bench players, the one in a slump counts for 2.0 less, as in the best lineup.
      const worth = slumpOf(m, b.p) ? round1(more - SLUMP_MARGIN) : more;
      const rest = solve(at + 1, used | (1 << i));
      if (rest.total + worth > best.total + 1e-9) best = { total: rest.total + worth, picks: [[at, i], ...rest.picks] };
    });
    memo.set(key, best);
    return best;
  };
  return new Map(solve(0, 0).picks.map(([at, i]) => [seats[at].index, options[i]]));
}

// Every starter in the lineup on screen gets one verdict. Players whose games have started are never flagged or suggested.
export function startCheck(m: Model, data: CheckData, team: string, lineup: FormationSlot[], now: number): StartCheck {
  const labels = slotLabels(lineup.map((s) => s.slot));
  const starters = new Set(lineup.flatMap((s) => (s.playerId ? [s.playerId] : [])));
  const ids = roster(m, team);
  const out = new Set([...irAssignments(m, ids), ...ids.filter((id) => m.byId.get(id)?.slot === 21)]);
  const playerIn = (s: FormationSlot) => (s.playerId ? m.byId.get(s.playerId) ?? null : null);
  const started = (p: Player | null) => !!p && hasStarted(m, data.weather, p, now);
  const order = byStart(m);
  const rank = (list: Player[]): Option[] => list.filter((p) => mppgOf(m, p).value !== null && !started(p))
    .map((p) => ({ p, value: valueOf(m, p) })).sort((a, b) => order({ player: a.p, value: a.value }, { player: b.p, value: b.value }));
  const bench = rank(ids.flatMap((id) => { const p = m.byId.get(id); return p && !starters.has(id) && !out.has(id) ? [p] : []; }));
  const seats: Seat[] = lineup.flatMap((s) => {
    const player = playerIn(s);
    return started(player) ? [] : [{ index: s.index, slot: s.slot, value: player ? valueOf(m, player) : 0, player }];
  });
  const swaps = bestSwaps(m, seats, bench);
  // Spots the bench can't improve: the best free agent, biggest gain first.
  const freeAgents = rank(m.players.filter((p) => p.owner === "0"));
  const taken = new Set([...swaps.values()].map((b) => b.p.id));
  const added = new Map<number, Option>();
  for (;;) {
    const next = seats.filter((s) => !swaps.has(s.index) && !added.has(s.index)).flatMap((seat) => {
      const b = freeAgents.find((x) => accepts(seat.slot, x.p.pos) && !taken.has(x.p.id));
      const gain = b ? round1(b.value - seat.value) : 0;
      return b && gain >= SWAP_GAP && !slumpBlocks(m, seat.player, b.p, gain) ? [{ seat, b, gain }] : [];
    }).sort((x, y) => y.gain - x.gain || x.seat.index - y.seat.index)[0];
    if (!next) break;
    added.set(next.seat.index, next.b);
    taken.add(next.b.p.id);
  }
  // A starter in a slump gives way to the best unflagged bench player 2.0 or less behind him. Position spots choose before FLEX.
  // One who still makes the best lineup in another spot stays, as Optimize would keep him.
  const relief = new Map<number, Option>();
  const kept = new Set(bestSeats(m, [...seats.flatMap((s) => (s.player && mppgOf(m, s.player).value !== null ? [s.player] : [])), ...bench.map((b) => b.p)],
    seats.map((s) => s.slot as SlotKind)).map((s) => s.player?.id));
  for (const seat of [...seats].sort((a, b) => Number(a.slot === "FLEX") - Number(b.slot === "FLEX") || a.index - b.index)) {
    if (!seat.player || mppgOf(m, seat.player).value === null || !slumpOf(m, seat.player) || kept.has(seat.player.id) || swaps.has(seat.index) || added.has(seat.index)) continue;
    const b = bench.find((x) => accepts(seat.slot, x.p.pos) && !taken.has(x.p.id) && !slumpOf(m, x.p) && round1(seat.value - x.value) <= SLUMP_MARGIN);
    if (!b) continue;
    relief.set(seat.index, b);
    taken.add(b.p.id);
  }
  // A starter whose role is too small for his spot, and the bench player with a better one. Nobody is named twice.
  const named = new Set<string>();
  const roleReason = (s: FormationSlot, player: Player): string | null => {
    const role = data.roles?.get(player.id);
    if (!role || !weakFor(role, s.slot)) return null;
    const better = bench.find((b) => {
      const his = data.roles!.get(b.p.id);
      return accepts(s.slot, b.p.pos) && !taken.has(b.p.id) && !named.has(b.p.id) && !!his && !weakFor(his, s.slot) && round1(valueOf(m, player) - b.value) <= ROLE_GAP;
    });
    if (!better) return null;
    named.add(better.p.id);
    return `${roleShort(role)}${flexOnly(role) ? ", better as a flex" : ""}. ${better.p.name} ${roleStrength(data.roles!.get(better.p.id)!)} and is at ${f1(better.value)}.`;
  };
  const slots = lineup.map((s, at): SlotCheck => {
    const player = playerIn(s);
    const result = player ? mppgOf(m, player) : null;
    const base = { index: s.index, label: labels[at], playerId: player?.id ?? null, name: player?.name ?? null, mppg: result?.value ?? null, against: [], tossUps: [] };
    if (started(player)) return { ...base, verdict: "played", swap: null, reasons: [] };
    const signs = player ? signsFor(m, data, player).filter((x) => x.level !== "good") : [];
    const role = player && base.mppg !== null ? data.roles?.get(player.id) : undefined;
    const missing = player && base.mppg === null ? `${result!.reason || "No MPPG this week"}.` : null;
    const slump = player && base.mppg !== null ? slumpOf(m, player) : null;
    const slumpLine = slump ? `In a slump: ${slumpReason(slump).toLowerCase()}.` : null;
    const found = swaps.get(s.index) ?? added.get(s.index) ?? relief.get(s.index);
    if (found) {
      const { p, value } = found;
      const own = signsFor(m, data, p).filter((x) => x.level !== "good").slice(0, 2);
      const doubt = own.findIndex((x) => DOUBTFUL_KEYS.includes(x.key));
      const next = doubt < 0 ? null : bench.find((b) => accepts(s.slot, b.p.pos) && !taken.has(b.p.id)
        && (relief.has(s.index) ? !slumpOf(m, b.p) && round1((base.mppg ?? 0) - b.value) <= SLUMP_MARGIN : b.value > (base.mppg ?? 0)));
      const plan = next ? ` If he sits, ${next.p.name} is next at ${f1(next.value)}.` : base.mppg !== null ? ` If he sits, keep ${player!.name}.` : "";
      const reasons: Reason[] = [
        ...(slumpLine && relief.has(s.index) ? [{ who: nameOf(player!), text: slumpLine }] : []),
        ...own.map((x, i) => ({ who: nameOf(p), text: `${sentence(x)}${i === doubt ? plan : ""}` })),
        ...(missing ? [{ who: nameOf(player!), text: missing }] : []),
        ...(slumpLine && !relief.has(s.index) ? [{ who: nameOf(player!), text: slumpLine }] : []),
        ...(role && weakFor(role, s.slot) ? [{ who: nameOf(player!), text: `${roleShort(role)}.` }] : []),
        ...signs.map((x) => ({ who: nameOf(player!), text: `${x.title}.` })),
      ];
      const chance = winChance(m, p, player);
      const form = (q: Player, tone: FormLine["tone"]) => formFor(data, q).filter((x) => x.tone === tone).map((x) => ({ who: nameOf(q), text: sentence(x) }));
      return {
        ...base, verdict: "swap", reasons: reasons.slice(0, MAX_REASONS),
        against: [...form(p, "bad"), ...(player && base.mppg !== null ? form(player, "good") : [])],
        swap: { id: p.id, name: p.name, short: nameOf(p), mppg: value, gain: round1(value - (base.mppg ?? 0)), source: added.has(s.index) ? "free agent" : "bench", chance, close: chance !== null && chance < CLOSE_CALL, slump: relief.has(s.index) },
      };
    }
    if (!player) return { ...base, verdict: "check", swap: null, reasons: [{ who: null, text: "This spot is empty." }] };
    if (missing) return { ...base, verdict: ["Out", "Bye week", NO_TEAM].includes(result!.reason) ? "risky" : "check", swap: null, reasons: [{ who: null, text: missing }] };
    const weak = roleReason(s, player);
    const tossUps = bench.filter((b) => accepts(s.slot, b.p.pos) && !taken.has(b.p.id) && isTossUp(m, { player, value: base.mppg! }, { player: b.p, value: b.value }))
      .map((b) => ({ id: b.p.id, short: nameOf(b.p), mppg: b.value }));
    return {
      ...base, swap: null, tossUps, verdict: signs.some((x) => x.level === "strong") ? "risky" : signs.length || weak || slump ? "check" : "ok",
      reasons: [...(slumpLine ? [slumpLine] : []), ...(weak ? [weak] : []), ...signs.map(sentence)].slice(0, MAX_REASONS).map((text) => ({ who: null, text })),
    };
  });
  const rankOf = { swap: 0, risky: 1, check: 2, ok: 3, played: 4 };
  const flagged = slots.filter((s) => rankOf[s.verdict] < 3)
    .sort((a, b) => rankOf[a.verdict] - rankOf[b.verdict] || (b.swap?.gain ?? 0) - (a.swap?.gain ?? 0) || a.index - b.index);
  const better = flagged.filter((s) => s.swap && !s.swap.slump), gain = round1(better.reduce((sum, s) => sum + s.swap!.gain, 0));
  const sources = new Set(better.map((s) => s.swap!.source));
  const where = sources.size > 1 ? "on your bench or in free agency" : sources.has("bench") ? "on your bench" : "in free agency";
  const risky = flagged.filter((s) => s.verdict === "risky").length, check = flagged.filter((s) => s.verdict === "check").length;
  const headline = [
    better.length ? `${better.length} of your starters ${better.length === 1 ? "has" : "have"} a better option ${where}. Fixing ${better.length === 1 ? "it" : better.length === 2 ? "both" : `all ${count(better.length)}`} adds ${f1(gain)} points.` : "",
    ...flagged.filter((s) => s.swap?.slump).map((s) => `${s.name} is in a slump. Start ${s.swap!.name} instead.`),
    risky ? `${capital(count(risky))} ${risky === 1 ? "starter is" : "starters are"} risky.` : "",
    check ? `${capital(count(check))} to check before kickoff.` : "",
  ].filter(Boolean).join(" ");
  const names = (verdict: SlotCheck["verdict"]) => slots.filter((s) => s.verdict === verdict).map((s) => nameOf(m.byId.get(s.playerId!)!)).join(", ");
  const quiet = names("ok"), played = names("played");
  return {
    slots, flagged, gain, headline: headline || "No warnings.",
    clear: [flagged.length && quiet ? `No warnings: ${quiet}.` : "", played ? `Already played: ${played}.` : ""].filter(Boolean).join(" ") || null,
  };
}

export interface SetLineupRow { index: number; slot: SlotKind; label: string; player: Player | null; mppg: MppgResult | null }
export interface SetLineup { slots: FormationSlot[]; rows: SetLineupRow[]; total: number; spread: number; source: string; note: string | null }

// The lineup This week shows: the one Roster opens on. Without any starter in the workbook, the best lineup by MPPG.
export function setLineup(m: Model, team: string, lineupsRaw: string | undefined): SetLineup {
  const base = formationLineup(m, team, m.simulation ? m.simulation.lineupsRaw : lineupsRaw);
  const empty = !base.lineup.some((s) => s.playerId);
  const slots = empty
    ? weeklyLineup(m, team).slots.map((s, index): FormationSlot => ({ slot: s.slot as SlotKind, index, playerId: s.playerId }))
    : [...base.lineup].sort((a, b) => a.index - b.index);
  const labels = slotLabels(slots.map((s) => s.slot));
  const rows = slots.map((s, i): SetLineupRow => {
    const player = s.playerId ? m.byId.get(s.playerId) ?? null : null;
    return { index: s.index, slot: s.slot, label: labels[i], player, mppg: player ? mppgOf(m, player) : null };
  });
  const scored = rows.flatMap((r) => (r.mppg && r.mppg.value !== null ? [r.mppg] : []));
  return {
    slots, rows, total: round1(scored.reduce((sum, x) => sum + x.value!, 0)),
    spread: round1(combineSpreads(scored.flatMap((x) => (x.spread === null ? [] : [x.spread])))),
    source: empty ? "Best lineup" : base.source, note: empty ? "Your workbook has no starters, so this shows your best lineup." : base.note,
  };
}

export interface Verdict { tone: "good" | "bad" | "none"; word: string; text: string }
export interface RosterVerdict extends Verdict {
  // From whose player he is.
  question: "Pick up" | "Trade for" | "Keep";
  // The free-agent card's label and one-line reason.
  chip: string;
  short: string;
}
export interface PlayerVerdicts { start: Verdict; roster: RosterVerdict }

// The best lineup from these players, by the same order as Optimize: position spots first, then FLEX.
function bestSeats(m: Model, players: Player[], slots = formationTemplate(m)): { slot: SlotKind; player: Player | null }[] {
  const order = byStart(m), option = (player: Player) => ({ player, value: valueOf(m, player) });
  const ranked = [...players].sort((a, b) => order(option(a), option(b))), used = new Set<string>();
  const seats = slots.map((slot) => ({ slot, player: null as Player | null }));
  for (const flex of [false, true]) for (const seat of seats) {
    if ((seat.slot === "FLEX") !== flex) continue;
    seat.player = ranked.find((p) => !used.has(p.id) && accepts(seat.slot, p.pos)) ?? null;
    if (seat.player) used.add(seat.player.id);
  }
  return seats;
}

// Judged against this team: does he make its best lineup this week, and is he worth having after it?
export function playerVerdicts(m: Model, data: CheckData, team: string, lineupsRaw: string | undefined, id: string, now: number): PlayerVerdicts | null {
  const p = m.byId.get(id), ids = roster(m, team);
  if (!p || !ids.length) return null;
  const ir = new Set([...irAssignments(m, ids), ...ids.filter((x) => m.byId.get(x)?.slot === 21)]);
  const mine = ids.flatMap((x) => { const q = m.byId.get(x); return q && !ir.has(x) ? [q] : []; });
  const current = new Set(formationLineup(m, team, m.simulation ? m.simulation.lineupsRaw : lineupsRaw).lineup.map((s) => s.playerId));
  const signs = signsFor(m, data, p);
  const role = data.roles?.get(id);
  const option = (player: Player) => ({ player, value: valueOf(m, player) });
  return { start: startVerdict(), roster: withRole(rosterVerdict()) };

  // Every reason to add, keep or trade for him starts with his role.
  function withRole(v: RosterVerdict): RosterVerdict {
    if (!role) return v;
    return { ...v, text: `${roleText(role)}. ${v.text}`, short: v.short && `${roleText(role)}. ${v.short}` };
  }

  function startVerdict(): Verdict {
    const result = mppgOf(m, p!), strong = signs.find((s) => s.level === "strong");
    if (hasStarted(m, data.weather, p!, now)) return { tone: "none", word: "Already played", text: "His game has started." };
    if (result.value === null) return { tone: "bad", word: "No", text: `${result.reason || "No MPPG this week"}.` };
    if (ir.has(id)) return { tone: "bad", word: "No", text: "He is on your IR." };
    // A benched player whose game has started can't be started any more.
    const options = mine.filter((q) => q.id !== id && mppgOf(m, q).value !== null && (current.has(q.id) || !hasStarted(m, data.weather, q, now)));
    const rivals = bestSeats(m, options).filter((s) => accepts(s.slot, p!.pos));
    if (!rivals.length) return { tone: "bad", word: "No", text: `Your league has no ${p!.pos} spot.` };
    const lowest = rivals.some((s) => !s.player) ? null : rivals.map((s) => s.player!).sort((a, b) => byStart(m)(option(b), option(a)))[0];
    const slump = slumpOf(m, p!), seated = !lowest || bestSeats(m, [...options, p!]).some((s) => s.player?.id === id);
    const warn = strong ? ` ${strong.title}.` : "";
    if (lowest && isTossUp(m, option(p!), option(lowest))) {
      // Name whoever only missed this pair because he is in a slump.
      const cold = options.filter((q) => slumpOf(m, q) && !rivals.some((s) => s.player?.id === q.id) && rivals.some((s) => accepts(s.slot, q.pos))
        && valueOf(m, q) > valueOf(m, lowest)).map((q) => ` ${q.name} is in a slump.`).join("");
      return { tone: "none", word: "Toss-up", text: `${f1(result.value)}, against ${lowest.name} at ${f1(valueOf(m, lowest))}. Too close to call.${cold}${warn}` };
    }
    if (lowest && !seated && slump && !slumpOf(m, lowest) && valueOf(m, lowest) <= result.value)
      return { tone: "bad", word: "No", text: `In a slump, and ${lowest.name} is close at ${f1(valueOf(m, lowest))}.` };
    if (lowest && !seated)
      return { tone: "bad", word: "No", text: `${lowest.name} gives you ${f1(valueOf(m, lowest))}, against ${f1(result.value)}.` };
    const ahead = lowest && slumpOf(m, lowest) && !slump && valueOf(m, lowest) >= result.value
      ? `${f1(result.value)}. ${lowest.name}, at ${f1(valueOf(m, lowest))}, is in a slump.` : lowest ? `${f1(result.value)}, ahead of ${lowest.name} at ${f1(valueOf(m, lowest))}.` : "No one else on your team can fill the spot.";
    return { tone: "good", word: strong || slump ? "Yes, but risky" : "Yes", text: `${ahead}${slump ? " In a slump." : ""}${warn}` };
  }

  function rosterVerdict(): RosterVerdict {
    const question = p!.owner === team ? "Keep" : p!.owner === "0" ? "Pick up" : "Trade for";
    const eppg = p!.blendedExpected, pos = p!.pos;
    // His Expected PPG stays as the workbook has it, but nobody should add, keep or trade for him.
    if (hasNoTeam(p!)) return { question, tone: "bad", word: "No", text: "Not on an NFL team.", chip: "No NFL team", short: "Not on an NFL team." };
    if (eppg === null) return { question, tone: "none", word: "Unknown", text: "He has no Expected PPG yet.", chip: "No forecast yet", short: "He has no Expected PPG yet." };
    const stash = (data.fundamentals && fundamentalsFor(data.fundamentals, id)?.stash) || null;
    const left = m.weeks.filter((w) => w > m.current).length;
    const weeks = left ? ` ${capital(count(left))} ${left === 1 ? "week" : "weeks"} left after this one.` : " This is the last week.";
    const lowestFirst = (list: Player[]) => list.filter((q) => q.id !== id && q.pos === pos && q.blendedExpected !== null)
      .sort((a, b) => a.blendedExpected! - b.blendedExpected! || cmpId(a.id, b.id));
    const expected = `${isOut(m, p!) ? "Out this week. " : ""}${f1(eppg)} a game expected ${isOut(m, p!) ? "when he plays" : "from here"}`;
    if (question === "Keep") {
      const best = lowestFirst(m.players.filter((q) => q.owner === "0" && !isOut(m, q))).at(-1);
      // Only a free agent who is clearly better, by the pick-up rule's gap, is a reason to let him go.
      const ahead = !best || round1(round1(best.blendedExpected!) - round1(eppg)) < DEPTH_GAP;
      const text = ahead ? `${expected}.${best ? ` The best available ${pos}, ${best.name}, is at ${f1(best.blendedExpected!)}.` : ""}`
        // Name both players: "he" read as the free agent (approved map-side-lists proposal).
        : `${stash ? "As a stash. " : ""}${best.name}, a free agent, should score more: ${f1(best.blendedExpected!)} a game against ${shortName(p!.name)}'s ${f1(eppg)}.${stash ? ` Keep ${shortName(p!.name)} because ${stash.charAt(0).toLowerCase()}${stash.slice(1)}.` : ""}`;
      return { question, tone: ahead || stash ? "good" : "bad", word: ahead || stash ? "Yes" : "No", text: `${text}${weeks}`, chip: "", short: "" };
    }
    // The workbook doesn't say when he returns, so an injured player gets no yes or no.
    if (isOut(m, p!)) return { question, tone: "none", word: "Out", text: `${expected}.${weeks}`, chip: "Out", short: `${f1(eppg)} a game expected when he plays.` };
    const all = lowestFirst(mine), bench = all.filter((q) => !current.has(q.id)), weakest = bench[0] ?? all[0];
    if (!weakest) return { question, tone: "good", word: "Yes, for depth", text: `${expected}. You have no ${pos}.${weeks}`, chip: `${question}, for depth`, short: `You have no ${pos}.` };
    const spot = `your ${bench.length ? "weakest bench" : all.length > 1 ? "weakest" : "only"} ${pos}`, theirs = f1(weakest.blendedExpected!);
    const edge = round1(round1(eppg) - round1(weakest.blendedExpected!));
    // A backup's points don't last, so he is no depth unless he would start for you now.
    const small = !!role && smallRole(role) && startVerdict().tone !== "good", use = role && flexOnly(role) ? "as a flex" : "for depth";
    if (edge >= DEPTH_GAP && !small) return {
      question, tone: "good", word: `Yes, ${use}`, text: `${expected}. ${weakest.name}, ${spot}, is at ${theirs}.${weeks}`,
      chip: `${question}, ${use}`, short: `Better than ${weakest.name}, ${spot}, at ${theirs}.`,
    };
    if (stash) return { question, tone: "good", word: "Yes, worth a stash", text: `${stash}.${weeks}`, chip: "Worth a stash", short: `${stash.split(":")[0]}.` };
    const gap = `${edge > 0 ? `only ${f1(edge)} better than` : "no better than"} ${weakest.name} at ${theirs}`;
    if (startVerdict().tone === "good") return {
      question, tone: "good", word: "Yes, for this week", text: `He makes your lineup this week. After that, ${f1(eppg)} a game expected, ${gap}.`,
      chip: `${question}, for this week`, short: `He makes your lineup this week at ${f1(valueOf(m, p!))}.`,
    };
    if (edge >= DEPTH_GAP) return { question, tone: "bad", word: "No", text: `${expected}, but his role is too small to count on.${weeks}`, chip: "Small role", short: "Too small a role to count on." };
    // Only a warning about his form explains why he is not worth having; weather and a limited practice pass.
    const warning = signs.find((s) => FORM_KEYS.includes(s.key));
    return { question, tone: "bad", word: "No", text: `${expected}, ${gap}.`, chip: "Not an upgrade", short: warning ? `${warning.title}.` : `${capital(gap)}.` };
  }
}

export interface AddSummary { tone: "good" | "bad"; lines: string[]; short: string }
// What to know before adding a player: whether he would start, his strongest warning and whether he is worth having.
export function addSummary(m: Model, data: CheckData, team: string, lineupsRaw: string | undefined, id: string, now: number): AddSummary | null {
  const p = m.byId.get(id), verdicts = playerVerdicts(m, data, team, lineupsRaw, id, now);
  if (!p || !verdicts) return null;
  const { start, roster: worth } = verdicts, warning = signsFor(m, data, p).find((s) => s.level !== "good");
  return {
    tone: start.tone === "good" || worth.tone === "good" ? "good" : "bad",
    lines: [
      start.tone === "good" ? `He would start for you: ${start.text}` : start.tone === "bad" ? `He wouldn't start for you: ${start.text}` : start.text,
      ...(warning ? [sentence(warning)] : []),
      worth.text,
    ],
    short: `${worth.chip}. ${worth.short}`,
  };
}
