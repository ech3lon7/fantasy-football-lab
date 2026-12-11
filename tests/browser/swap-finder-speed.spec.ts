import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import type { SwapSpeedReport } from "./swap-finder-speed-loader";

let report: SwapSpeedReport;
test.beforeAll(() => {
  report = JSON.parse(execFileSync(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e",
    "import {measureSwapFinder} from './tests/browser/swap-finder-speed-loader.ts'; process.stdout.write(JSON.stringify(await measureSwapFinder()));",
  ], { encoding: "utf8" }));
  console.log(`SWAP_DIAGNOSTICS ${JSON.stringify(report)}`);
  expect(report.roster).toBe(16);
  expect(report.freeAgents).toBe(300);
});

test("swapCandidates 400 ms budget @speed", () => {
  test.setTimeout(800);
  const elapsed = report.swapCandidatesMs;
  console.log(`swapCandidates: ${elapsed.toFixed(3)} ms; budget 400 ms; limit 800 ms`);
  expect(elapsed).toBeLessThanOrEqual(400);
});

test("bestSwaps 6000 ms budget @speed", () => {
  test.setTimeout(12000);
  const elapsed = report.bestSwapsMs;
  console.log(`bestSwaps: ${elapsed.toFixed(3)} ms; budget 6000 ms; limit 12000 ms`);
  expect(elapsed).toBeLessThanOrEqual(6000);
});

test("four scores 60 ms step budget @speed", () => {
  test.setTimeout(120);
  console.log(`four scores: ${report.fourScoresMs.toFixed(3)} ms; budget 60 ms; limit 120 ms`);
  expect(report.fourScoresMs).toBeLessThanOrEqual(60);
});

test("starter swapCandidates 80 ms budget @speed", () => {
  test.setTimeout(160);
  console.log(`starter swapCandidates: ${report.starterCandidatesMs.toFixed(3)} ms; budget 80 ms; limit 160 ms`);
  expect(report.starterCandidatesMs).toBeLessThanOrEqual(80);
});

test("six-move swapFinderView stays within 25% of v1.19.1 and 100 ms @speed", () => {
  // Measured on unmodified v1.19.1 with the identical owner-approved warm-up.
  const movePauseBaseline = { zeroMs: 174.3904, sixMs: 425.9954 };
  const budget = Math.min(movePauseBaseline.sixMs * .25, 100);
  test.setTimeout(budget * 2);
  console.log(`swapFinderView: 0 moves ${report.viewZeroMs.toFixed(3)} ms; 6 moves ${report.viewSixMs.toFixed(3)} ms; baseline ${movePauseBaseline.sixMs.toFixed(3)} ms; budget ${budget} ms; limit ${budget * 2} ms`);
  expect(report.viewSixMs).toBeLessThanOrEqual(movePauseBaseline.sixMs * .25);
  expect(report.viewSixMs).toBeLessThanOrEqual(100);
});

test("historyRows appended seventh move 40 ms budget @speed", () => {
  test.setTimeout(80);
  console.log(`historyRows appended prefix: ${report.appendedHistoryMs.toFixed(3)} ms; budget 40 ms; limit 80 ms`);
  expect(report.appendedHistoryMs).toBeLessThanOrEqual(40);
});
