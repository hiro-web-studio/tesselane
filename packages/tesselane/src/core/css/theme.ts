/**
 * Project Overrides: `css.utilities` in tesselane.config.ts, validated and
 * merged over the theme tokens.
 *
 *   css: {
 *     utilities: {
 *       spacing: { referenceWidth: 1408, baseStep: 4 },
 *       radius: { lg: "0.625rem", card: "12px", DEFAULT: "0.25rem" },
 *       colors: { brand: "oklch(60% 0.2 250)" },
 *       fontSize: { referenceWidth: 1280, xl: 20, hero: { size: 56, lineHeight: "1.1" } },
 *       fontWeight: { bold: 700 },
 *       letterSpacing: { wide: "0.025em" },
 *       lineHeight: { snug: "1.375" },
 *       shadow: { card: "0 2px 8px rgb(0 0 0 / 0.12)" },
 *       insetShadow: { well: "inset 0 1px 2px rgb(0 0 0 / 0.1)" },
 *     },
 *   }
 *
 * Every key is optional and merges over the Tailwind CSS v4 defaults.
 */
import { colorDefinition, radiusDefinition } from "./definitions.js";
import {
  defaultColorPalette,
  defaultRadius,
  defaultRadiusTokens,
  defaultSpacingTokens,
} from "./tokens.js";
import type { SpacingTokens } from "./tokens.js";
import {
  defaultFontSizeTokens,
  defaultFontWeightTokens,
  defaultLetterSpacingTokens,
  defaultLineHeightTokens,
} from "./typography-tokens.js";
import type { FontSizeToken } from "./typography-tokens.js";
import {
  defaultBorderWidth,
  defaultInsetShadowTokens,
  defaultRingWidth,
  defaultShadowTokens,
} from "./effect-tokens.js";
import { arbitraryValue, splitTopLevel, validLength, validPropertyValue, validValue } from "./values.js";
import { defaultAspectRatios } from "./positioning.js";
import { defaultContainerTokens } from "./flex-tokens.js";

export interface TesselaneUtilitiesConfig {
  spacing?: Partial<SpacingTokens>;
  /** Radius names for `rounded-<name>`; `DEFAULT` sets bare `rounded`. */
  radius?: Readonly<Record<string, string>>;
  /** Color names for `text-<name>`, `bg-<name>`, `border-<name>`, ... */
  colors?: Readonly<Record<string, string>>;
  /**
   * Font sizes for `text-<name>`: px at `referenceWidth` (written as cqi),
   * optionally with a default line height. `referenceWidth` defaults to
   * `spacing.referenceWidth`.
   */
  fontSize?: Readonly<{ referenceWidth?: number } & Record<string, number | FontSizeConfig | undefined>>;
  /** Weights for `font-<name>`. */
  fontWeight?: Readonly<Record<string, number | string>>;
  /** Letter spacing for `tracking-<name>`. */
  letterSpacing?: Readonly<Record<string, string>>;
  /** Line heights for `leading-<name>` and `text-<size>/<name>`. */
  lineHeight?: Readonly<Record<string, number | string>>;
  /** Shadows for `shadow-<name>`; `DEFAULT` sets bare `shadow`. */
  shadow?: Readonly<Record<string, string>>;
  /** Inset shadows for `inset-shadow-<name>`. */
  insetShadow?: Readonly<Record<string, string>>;
  /** Named sizes for `basis-<name>` (Tailwind's `--container-*`, rem). */
  containers?: Readonly<Record<string, string>>;
  /** Named ratios for `aspect-<name>`. */
  aspectRatio?: Readonly<Record<string, string>>;
}

export interface FontSizeConfig {
  /** px at the reference width. */
  size: number;
  /** Default line height (`leading-*` overrides it). */
  lineHeight?: number | string;
}

export interface UtilityTheme {
  spacing: Readonly<SpacingTokens>;
  radius: { default: string; scale: ReadonlyMap<string, string> };
  colors: ReadonlyMap<string, string>;
  fontSize: { referenceWidth: number; sizes: ReadonlyMap<string, FontSizeToken> };
  fontWeight: ReadonlyMap<string, string>;
  letterSpacing: ReadonlyMap<string, string>;
  lineHeight: ReadonlyMap<string, string>;
  shadow: ReadonlyMap<string, string>;
  insetShadow: ReadonlyMap<string, string>;
  borderWidth: string;
  ringWidth: string;
  containers: ReadonlyMap<string, string>;
  aspectRatio: ReadonlyMap<string, string>;
}

