import type { MppgResult } from "../mppg";
import { AVAILABILITY_QUESTIONABLE_DNP } from "../availability";

export interface MppgBar { low: number; lowerMiddle: number; upperMiddle: number; high: number; value: number }
export interface MppgWarning { id: "lines" | "old-formula" | "qb-unconfirmed" | "questionable" | "espn-zero" | "range-position"; label: string; detail: string }

export function mppgBar(r: MppgResult): MppgBar | null {
  if (r.value === null || r.value === 0 || r.range === null) return null;
  const { low, lowerMiddle, upperMiddle, high } = r.range;
  return { low, lowerMiddle, upperMiddle, high, value: r.value };
}

export function mppgBarScale(bars: (MppgBar | null)[]): { min: number; max: number } {
  const usable = bars.filter((bar): bar is MppgBar => bar !== null);
  return { min: Math.min(0, ...usable.map((bar) => bar.low)), max: usable.length ? Math.max(...usable.map((bar) => bar.high)) : 0 };
}

export function mppgBarGeometry(bar: MppgBar, scale: { min: number; max: number }): { line: [number, number]; band: [number, number]; tick: number } {
  const pct = (x: number) => scale.max === scale.min ? 0 : Math.max(0, Math.min(100, (x - scale.min) / (scale.max - scale.min) * 100));
  return { line: [pct(bar.low), pct(bar.high)], band: [pct(bar.lowerMiddle), pct(bar.upperMiddle)], tick: pct(bar.value) };
}

export function mppgWarnings(r: MppgResult, pos: string): MppgWarning[] {
  if (r.value === null) return [];
  const warnings: MppgWarning[] = [];
  const positions = pos === "D/ST" ? pos : `${pos}s`;
  if (r.forecast === null) warnings.push({ id: "old-formula", label: "Old formula", detail: `No ${r.espnWeekly === null ? "ESPN weekly projection" : "nightly forecast"} for this player, so MPPG uses the old formula.` });
  if (r.forecast?.entry.qbUnconfirmed) warnings.push({ id: "qb-unconfirmed", label: "QB starter unconfirmed", detail: "His team has not settled on a starting quarterback, so this forecast is less certain." });
  if (!r.forecast && r.matchupEffect === null) warnings.push({ id: "lines", label: "Betting lines unavailable", detail: "No sportsbook line for this game, so MPPG has no matchup adjustment." });
  if (r.availability?.factor === AVAILABILITY_QUESTIONABLE_DNP) warnings.push({ id: "questionable", label: "Questionable, no practice: counted at 25%", detail: "Listed Questionable without practising, so MPPG counts a quarter of his forecast." });
  if (r.espnWeekly === 0) warnings.push({ id: "espn-zero", label: "ESPN projects 0", detail: "ESPN's weekly projection is 0, so MPPG is 0." });
  if (r.range?.group === "position") warnings.push({ id: "range-position", label: `Range from all ${positions} games`, detail: `Too few games at his forecast level, so the range uses every ${positions} game this season.` });
  return warnings;
}
