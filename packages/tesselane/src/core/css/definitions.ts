/**
 * Utility Definitions: utility names, their directions, the CSS properties
 * they set, and their cascade order. Values come from theme tokens.
 *
 * cqi utilities (padding, margin, gap, font size, and any later one) also
 * declare `arbitrary`: the `LengthRule` for their `[...]`/`(...)` values,
 * which keep their units (see `cqiValue` in resolver.ts).
 */
import { gradientRegistrations } from "./background.js";
import type { LengthRule } from "./values.js";

/** Data-type hints of arbitrary cqi utility values (`[length:16px]`). */
const lengthHints = ["length", "percentage"] as const;

/** Spacing (`p*`, `m*`): logical directions only. */
export const spacingDefinition = {
  prefixes: { p: "padding", m: "margin" },
  directions: {
    "": "", x: "-inline", y: "-block",
    is: "-inline-start", ie: "-inline-end",
    bs: "-block-start", be: "-block-end",
    s: "-inline-start", e: "-inline-end",
  },
  /** Arbitrary values: no negative padding; margin allows `auto`. */
  arbitrary: {
    padding: { hints: lengthHints },
    margin: { negative: true, keywords: ["auto"], hints: lengthHints },
  } satisfies Record<string, LengthRule>,
  /** Shorthand first, then axes, then single sides. */
  order(suffix: string): number {
    return suffix ? (suffix === "-inline" || suffix === "-block" ? 1 : 2) : 0;
  },
} as const;

/** Border radius (`rounded*`): physical and logical sides and corners. */
export const radiusDefinition = {
  directions: {
    "": [], s: ["start-start", "end-start"], e: ["start-end", "end-end"],
    t: ["top-left", "top-right"], r: ["top-right", "bottom-right"],
    b: ["bottom-right", "bottom-left"], l: ["top-left", "bottom-left"],
    ss: ["start-start"], se: ["start-end"], es: ["end-start"], ee: ["end-end"],
    tl: ["top-left"], tr: ["top-right"], bl: ["bottom-left"], br: ["bottom-right"],
  } as Record<string, readonly string[]>,
  order(sides: number): number {
    return sides === 2 ? 1 : sides === 1 ? 2 : 0;
  },
} as const;

/** Color variants: pseudo-class and media condition. */
export const colorVariants = {
  hover: { pseudo: ":hover", media: "(hover: hover)" },
  focus: { pseudo: ":focus", media: "" },
  md: { pseudo: "", media: "(width >= 48rem)" },
  dark: { pseudo: "", media: "(prefers-color-scheme: dark)" },
} as const;

export type ColorVariant = keyof typeof colorVariants;

/**
 * Every rule condition in cascade order: the bit order of
 * `ResolvedUtility.variantOrder`, so rules are emitted base first, then
 * hover, focus, md, the PC side of SP:PC pairs (`pc`), and dark, with their
 * combinations in between. `pc` is not a variant users write; it comes from
 * the pair syntax (see responsive.ts).
 */
export const conditionNames = ["hover", "focus", "md", "pc", "dark"] as const;
export type ConditionName = typeof conditionNames[number];
/** The condition of the PC side of an SP:PC pair. */
export const pcCondition: ConditionName = "pc";