export const defaultUtilityTheme: UtilityTheme = {
  spacing: defaultSpacingTokens,
  radius: { default: defaultRadius, scale: defaultRadiusTokens },
  colors: defaultColorPalette,
  fontSize: { referenceWidth: defaultSpacingTokens.referenceWidth, sizes: defaultFontSizeTokens },
  fontWeight: defaultFontWeightTokens,
  letterSpacing: defaultLetterSpacingTokens,
  lineHeight: defaultLineHeightTokens,
  shadow: defaultShadowTokens,
  insetShadow: defaultInsetShadowTokens,
  borderWidth: defaultBorderWidth,
  ringWidth: defaultRingWidth,
  containers: defaultContainerTokens,
  aspectRatio: defaultAspectRatios,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fail(path: string, message: string): never {
  throw new Error(`TESSELANE: css.utilities${path} ${message}`);
}

function onlyKeys(value: Record<string, unknown>, keys: string[], path: string) {
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) {
    fail(path, `has an unknown option ${JSON.stringify(unknown)}. Use ${keys.join(", ")}.`);
  }
}

const tokenName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const namedToken = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const pixelNumber = (value: unknown, max: number) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= max &&
  /^\d+(?:\.\d{1,4})?$/.test(String(value));

/** Validates `{ name: value }` and returns its entries. */
function tokenEntries(
  value: unknown,
  key: string,
  description: string,
  check: (name: string, token: unknown, path: string) => void,
  skip: string[] = []
) {
  if (value === undefined) return;
  if (!isPlainObject(value)) fail(`.${key}`, `must be an object of ${description}.`);
  for (const [name, token] of Object.entries(value)) {
    if (skip.includes(name)) continue;
    check(name, token, `.${key}[${JSON.stringify(name)}]`);
  }
}

/**
 * Token names are lowercase. `letter` names must start with a letter where
 * a numeric name would hide the number scale (`leading-6`).
 */
function lowercaseName(name: string, path: string, reserved: readonly string[] = [], letter = false) {
  if (!(letter ? namedToken : tokenName).test(name) || reserved.includes(name)) {
    fail(path, "must use a lowercase name" + (letter ? " that starts with a letter" : "") +
      (reserved.length ? ` and is not ${reserved.join(", ")}.` : "."));
  }
}

function lineHeightValue(value: unknown, path: string) {
  if (!((typeof value === "number" && Number.isFinite(value) && value >= 0) ||
    (typeof value === "string" && validPropertyValue(value.trim(), "line-height")))) {
    fail(path, "must be a line height such as 1.5, \"1.5rem\", or \"calc(1.75 / 1.25)\".");
  }
}

function shadowValue(value: unknown, path: string) {
  if (typeof value !== "string" || !validPropertyValue(value.trim(), "box-shadow") ||
    value.trim() === "none") {
    fail(path, "must be a box-shadow value such as \"0 1px 3px rgb(0 0 0 / 0.1)\".");
  }
}

