import { beforeAll, expect, it } from "vitest";
import { swapFinderFixture } from "./fixtures";
import type { FundamentalsRow } from "../src/domain/fundamentals";
import { evaluate, type Model, type Player } from "../src/domain/valuation";
import { breakdown } from "../src/domain/view/breakdown";
import type { NflverseData } from "../src/storage/nflverse-data";

type Data = NonNullable<NflverseData["fundamentals"]>;
type Stat = [value: number | null, rank: number | null, points: number];
const DEFS: [key: string, group: string, format: string][] = [
  ["snap_season", "Role", "pct"], ["r_snap", "Role", "pct"], ["tshare", "Role", "pct"], ["r_tshare", "Role", "pct"], ["exp_opp", "Role", "num1"],
  ["ez_tgt_share", "Scoring chances", "pct"], ["epa_tgt", "Efficiency", "snum2"], ["def_resid", "Matchup", "snum1"],
  ["implied", "Game", "num1"], ["spread", "Game", "snum1"], ["t_snap", "Depends on", "spct"], ["t_tsh", "Depends on", "spct"], ["ol_out", "Depends on", "num0"],
];
const USUAL: Record<string, Stat> = {
  snap_season: [0.8, 9, 0.1], r_snap: [0.6, 30, -0.1], tshare: [0.18, 9, 2.1], r_tshare: [0.16, 20, 0.8], exp_opp: [9.6, 2, 0.3], ez_tgt_share: [0.24, 1, -0.2],
  epa_tgt: [null, null, 0], def_resid: [-9.63, 3, -0.2], implied: [18.5, 3, -0.3], spread: [-3.5, 9, 0], t_snap: [-0.2, null, -0.4], t_tsh: [-0.02, null, 0.1], ol_out: [0, null, 0],
};
let base: Model;
beforeAll(async () => { const d = await swapFinderFixture(20); base = evaluate(d, d.settings); });

interface Other { stats?: Record<string, Stat>; owner?: string; games?: number; pos?: string; total?: number | null }
// Him, as a free agent, and the other players.
function build(others: Other[], stats: Record<string, Stat> = {}, extra: Partial<FundamentalsRow> = {}) {
  const all: Other[] = [{ stats, owner: "0" }, ...others], template = base.players.find((p) => p.pos === "WR")!;
  const players = all.map((x, i): Player => ({ ...template, id: String(i + 1), pos: (x.pos ?? "WR") as Player["pos"], owner: x.owner ?? "2", games: x.games ?? 10 }));
  const rows = all.map((x, i) => {
    const values = { ...USUAL, ...x.stats }, groups: Record<string, number> = { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 };
    for (const [key, group] of DEFS) groups[group] += values[key][2];
    return { espn: String(i + 1), pos: x.pos ?? "WR", team: "DEN", opp: "MIN", total: x.total === undefined ? 9.35 : x.total, groups, stats: DEFS.map(([key]) => values[key]), situations: [], ...(i ? {} : extra) };
  });
  const data = { base: { WR: 6.64 }, stats: { WR: DEFS.map(([key, group, format]) => ({ key, group, label: key, format, ranked: true })) }, rows } as unknown as Data;
  const m = { ...base, players, byId: new Map(players.map((p) => [p.id, p])) }, result = breakdown(m, data, "1")!;
  const group = (name: string) => result.groups.find((g) => g.name === name)!;
  return { ...result, group, line: (name: string, label: string) => group(name).stats.find((x) => x.label === label)! };
}
const snaps = (value: number): Other => ({ stats: { r_snap: [value, null, 0] } });

it("lists every stat in its group, with points on the group only", () => {
  const b = build([{}]);
  expect([b.total, b.average, b.hasBoth]).toEqual([9.35, "An average WR scores 6.6.", true]);
  expect(b.groups.map((g) => [g.name, g.points, g.stats.map((x) => x.label)])).toEqual([
    ["Role", "+3.2", ["Snaps", "Share of targets", "Work expected"]], ["Scoring chances", "−0.2", ["End-zone targets"]], ["Efficiency", "0.0", ["Value per target"]],
    ["Matchup", "−0.2", ["MIN against WRs"]], ["Game", "−0.3", ["Team points", "Point spread"]], ["Depends on", "−0.3", []],
  ]);
  expect(b.line("Role", "Work expected").value).toBe("with the betting line");
  expect([b.line("Game", "Team points").value, b.line("Game", "Point spread").value]).toEqual(["18.5 expected", "Underdog by 3.5"]);
});

it("ranks his last 3 games among players on teams who should play, on one scale with his season", () => {
  const b = build([snaps(0.5), snaps(0.9), { ...snaps(1), owner: "0" }, { ...snaps(1), games: 3 }, { ...snaps(1), pos: "TE" }, { ...snaps(1), total: null }]);
  const line = b.line("Role", "Snaps");
  expect(line).toMatchObject({ value: "60% lately, 80% season", reason: "", spoken: "Snaps: 60% lately, 80% season. 2nd of 3." });
  expect(line.rank).toMatchObject({ place: "2nd", of: 3, tone: "middle", marks: [0, 1] });
  expect(line.rank!.dot).toBeCloseTo(0.25);
  expect(line.rank!.before).toBeCloseTo(0.75);
});

it("uses the season when the last 3 games have no number, and says why a stat isn't ranked", () => {
  const line = build([{}], { r_snap: [null, null, 0] }).line("Role", "Snaps");
  expect(line).toMatchObject({ value: "80%", rank: { before: null } });
  expect(build([{}]).line("Efficiency", "Value per target")).toMatchObject({ value: "", rank: null, reason: "No games to judge yet" });
  expect(build([]).line("Role", "Snaps")).toMatchObject({ rank: null, reason: "No one to compare him with" });
});

it("lists what changed around him, largest first, with its direction and its points apart", () => {
  const changes = build([{}], { ol_out: [2, null, -0.1] }, {
    situations: [{ key: "ol_out", label: "2+ linemen out", effect: -1, who: ["Left Tackle", "Center"], chip: false }],
  } as Partial<FundamentalsRow>).group("Depends on").changes;
  // Falling targets can add points: the arrow follows the targets, the number follows his score.
  expect(changes.map((x) => [x.up, x.label, x.detail, x.points])).toEqual([
    [false, "Snaps falling", "60% lately, 80% season", "−0.4"], [false, "2 regular linemen out", "Left Tackle and Center", "−0.1"], [false, "Targets falling", "16% lately, 18% season", "+0.1"],
  ]);
  const none = build([{}], { t_snap: [0, null, 0], t_tsh: [0, null, 0] }).group("Depends on");
  expect(none).toMatchObject({ changes: [], empty: "Small changes only." });
});