/** Text, background, and border colors. */
export const colorDefinition = {
  borderDirections: {
    "": "border-color",
    x: "border-inline-color", y: "border-block-color",
    s: "border-inline-start-color", e: "border-inline-end-color",
    bs: "border-block-start-color", be: "border-block-end-color",
    t: "border-top-color", r: "border-right-color",
    b: "border-bottom-color", l: "border-left-color",
  } as Record<string, string>,
  keywords: new Map([
    ["inherit", "inherit"], ["current", "currentcolor"], ["transparent", "transparent"],
  ]) as ReadonlyMap<string, string>,
  /** Border sides first, then background, then text. */
  order(property: string): number {
    if (property === "color") return 30;
    if (property === "background-color") return 29;
    return 10 + Object.values(colorDefinition.borderDirections).indexOf(property);
  },
  /** Properties written through a `--tsl-*-color` variable in aggregated output. */
  colorProperties: new Set([
    "color", "background-color", "border-color",
    "border-inline-color", "border-block-color",
    "border-inline-start-color", "border-inline-end-color",
    "border-block-start-color", "border-block-end-color",
    "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  ]) as ReadonlySet<string>,
  /** Custom property that carries a color in aggregated output. */
  variable(property: string): string {
    if (property === "color") return "--tsl-text-color";
    if (property === "background-color") return "--tsl-bg-color";
    return "--tsl-" + property;
  },
};

/** Gap (`gap-*`, `gap-x-*`, `gap-y-*`), part of the spacing group. */
export const gapDefinition = {
  axes: { "": "gap", x: "column-gap", y: "row-gap" } as Record<string, string>,
  arbitrary: { hints: lengthHints } satisfies LengthRule,
  order(axis: string): number {
    return axis ? 1 : 0;
  },
};

/**
 * Typography. Cascade order follows Tailwind's property order: font size,
 * line height, font weight, letter spacing.
 */
export const typographyDefinition = {
  order: {
    "font-size": 50,
    "line-height": 51,
    "font-weight": 52,
    "letter-spacing": 53,
  } as Record<string, number>,
  leadingVariable: "--tsl-leading",
  /** `text-[...]` font sizes (non-negative lengths and percentages). */
  fontSizeArbitrary: { hints: lengthHints } satisfies LengthRule,
};

/** Border width and style. Shorthands come before sides, style last. */
export const borderDefinition = {
  directions: {
    "": "", x: "-inline", y: "-block", s: "-inline-start", e: "-inline-end",
    bs: "-block-start", be: "-block-end", t: "-top", r: "-right", b: "-bottom", l: "-left",
  } as Record<string, string>,
  styles: new Set(["solid", "dashed", "dotted", "double", "hidden", "none"]),
  styleVariable: "--tsl-border-style",
  order(direction: string): number {
    if (!direction) return 40;
    return direction === "x" || direction === "y" ? 41 : 42;
  },
  styleOrder: 43,
};

/**
 * Box shadow family. Shadow, inset shadow, ring, and inset ring each set
 * one layer variable; `box-shadow` combines all four, so they never replace
 * each other.
 */
export const effectDefinition = {
  layers: {
    shadow: "--tsl-shadow",
    "inset-shadow": "--tsl-inset-shadow",
    ring: "--tsl-ring-shadow",
    "inset-ring": "--tsl-inset-ring-shadow",
  } as Record<string, string>,
  colors: {
    shadow: "--tsl-shadow-color",
    "inset-shadow": "--tsl-inset-shadow-color",
    ring: "--tsl-ring-color",
    "inset-ring": "--tsl-inset-ring-color",
  } as Record<string, string>,
  alphas: {
    shadow: "--tsl-shadow-alpha",
    "inset-shadow": "--tsl-inset-shadow-alpha",
  } as Record<string, string>,
  ringInset: "--tsl-ring-inset",
  /** Same layer order as Tailwind (without ring offset). */
  boxShadow:
    "var(--tsl-inset-shadow), var(--tsl-inset-ring-shadow), " +
    "var(--tsl-ring-shadow), var(--tsl-shadow)",
  order: {
    opacity: 60,
    shadow: 70, "shadow-color": 71,
    "inset-shadow": 72, "inset-shadow-color": 73,
    ring: 74, "ring-color": 75, "ring-inset": 76,
    "inset-ring": 77, "inset-ring-color": 78,
  } as Record<string, number>,
};

export interface PropertyRegistration {
  syntax: string;
  initialValue?: string;
}

/**
 * `@property` registrations for TESSELANE variables. All are non-inheriting
 * so a value set on one element never reaches its descendants. Color
 * variables (`--tsl-text-color`, ...) use the default `*` registration.
 */
export const variableRegistrations: Readonly<Record<string, PropertyRegistration>> = {
  ...gradientRegistrations,
  "--tsl-leading": { syntax: "*" },
  "--tsl-border-style": { syntax: "*" },
  "--tsl-shadow": { syntax: "*", initialValue: "0 0 #0000" },
  "--tsl-inset-shadow": { syntax: "*", initialValue: "0 0 #0000" },
  "--tsl-ring-shadow": { syntax: "*", initialValue: "0 0 #0000" },
  "--tsl-inset-ring-shadow": { syntax: "*", initialValue: "0 0 #0000" },
  "--tsl-shadow-color": { syntax: "*" },
  "--tsl-inset-shadow-color": { syntax: "*" },
  "--tsl-ring-color": { syntax: "*" },
  "--tsl-inset-ring-color": { syntax: "*" },
  "--tsl-shadow-alpha": { syntax: "<percentage>", initialValue: "100%" },
  "--tsl-inset-shadow-alpha": { syntax: "<percentage>", initialValue: "100%" },
  "--tsl-ring-inset": { syntax: "*" },
};

/**
 * Flex utilities (Tailwind CSS v4.3.5). Cascade order follows Tailwind's
 * property order: order, flex, flex-shrink, flex-grow, flex-basis, then
 * flex-wrap; a later `basis-*` overrides the basis of a `flex-*` shorthand.
 */
export const flexDefinition = {
  order: {
    order: 20,
    flex: 21,
    "flex-shrink": 22,
    "flex-grow": 23,
    "flex-basis": 24,
    "flex-wrap": 25,
  } as Record<string, number>,
  wraps: new Set(["nowrap", "wrap", "wrap-reverse"]),
  /** `flex-<keyword>` values. */
  flexKeywords: new Map([["auto", "auto"], ["initial", "0 auto"], ["none", "none"]]),
  /** `basis-<keyword>` values (the numeric scale and fractions aside). */
  basisKeywords: new Map([["auto", "auto"], ["full", "100%"], ["px", "1px"]]),
  /** `order-first` / `order-last` / `order-none`. */
  orderKeywords: new Map([["first", "-9999"], ["last", "9999"], ["none", "0"]]),
  /** `basis-[...]` values: non-negative lengths and percentages. */
  basisArbitrary: { hints: lengthHints } satisfies LengthRule,
};
