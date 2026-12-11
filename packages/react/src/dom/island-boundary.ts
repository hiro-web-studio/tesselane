import { createContext } from "react";

/** Scoped to a single Island's independent server/client React tree. */
export const IslandBoundaryMode = createContext<"mark" | "inner" | undefined>(undefined);
export const islandCandidate = "data-tsl-island-candidate";
