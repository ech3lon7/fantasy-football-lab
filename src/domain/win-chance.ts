import { cmpId, str, type LeagueMatchup } from "./contracts";
import { formationLineup } from "./view/formation";
import { formationTemplate, optimizeLineup, slotLabels, type FormationSlot } from "./lineup-optimizer";
import { lineup, roster } from "./lineups";
import { calculateMppg } from "./mppg";
import { mppgRatios } from "./mppg-range";
import type { Model } from "./valuation";

export const WIN_RUNS = 10000;
const SEED = 20261216;

export interface WinStarter { id: string; slot: string; name: string; value: number }
export interface WinSide {
  teamId: string;
  name: string;
  // Points already recorded in this round; null when the round starts this week.
  recorded: number | null;
  starters: WinStarter[];
  // Expected points for later weeks of the same round.
  later: { week: number; expected: number }[];
  // The whole round: points so far plus everything still to play. Low and high hold the middle half of the simulations.
  expected: number;
  low: number;
  high: number;
}
export type WinChance =
  // saved: whether your side is the lineup you saved on Roster for this week, instead of your best one.
  | { kind: "chance"; chance: number; weeks: number[]; saved: boolean; mine: WinSide; theirs: WinSide }
  | { kind: "unavailable"; reason: string };

interface Draw { value: number; pos: string }
const round1 = (x: number) => Math.round(x * 10) / 10;

// A fixed-seed generator, so the same inputs always give the same percentage.
function random(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The matchup this week, or null on a bye, before ESPN sets the pairing, or once the week's games have started.
function openMatchup(m: Model, team: string): LeagueMatchup | null {
  const found = m.dataset.league?.matchups?.find(
    (x) => x.week === m.current && (x.homeId === team || x.awayId === team),
  );
  return found && found.status === "scheduled" && found.homeId && found.awayId ? found : null;
}

// The lineup saved on Roster, only when it was saved for this week and roster and has no problems.
function savedLineup(m: Model, team: string, lineupsRaw?: string): FormationSlot[] | null {
  const base = formationLineup(m, team, lineupsRaw);
  return base.source === "Your saved lineup" && !base.errors.length && !base.warnings.length ? base.lineup : null;
}

// Win chance for one team's current matchup. Null means there is nothing to show.
export function winChance(m: Model, team: string, pins: string[] = [], lineupsRaw?: string): WinChance | null {
  const game = openMatchup(m, team);
  if (!game) return null;
  const opponent = game.homeId === team ? game.awayId! : game.homeId!;
  const earlier = game.weeks.filter((week) => week < m.current),
    later = game.weeks.filter((week) => week > m.current);
  const played = earlier.map((week) =>
    m.dataset.league!.matchups!.find((x) => x.week === week && x.matchupId === game.matchupId && x.status === "recorded"),
  );
  // Every earlier week of the round must be final, or the total would be wrong.
  if (played.some((x) => !x)) return null;

  const draws = new Map<string, Draw[]>();
  const saved = savedLineup(m, team, m.simulation ? m.simulation.lineupsRaw : lineupsRaw);
  const side = (id: string, locked: string[], chosen: FormationSlot[] | null): WinSide | string => {
    const name = str(m.dataset.tables.ModelTeams.find((t) => str(t.TeamID) === id)?.TeamName).trim() || id,
      template = formationTemplate(m),
      slots = chosen ?? optimizeLineup(m, id, {
        current: template.map((slot, index) => ({ slot, index, playerId: null })),
        pins: locked,
      }).slots,
      labels = slotLabels(template),
      all: Draw[] = [],
      starters: WinStarter[] = [];
    for (const slot of slots) {
      const player = slot.playerId ? m.byId.get(slot.playerId) : undefined,
        value = player ? calculateMppg(m, player).value : null;
      if (!player || value === null) return `${name} can't fill a lineup in Week ${m.current}`;
      all.push({ value, pos: player.pos });
      starters.push({ id: player.id, slot: labels[slot.index], name: player.name, value });
    }
    const ahead: WinSide["later"] = [];
    for (const week of later) {
      let expected = 0;
      for (const playerId of lineup(m, roster(m, id), week, false, false, "expected").ids) {
        const player = playerId ? m.byId.get(playerId) : undefined;
        if (!player || player.blendedExpected === null) return `${name} can't fill a lineup in Week ${week}`;
        all.push({ value: player.blendedExpected, pos: player.pos });
        expected += player.blendedExpected;
      }
      ahead.push({ week, expected: round1(expected) });
    }
    draws.set(id, all);
    const recorded = played.length
      ? Math.round(played.reduce((t, x) => t + (x!.homeId === id ? x!.homePoints! : x!.awayPoints!), 0) * 100) / 100
      : null;
    return { teamId: id, name, recorded, starters, later: ahead, expected: 0, low: 0, high: 0 };
  };
  const mine = side(team, pins, saved);
  if (typeof mine === "string") return { kind: "unavailable", reason: mine };
  const theirs = side(opponent, [], null);
  if (typeof theirs === "string") return { kind: "unavailable", reason: theirs };

  // Each starter's score is his number times a real ratio from his position and forecast level.
  const next = random(SEED);
  const simulate = (s: WinSide): Float64Array | null => {
    const totals = new Float64Array(WIN_RUNS).fill(s.recorded ?? 0);
    for (const { value, pos } of draws.get(s.teamId)!) {
      const ratios = mppgRatios(m, pos, value);
      if (!ratios) return null;
      // Spread the draws evenly over the ratios, then shuffle them, so the percentage is steadier than with loose draws.
      const scores = new Float64Array(WIN_RUNS);
      for (let i = 0; i < WIN_RUNS; i++) scores[i] = value * ratios[Math.floor(((i + next()) / WIN_RUNS) * ratios.length)];
      for (let i = WIN_RUNS - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1)), held = scores[i];
        scores[i] = scores[j];
        scores[j] = held;
      }
      for (let i = 0; i < WIN_RUNS; i++) totals[i] += scores[i];
    }
    const sorted = Float64Array.from(totals).sort();
    s.expected = round1((s.recorded ?? 0) + draws.get(s.teamId)!.reduce((t, x) => t + x.value, 0));
    s.low = round1(sorted[Math.floor(WIN_RUNS * 0.25)]);
    s.high = round1(sorted[Math.floor(WIN_RUNS * 0.75)]);
    return totals;
  };
  // Simulate in a fixed order, so both teams in a matchup see percentages that add up to 100.
  const mineFirst = cmpId(team, opponent) < 0;
  const first = simulate(mineFirst ? mine : theirs),
    second = simulate(mineFirst ? theirs : mine);
  const a = mineFirst ? first : second,
    b = mineFirst ? second : first;
  // Too few games so far this season to know how much scores vary.
  if (!a || !b) return null;
  let wins = 0;
  for (let i = 0; i < WIN_RUNS; i++) wins += a[i] > b[i] ? 1 : a[i] === b[i] ? 0.5 : 0;
  return { kind: "chance", chance: wins / WIN_RUNS, weeks: game.weeks, saved: saved !== null, mine, theirs };
}

// Whole percentages, never claiming certainty.
export function winPercent(chance: number): string {
  const percent = Math.round(chance * 100);
  return percent < 1 ? "<1%" : percent > 99 ? ">99%" : `${percent}%`;
}
