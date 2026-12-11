import { useContext } from "react";
import type { ReactElement } from "react";
import { IslandRenderContext } from "./experimental-island.js";
import type { IslandProps } from "./experimental-island.js";

/**
 * Hydrate a single Cmp-UI produced by a default-exported component under
 * src/islands/. The component owns the boundary's children.
 */
export function Island<P extends object>(island: IslandProps<P>): ReactElement | null {
  return useContext(IslandRenderContext)({ ...island, boundary: "cmp-ui" });
}
