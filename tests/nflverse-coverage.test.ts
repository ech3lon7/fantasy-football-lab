import { expect, it } from "vitest";
import { nflverseCoverage } from "../src/domain/nflverse-coverage";
import { evaluate } from "../src/domain/valuation";
import { fixture } from "./fixtures";

it("matches rostered non-D/ST players by ESPN ID and lists unmatched names", async () => {
  const d = await fixture();
  const model = evaluate(d, d.settings);
  model.players.push({ ...model.players[0], id: "defense", pos: "D/ST" });
  expect(nflverseCoverage(model, [{ espn: "1" }, { espn: "100" }])).toEqual({
    matched: 1, total: 2, unmatched: ["Synthetic 2"],
  });
  expect(nflverseCoverage(model, [{ espn: "1" }, { espn: "2" }])).toEqual({
    matched: 2, total: 2, unmatched: [],
  });
});

it("reports absent IDs and an empty roster without changing the model", async () => {
  const d = await fixture();
  const model = evaluate(d, d.settings);
  const before = structuredClone(model);
  expect(nflverseCoverage(model, null)).toEqual({
    matched: 0, total: 2, unmatched: ["Synthetic 1", "Synthetic 2"],
  });
  expect(model).toEqual(before);
  expect(nflverseCoverage({ ...model, players: [] }, [])).toEqual({
    matched: 0, total: 0, unmatched: [],
  });
});
