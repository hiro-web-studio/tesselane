import { createContext, useContext } from "react";
import type { ComponentType, ReactElement } from "react";

export interface IslandProps<P extends object> {
  source: string;
  component: ComponentType<P>;
  props: P;
}

export const IslandRenderContext = createContext<<P extends object>(
  island: IslandProps<P> & { boundary?: "cmp-ui" }
) => ReactElement | null>(() => {
  throw new Error("TESSELANE: Islands require an islands SSG page and cannot be nested inside another island.");
});

/** Experimental: the source must be the component's default-exporting module. */
export function ExperimentalIsland<P extends object>(island: IslandProps<P>): ReactElement | null {
  return useContext(IslandRenderContext)(island);
}
