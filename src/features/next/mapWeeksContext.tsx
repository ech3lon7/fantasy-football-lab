import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { NO_WEEKS, type MapWeeks } from "../../domain/map-weeks";
import type { Model } from "../../domain/valuation";
import { NO_FIRST, type MapFirst } from "../../domain/view/map-team";
import { readMapWeeks, recordMapFirst, recordMapWeek } from "../../storage/map-weeks";
import { useStartCheck } from "./startCheckContext";

const MapWeeksContext = createContext<MapWeeks>(NO_WEEKS);
const MapFirstContext = createContext<MapFirst>(NO_FIRST);
export const useMapWeeks = () => useContext(MapWeeksContext);
// Each player's first MPPG of the week, for the trails.
export const useMapFirst = () => useContext(MapFirstContext);

// Saves this week's map numbers whenever the workbook, the nightly files or the clock move on. It never blocks the app:
// if the browser refuses to store anything, the maps work as before and the Week menu doesn't appear.
function Recorder({ m, owner, onSaved, onFirst }: { m: Model; owner: string; onSaved: (saved: MapWeeks) => void; onFirst: (first: MapFirst) => void }) {
  const { data, now } = useStartCheck(m);
  useEffect(() => {
    if (!data.fundamentals) return;
    let alive = true;
    recordMapWeek(owner, m, data, Date.now()).then((saved) => { if (alive) onSaved(saved); }).catch(() => {});
    recordMapFirst(owner, m, data, Date.now()).then((first) => { if (alive) onFirst(first); }).catch(() => {});
    return () => { alive = false; };
  }, [m, owner, data, now, onSaved, onFirst]);
  return null;
}
export function MapWeeksProvider({ m, owner, children }: { m: Model | null; owner: string; children: ReactNode }) {
  const [saved, setSaved] = useState(NO_WEEKS), [first, setFirst] = useState(NO_FIRST);
  useEffect(() => {
    let alive = true;
    setSaved(NO_WEEKS); setFirst(NO_FIRST);
    readMapWeeks(owner).then((weeks) => { if (alive) setSaved(weeks); }).catch(() => {});
    return () => { alive = false; };
  }, [owner]);
  return <MapWeeksContext.Provider value={saved}><MapFirstContext.Provider value={first}>
    {m && <Recorder m={m} owner={owner} onSaved={setSaved} onFirst={setFirst} />}{children}
  </MapFirstContext.Provider></MapWeeksContext.Provider>;
}
