import { calculateMppg } from "../../domain/mppg";
import { slumpOf, slumpText, type Slump } from "../../domain/slump";
import type { Model, Player } from "../../domain/valuation";
import { Chip } from "../../ui/primitives";

// A player's slump, only while he has an MPPG this week.
export function shownSlump(m: Model, p: Player): Slump | null {
  const slump = slumpOf(m, p);
  return slump && calculateMppg(m, p).value !== null ? slump : null;
}

export function SlumpChip({ slump }: { slump: Slump | null | undefined }) {
  return slump ? <Chip tone="warning" title={slumpText(slump)}>Slump</Chip> : null;
}
