import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { NO_WEEKS, type MapWeeks } from "../../domain/map-weeks";
import type { Model } from "../../domain/valuation";
import { readMapWeeks, recordMapWeek } from "../../storage/map-weeks";
import { useStartCheck } from "./startCheckContext";

const MapWeeksContext = createContext<MapWeeks>(NO_WEEKS);
export const useMapWeeks = () => useContext(MapWeeksContext);

// Saves this week's map numbers whenever the workbook, the nightly files or the clock move on. It never blocks the app:
// if the browser refuses to store anything, the maps work as before and the Week menu doesn't appear.
function Recorder({ m, owner, onSaved }: { m: Model; owner: string; onSaved: (saved: MapWeeks) => void }) {
  const { data, now } = useStartCheck(m);
  useEffect(() => {
    if (!data.fundamentals) return;
    let alive = true;
    recordMapWeek(owner, m, data, Date.now()).then((saved) => { if (alive) onSaved(saved); }).catch(() => {});
    return () => { alive = false; };
  }, [m, owner, data, now, onSaved]);
  return null;
}
export function MapWeeksProvider({ m, owner, children }: { m: Model | null; owner: string; children: ReactNode }) {
  const [saved, setSaved] = useState(NO_WEEKS);
  useEffect(() => {
    let alive = true;
    setSaved(NO_WEEKS);
    readMapWeeks(owner).then((weeks) => { if (alive) setSaved(weeks); }).catch(() => {});
    return () => { alive = false; };
  }, [owner]);
  return <MapWeeksContext.Provider value={saved}>{m && <Recorder m={m} owner={owner} onSaved={setSaved} />}{children}</MapWeeksContext.Provider>;
}
