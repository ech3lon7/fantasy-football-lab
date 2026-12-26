import { createContext, useContext } from "react";
import type { NextGenStats } from "../domain/view/next-gen";

export const NextGenContext = createContext<ReadonlyMap<string, NextGenStats> | null>(null);
export const useNextGen = () => useContext(NextGenContext);