function validateTypography(value: Record<string, unknown>) {
  if (value.fontSize !== undefined) {
    if (!isPlainObject(value.fontSize)) fail(".fontSize", "must be an object of font size names to px.");
    const { referenceWidth } = value.fontSize;
    if (referenceWidth !== undefined &&
      (!Number.isInteger(referenceWidth) || (referenceWidth as number) < 1 ||
        (referenceWidth as number) > 100000)) {
      fail(".fontSize.referenceWidth", "must be an integer number of pixels from 1 to 100000.");
    }
    const colors = new Set([...defaultColorPalette.keys(), ...Object.keys(isPlainObject(value.colors) ? value.colors : {})]);
    tokenEntries(value.fontSize, "fontSize", "font size names to px", (name, token, path) => {
      // `text-<name>` is read as a color first, like Tailwind.
      lowercaseName(name, path, [...colorDefinition.keywords.keys()]);
      if (colors.has(name)) fail(path, "is also a color name; text-" + name + " would be a color.");
      const size = isPlainObject(token) ? token.size : token;
      if (!pixelNumber(size, 10000)) {
        fail(path, "must be a px number (up to 10000, four decimals) or { size, lineHeight }.");
      }
      if (isPlainObject(token)) {
        onlyKeys(token, ["size", "lineHeight"], path);
        if (token.lineHeight !== undefined) lineHeightValue(token.lineHeight, path + ".lineHeight");
      }
    }, ["referenceWidth"]);
  }

  tokenEntries(value.fontWeight, "fontWeight", "weight names to values", (name, token, path) => {
    lowercaseName(name, path, [], true);
    if (!((typeof token === "number" && Number.isInteger(token) && token >= 1 && token <= 1000) ||
      (typeof token === "string" && /^\d+$/.test(token.trim()) &&
        Number(token) >= 1 && Number(token) <= 1000))) {
      fail(path, "must be a weight from 1 to 1000.");
    }
  });

  tokenEntries(value.letterSpacing, "letterSpacing", "names to lengths", (name, token, path) => {
    lowercaseName(name, path);
    if (typeof token !== "string" || !validPropertyValue(token.trim(), "letter-spacing")) {
      fail(path, "must be a letter-spacing length such as \"0.025em\".");
    }
  });

  tokenEntries(value.lineHeight, "lineHeight", "names to line heights", (name, token, path) => {
    // Numbers (`leading-6`) stay on the spacing scale.
    lowercaseName(name, path, [], true);
    lineHeightValue(token, path);
  });
}

function validateEffects(value: Record<string, unknown>) {
  tokenEntries(value.shadow, "shadow", "shadow names to box-shadow values", (name, token, path) => {
    if (name !== "DEFAULT") lowercaseName(name, path, ["none"]);
    shadowValue(token, path);
  });
  tokenEntries(value.insetShadow, "insetShadow", "names to box-shadow values", (name, token, path) => {
    lowercaseName(name, path, ["none"]);
    shadowValue(token, path);
  });
}

export function validateUtilitiesConfig(value: unknown): asserts value is TesselaneUtilitiesConfig {
  if (!isPlainObject(value)) fail("", "must be an object.");
  onlyKeys(value, [
    "spacing", "radius", "colors", "fontSize", "fontWeight", "letterSpacing", "lineHeight",
    "shadow", "insetShadow", "containers", "aspectRatio",
  ], "");
  tokenEntries(value.containers, "containers", "names to lengths", (name, token, path) => {
    // Numbers and fractions (`basis-4`, `basis-1/2`) and the keywords stay.
    lowercaseName(name, path, ["auto", "full", "px"], true);
    if (typeof token !== "string" || !validLength(token.trim())) {
      fail(path, "must be a non-negative length such as \"20rem\" or \"320px\".");
    }
  });
  tokenEntries(value.aspectRatio, "aspectRatio", "names to CSS aspect ratios", (name, token, path) => {
    lowercaseName(name, path, ["auto", "square"], true);
    if (typeof token !== "string" || !validPropertyValue(token.trim(), "aspect-ratio")) {
      fail(path, 'must be a CSS aspect ratio such as "21 / 9".');
    }
  });
  validateTypography(value);
  validateEffects(value);

  if (value.spacing !== undefined) {
    if (!isPlainObject(value.spacing)) fail(".spacing", "must be an object.");
    onlyKeys(value.spacing, ["referenceWidth", "baseStep"], ".spacing");
    const { referenceWidth, baseStep } = value.spacing;
    if (referenceWidth !== undefined &&
      (!Number.isInteger(referenceWidth) || (referenceWidth as number) < 1 ||
        (referenceWidth as number) > 100000)) {
      fail(".spacing.referenceWidth", "must be an integer number of pixels from 1 to 100000.");
    }
    if (baseStep !== undefined &&
      (typeof baseStep !== "number" || !Number.isFinite(baseStep) || baseStep <= 0 ||
        baseStep > 1000 || !/^\d+(?:\.\d{1,4})?$/.test(String(baseStep)))) {
      fail(".spacing.baseStep", "must be a positive number of pixels (up to 1000, four decimals).");
    }
  }

  if (value.radius !== undefined) {
    if (!isPlainObject(value.radius)) fail(".radius", "must be an object of radius names to values.");
    for (const [name, radius] of Object.entries(value.radius)) {
      const path = `.radius[${JSON.stringify(name)}]`;
      if (name !== "DEFAULT" && (!tokenName.test(name) ||
        Object.hasOwn(radiusDefinition.directions, name))) {
        fail(path, "must use a lowercase name that is not a side or corner (t, tl, s, ...).");
      }
      if (typeof radius !== "string" ||
        arbitraryValue("[" + radius.trim().replace(/\s+/g, "_") + "]", "radius") === undefined) {
        fail(path, "must be a radius value such as \"0.5rem\" or \"8px 4px\".");
      }
    }
  }

  if (value.colors !== undefined) {
    if (!isPlainObject(value.colors)) fail(".colors", "must be an object of color names to values.");
    for (const [name, color] of Object.entries(value.colors)) {
      const path = `.colors[${JSON.stringify(name)}]`;
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) || colorDefinition.keywords.has(name)) {
        fail(path, "must use a lowercase name that is not inherit, current, or transparent.");
      }
      if (typeof color !== "string" || !validValue(color.trim(), "color")) {
        fail(path, "must be a single CSS color value.");
      }
    }
  }
}

