import { expect, it } from "vitest";
import type { FundamentalsRow } from "../src/domain/fundamentals";
import { breakdown, tileWord } from "../src/domain/view/breakdown";
import type { NflverseData } from "../src/storage/nflverse-data";

type Data = NonNullable<NflverseData["fundamentals"]>;
type Stat = [value: number | null, rank: number | null, points: number];
const DEFS: [key: string, group: string, format: string, ranked: boolean, helps: boolean][] = [
  ["snap_season", "Role", "pct", true, true], ["r_snap", "Role", "pct", true, true],
  ["tshare", "Role", "pct", true, true], ["r_tshare", "Role", "pct", true, true], ["exp_opp", "Role", "num1", true, true],
  ["ez_tgt_share", "Scoring chances", "pct", true, false], ["epa_tgt", "Efficiency", "snum2", true, true],
  ["def_resid", "Matchup", "snum1", true, true], ["implied", "Game", "num1", true, true],
  ["t_snap", "Depends on", "spct", false, true], ["t_tsh", "Depends on", "spct", false, false], ["ol_out", "Depends on", "num0", false, false],
];
const USUAL: Record<string, Stat> = {
  snap_season: [0.37, 2, 0.1], r_snap: [0.29, 3, -0.1], tshare: [0.18, 1, 2.1], r_tshare: [0.16, 2, 0.8], exp_opp: [9.6, 2, 0.3],
  ez_tgt_share: [0.24, 1, -0.2], epa_tgt: [null, null, 0], def_resid: [-9.63, 3, -0.2], implied: [18.5, 3, -0.3], t_snap: [-0.08, null, -0.4], t_tsh: [-0.02, null, 0.1], ol_out: [0, null, 0],
};
function build(stats: Record<string, Stat> = {}, extra: Partial<FundamentalsRow> = {}) {
  const row = (id: string, values: Record<string, Stat>, more: Partial<FundamentalsRow> = {}) => {
    const groups: Record<string, number> = { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": 0 };
    for (const [key, group] of DEFS) groups[group] += values[key][2];
    return { gsis: id, espn: id, name: id, pos: "WR", team: "DEN", opp: "MIN", total: 9.35, groups, stats: DEFS.map(([key]) => values[key]), situations: [], since: null, signs: [], stash: null, volume: { targets: 7 }, plays: { text: "Active", rate: null }, ...more } as unknown as FundamentalsRow;
  };
  const him = row("1", { ...USUAL, ...stats }, extra), data = {
    base: { WR: 6.64 }, stats: { WR: DEFS.map(([key, group, format, ranked, helps]) => ({ key, group, label: key, format, ranked, helps })) },
    rows: [him, row("2", USUAL), row("3", USUAL)],
  } as unknown as Data;
  const result = breakdown(data, him);
  return { ...result, tile: (name: string) => result.tiles.find((t) => t.name === name)! };
}

it("turns points into the tile's word after rounding", () => {
  expect([1.5, 1.44, 0.26, 0.24, 0, -0.24, -0.26, -1.44, -1.46].map(tileWord)).toEqual(["Big plus", "Plus", "Plus", "Even", "Even", "Even", "Minus", "Minus", "Big minus"]);
});

it("puts season and last-3 stats on one line with their points added", () => {
  const b = build(), role = b.tile("Role"), targets = role.lines.find((x) => x.label === "Share of targets")!;
  expect([b.total, b.average, b.tiles.length]).toEqual([9.35, 6.64, 6]);
  expect([role.word, role.points, role.reason]).toEqual(["Big plus", "+3.2", "18% of Denver's targets"]);
  expect(role.lines.map((x) => x.label)).toEqual(["Snaps", "Share of targets", "Workload with the betting line"]);
  expect(targets).toMatchObject({ value: "16%, season 18%", rank: "2nd", points: "+2.9", season: 1, now: 0.5 });
  // The workload line has a rank and no number: the rank also counts the betting line.
  expect(role.lines[2]).toMatchObject({ value: "", rank: "2nd", season: null, now: 0.5 });
});

it("gives each tile a reason that agrees with its points", () => {
  const b = build();
  expect(b.tile("Scoring chances")).toMatchObject({ word: "Even", reason: "End-zone targets: 1st", note: true });
  expect(b.tile("Efficiency")).toMatchObject({ word: "Even", reason: "No games to judge yet" });
  expect(b.tile("Efficiency").lines[0]).toMatchObject({ value: "No games to judge yet", rank: null, now: null });
  expect(b.tile("Matchup").reason).toBe("MIN allows WRs 9.6 fewer points than expected");
  expect(b.tile("Game")).toMatchObject({ word: "Minus", reason: "His team should score about 19" });
  expect(b.tile("Depends on")).toMatchObject({ word: "Minus", reason: "Snaps falling" });
  expect(build({ exp_opp: [9.6, 2, 4] }).tile("Role").reason).toBe("About 7 targets expected");
  expect(build({ ez_tgt_share: [0.24, 1, -0.5] }).tile("Scoring chances").reason).toBe("Several small things");
  // Falling targets can add points, but they never explain a plus.
  expect(build({ t_snap: [0, null, 0], t_tsh: [-0.07, null, 0.4] }).tile("Depends on")).toMatchObject({ word: "Plus", reason: "Several small things" });
});

it("lists what changed around him, with names and the rest in one line", () => {
  const out = build({ ol_out: [2, null, -0.1] }, {
    groups: { Role: 0, "Scoring chances": 0, Efficiency: 0, Matchup: 0, Game: 0, "Depends on": -0.2 },
    situations: [{ key: "ol_out", label: "2+ linemen out", effect: -1, who: ["Left Tackle", "Center"], chip: false }],
  } as Partial<FundamentalsRow>).tile("Depends on");
  expect(out.lines.map((x) => [x.label, x.detail, x.points])).toEqual([
    ["Snaps falling", "29% lately, 37% season", "−0.4"], ["2 regular linemen out", "Left Tackle and Center", "−0.1"],
    ["Targets falling", "16% lately, 18% season", "+0.1"], ["Everything else", "Against the average WR", "+0.2"],
  ]);
});
