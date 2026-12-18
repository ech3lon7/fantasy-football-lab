import { createContext, useContext } from "react";
import type { NflverseData } from "../../storage/nflverse-data";

// The nightly fundamentals file as loaded; screens check its week against the workbook before using it.
export const FundamentalsContext = createContext<NflverseData["fundamentals"] | null>(null);
export const useFundamentalsData = () => useContext(FundamentalsContext) ?? null;
