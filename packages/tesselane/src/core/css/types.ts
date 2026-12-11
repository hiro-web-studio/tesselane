import type { CqiReference } from "./values.js";

/**
 * - spacing, radius: written under `util-spacing` / `util-radius`
 * - color, typography, border, effect: written under the element's role
 */
export type UtilityGroup =
  | "spacing"
  | "radius"
  | "color"
  | "typography"
  | "border"
  | "effect"
  | "flex"
  | "layout";

/**
 * Declarations that depend on another utility of the same element:
 * a font size's default line height yields to `leading-*`, and a border
 * width uses the style set by `border-<style>`.
 */
export type UtilityCoupling =
  | "font-size"
  | "leading"
  | "border-width"
  | "border-style";

export interface ResolvedUtility {
  token: string;
  group: UtilityGroup;
  /**
   * Declarations that work on their own, also next to other utilities in
   * other rules (CSS-variable based where values must combine). Used for
   * one-class rules and whenever coupled utilities use different variants.
   */
  declarations: Record<string, string>;
  /**
   * Variable-free declarations, used in aggregated output when all coupled
   * utilities of the element share one variant chain.
   */
  staticDeclarations?: Record<string, string>;
  coupling?: UtilityCoupling;
  /** Variants (`hover`, `focus`, `md`, `dark`) in written order. */
  variants: string[];
  /** Cascade order inside one variant group (lower is emitted first). */
  order: number;
  /**
   * True when the value was converted to cqi of the reference width (a
   * scale value): the declarations then depend on the column.
   */
  relative?: true;
  /** Bit mask of the conditions (variants and the PC side), used to order rules. */
  variantOrder: number;
  /**
   * The PC side of an SP:PC pair (`p-2:4` resolves to `p-2` with `p-4` here,
   * under the PC container condition). Same token, same family.
   */
  responsive?: ResolvedUtility;
}

/**
 * Recognizes one class token, or returns undefined for other classes. With
 * a `reference`, scale values are cqi of that column (or page) width;
 * without one they use the legacy `referenceWidth` settings.
 */
export interface UtilityResolver {
  (token: string, reference?: CqiReference): ResolvedUtility | undefined;
  /** Whether an unresolved token was written as an explicit positioning utility. */
  invalidPositioningValue?(token: string): boolean;
  /** Whether `css.rules` defines a class with this exact name. */
  isManualClass?(token: string): boolean;
}
