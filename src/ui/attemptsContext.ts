import { createContext, useContext } from "react";
import type { PassAttempts } from "../domain/player-trend";

// Each QB's nightly pass attempts for every screen: null until the nightly usage is loaded and fits the workbook.
export const PassAttemptsContext = createContext<PassAttempts | null>(null);
export const usePassAttempts = () => useContext(PassAttemptsContext);
