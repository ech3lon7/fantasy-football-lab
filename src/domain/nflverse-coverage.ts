import type { Model } from "./valuation";

export function nflverseCoverage(model: Model, players: readonly { espn: string }[] | null) {
  const ids = new Set(players?.map((p) => p.espn));
  const rostered = model.players.filter((p) => p.owner !== "0" && p.pos !== "D/ST");
  const unmatched = rostered.filter((p) => !ids.has(p.id)).map((p) => p.name);
  return { matched: rostered.length - unmatched.length, total: rostered.length, unmatched };
}
