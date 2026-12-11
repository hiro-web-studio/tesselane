/** Compatibility entry: spacing and radius utilities (see ./css/). */
import { defaultUtilityResolver } from "./css/index.js";

interface Utility {
  declarations: Record<string, string>;
  order: number;
}

/** Resolves a padding, margin, or radius class with the default theme. */
export function resolveCssUtility(token: string): Utility | undefined {
  const utility = defaultUtilityResolver(token);
  if (!utility || (utility.group !== "spacing" && utility.group !== "radius") ||
    Object.keys(utility.declarations).some((property) => property.endsWith("gap"))) return;
  return { declarations: utility.declarations, order: utility.order };
}
