import { playerVerdicts, type CheckData } from "./start-check";
import type { Model } from "./valuation";

// The pick-up filter (approved scouting-map proposal). It sorts the verdicts on the player card into three groups and changes none of them.
export const worthOptions = ["Starter upgrade", "Depth", "Stash"] as const;
export type WorthGroup = (typeof worthOptions)[number];

// Every player on another team or a free agent whose pick-up verdict is a yes, in the first group that fits.
export function worthGroups(m: Model, data: CheckData, team: string, lineupsRaw: string | undefined, now: number): Map<string, WorthGroup> {
  const groups = new Map<string, WorthGroup>();
  for (const p of m.players) {
    if (p.owner === team || p.blendedExpected === null) continue;
    const verdicts = playerVerdicts(m, data, team, lineupsRaw, p.id, now);
    if (verdicts?.roster.tone !== "good") continue;
    groups.set(p.id, verdicts.start.tone === "good" ? "Starter upgrade" : verdicts.roster.word === "Yes, worth a stash" ? "Stash" : "Depth");
  }
  return groups;
}