const trimmed = (value: number | string) => String(value).trim();

function merge(defaults: ReadonlyMap<string, string>, overrides?: Readonly<Record<string, number | string>>,
  map: (value: string) => string = (value) => value) {
  if (!overrides) return defaults;
  return new Map([
    ...defaults,
    ...Object.entries(overrides).map(([name, value]): [string, string] => [name, map(trimmed(value))]),
  ]);
}

/** Each layer of an inset shadow token starts with `inset`. */
const insetLayers = (value: string) =>
  (splitTopLevel(value, ",") ?? [value]).map((layer) => {
    const text = layer.trim();
    return /^inset\b/.test(text) ? text : "inset " + text;
  }).join(", ");

function fontSizes(config: TesselaneUtilitiesConfig["fontSize"]) {
  if (!config) return defaultFontSizeTokens;
  const sizes = new Map(defaultFontSizeTokens);
  for (const [name, token] of Object.entries(config)) {
    if (name === "referenceWidth" || token === undefined) continue;
    const size = typeof token === "number" ? token : (token as FontSizeConfig).size;
    const lineHeight = typeof token === "number" || (token as FontSizeConfig).lineHeight === undefined
      // A size alone keeps the default line height of that name.
      ? defaultFontSizeTokens.get(name)?.lineHeight
      : trimmed((token as FontSizeConfig).lineHeight as number | string);
    sizes.set(name, lineHeight === undefined ? { size } : { size, lineHeight });
  }
  return sizes;
}

/** Merges validated overrides over the default tokens. */
export function resolveUtilityTheme(config?: TesselaneUtilitiesConfig): UtilityTheme {
  if (!config) return defaultUtilityTheme;

  const radius = { ...config.radius };
  const fallback = radius.DEFAULT;
  delete radius.DEFAULT;

  const spacing = { ...defaultSpacingTokens, ...config.spacing };

  return {
    ...defaultUtilityTheme,
    fontSize: {
      referenceWidth: config.fontSize?.referenceWidth ?? spacing.referenceWidth,
      sizes: fontSizes(config.fontSize),
    },
    fontWeight: merge(defaultFontWeightTokens, config.fontWeight),
    letterSpacing: merge(defaultLetterSpacingTokens, config.letterSpacing),
    lineHeight: merge(defaultLineHeightTokens, config.lineHeight),
    shadow: merge(defaultShadowTokens, config.shadow),
    insetShadow: merge(defaultInsetShadowTokens, config.insetShadow, insetLayers),
    containers: merge(defaultContainerTokens, config.containers),
    aspectRatio: merge(defaultAspectRatios, config.aspectRatio),
    spacing,
    radius: {
      default: fallback?.trim() ?? defaultRadius,
      scale: new Map([
        ...defaultRadiusTokens,
        ...Object.entries(radius).map(([name, value]): [string, string] => [name, value.trim()]),
      ]),
    },
    colors: new Map([
      ...defaultColorPalette,
      ...Object.entries(config.colors ?? {}).map(([name, value]): [string, string] => [name, value.trim()]),
    ]),
  };
}
