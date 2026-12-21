import { expect, it } from "vitest";
import { edgeOf, edgeText, fundamentalsEdge, mapDots, type PlayerMap } from "../src/domain/view/player-map";

it("is the distance from what is usual for his position and MPPG", () => {
  const line = [5, 10, 15].map((mppg) => ({ pos: "WR" as const, mppg, fundamentals: 2 + mppg / 2 })), edge = fundamentalsEdge(line);
  expect(edge(line[2])).toBeCloseTo(0);
  expect(edge({ pos: "WR", mppg: 20, fundamentals: 15 })).toBeCloseTo(3);
  // Other positions have their own line; one player alone is usual for himself.
  expect(fundamentalsEdge([...line, { pos: "TE", mppg: 8, fundamentals: 3 }])({ pos: "TE", mppg: 8, fundamentals: 3 })).toBe(0);
  // Nobody at the top is pushed down for being good: over everyone, the edge doesn't follow MPPG.
  const all = [[3, 6], [6, 6], [9, 10], [14, 11], [20, 17]].map(([mppg, fundamentals]) => ({ pos: "RB" as const, mppg, fundamentals })), e = fundamentalsEdge(all);
  expect(all.reduce((sum, p) => sum + e(p), 0)).toBeCloseTo(0);
  expect(all.reduce((sum, p) => sum + e(p) * p.mppg, 0)).toBeCloseTo(0);
});

const rows = [[8, 9], [12, 11], [16, 17]].map(([mppg, fundamentals], i) => ({ id: String(i), pos: "WR" as const, mppg, fundamentals }));
const map = {
  players: rows.map((r) => ({ ...r, week: { mppg: r.mppg, fundamentals: r.fundamentals, ranks: { mppg: 1, fundamentals: 1 } }, marks: {}, arrows: {} })),
} as unknown as PlayerMap;

it("compares with the fitted line while keeping the raw fundamentals height", () => {
  const player = map.players[1];
  expect(edgeOf(map, player)).toBeCloseTo(fundamentalsEdge(rows)(rows[1]));
  expect(mapDots(map, "week", "WR").find((d) => d.player.id === player.id)?.y).toBe(rows[1].fundamentals);
});

it("describes edges at and between the thresholds", () => {
  expect(edgeText(0.5)).toBe("Fundamentals edge +0.5: better than usual for his MPPG.");
  expect(edgeText(-0.5)).toBe("Fundamentals edge −0.5: worse than usual for his MPPG.");
  expect(edgeText(0.2)).toBe("Fundamentals edge 0.2: about usual for his MPPG.");
  expect(edgeText(-0.2)).toBe("Fundamentals edge −0.2: about usual for his MPPG.");
  expect(edgeText(null)).toBe("");
});

it("returns null for players outside Best of the week", () => {
  const player = map.players[0];
  const outside = { ...player, id: "outside", week: { ...player.week!, ranks: { mppg: 76, fundamentals: 76 } } };
  const noWeek = { ...player, id: "no-week", week: null };
  const withOthers = { ...map, players: [...map.players, outside, noWeek] };
  expect(edgeOf(withOthers, outside)).toBeNull();
  expect(edgeOf(withOthers, noWeek)).toBeNull();
  expect(edgeOf(withOthers, { ...player, id: "absent" })).toBeNull();
});
