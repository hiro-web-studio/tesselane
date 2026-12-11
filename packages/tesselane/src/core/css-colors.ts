/** Compatibility entry: color utilities (see ./css/). */
import { defaultUtilityResolver } from "./css/index.js";
import type { ColorVariant } from "./css/index.js";

export { colorVariants } from "./css/index.js";

/** Resolves a text, background, or border color class with the default theme. */
export function resolveColorUtility(name: string) {
  const utility = defaultUtilityResolver(name);
  // Shadow and ring colors are written through --tsl-* variables.
  if (utility?.group !== "color" ||
    Object.keys(utility.declarations).some((property) => property.startsWith("--"))) return;
  return {
    declarations: utility.declarations,
    variants: utility.variants as ColorVariant[],
    order: utility.order,
  };
}
