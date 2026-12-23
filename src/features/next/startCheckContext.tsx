import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { NflverseData } from "../../storage/nflverse-data";
import { fundamentalsNotice, usableFundamentals } from "../../domain/fundamentals";
import { usableWeather, type CheckData } from "../../domain/start-check";
import type { Model } from "../../domain/valuation";
import { useRoles } from "../../ui/roleContext";
import { useFundamentalsData } from "./fundamentalsContext";

interface Shared { weather: NflverseData["weather"]; team: string; lineupsRaw: string | undefined; now: number }
const StartCheckContext = createContext<Shared>({ weather: null, team: "", lineupsRaw: undefined, now: 0 });

// The weather file, your team and its saved lineup for every screen. The clock moves on so a game that kicks off while
// the app is open drops out of the check.
export function StartCheckProvider({ weather, team, lineupsRaw, children }: Omit<Shared, "now"> & { children: ReactNode }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  const value = useMemo(() => ({ weather, team, lineupsRaw, now }), [weather, team, lineupsRaw, now]);
  return <StartCheckContext.Provider value={value}>{children}</StartCheckContext.Provider>;
}

export interface StartCheckInputs { data: CheckData; team: string; lineupsRaw: string | undefined; now: number; notice: string | null }
// The check's inputs, with each file used only for this workbook's week.
export function useStartCheck(m: Model): StartCheckInputs {
  const { weather, team, lineupsRaw, now } = useContext(StartCheckContext), fundamentals = useFundamentalsData(), roles = useRoles();
  return useMemo(() => {
    const usable = usableFundamentals(fundamentals, m);
    return {
      data: { fundamentals: usable, weather: usableWeather(weather, m), roles }, team, lineupsRaw, now,
      notice: usable ? null : fundamentalsNotice(fundamentals, m) ?? "Tonight's stats file isn't loaded, so there are no reasons to list.",
    };
  }, [fundamentals, weather, roles, team, lineupsRaw, now, m]);
}
