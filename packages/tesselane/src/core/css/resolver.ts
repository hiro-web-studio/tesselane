/**
 * Utility Resolver: decides the final CSS declarations of a parsed utility
 * against a theme. Unknown or unsafe values resolve to undefined, so the
 * class is kept as an ordinary class.
 */
import {
  borderDefinition,
  colorDefinition,
  conditionNames,
  pcCondition,
  effectDefinition,
  flexDefinition,
  gapDefinition,
  radiusDefinition,
  spacingDefinition,
  typographyDefinition,
} from "./definitions.js";
import type { ConditionName } from "./definitions.js";
import { arbitraryPositionValue, aspectRatio, logicalOffsets, objectFits, objectPositions, zIndex } from "./positioning.js";
import { backgroundValue, gradientImage, gradientStopColor, gradientStopPosition, overflowValues, whiteSpaceValues, withoutVia } from "./background.js";
import { alignItems } from "../../dom/structural-utilities.js";
import { parseUtilityCandidates, utilityFamilyKey, utilityValueText } from "./parser.js";
import { ResponsivePairError, splitResponsiveToken } from "./responsive.js";
import type { ParsedUtility } from "./parser.js";
import { defaultUtilityTheme } from "./theme.js";
import type { UtilityTheme } from "./theme.js";
import type { ResolvedUtility, UtilityResolver } from "./types.js";
import { lineHeightStepRem } from "./typography-tokens.js";
import {
  arbitraryLength,
  arbitraryText,
  arbitraryValue,
  bracketValue,
  isMultiple,
  opacity,
  cqiLength,
  splitTopLevel,
  times,
  validPropertyValue,
  validValue,
} from "./values.js";
import type { CqiReference, LengthRule } from "./values.js";

/** Bit mask of the conditions (see `conditionNames`); `pc` adds the PC side. */
export function variantMask(variants: readonly string[], pc = false): number {
  return variants.reduce((mask, variant) =>
    mask | (1 << conditionNames.indexOf(variant as ConditionName)), pc ? 1 << conditionNames.indexOf(pcCondition) : 0);
}

type Partial = Omit<ResolvedUtility, "token" | "variants" | "variantOrder">;

/**
 * The cqi utility convention, shared by padding, margin, gap, font size, and
 * every cqi utility added later:
 *
 * - a scale value (a number or a theme name) goes through `scale`, which
 *   converts it to cqi of the reference width;
 * - an arbitrary value (`[16px]`, `[length:1rem]`, `(--x)`) keeps the units
 *   that were written and is validated by `arbitraryLength(raw, rule)`. It is
 *   never converted to cqi.
 */
function cqiValue(raw: string, scale: (raw: string) => string | undefined, rule: LengthRule): string | undefined {
  return raw.startsWith("[") || raw.startsWith("(") ? arbitraryLength(raw, rule) : scale(raw);
}

/** A value written as `[...]`/`(...)` for a property, honoring type hints. */
function arbitraryFor(raw: string, property: string, hint: string): string | undefined {
  const parsed = bracketValue(raw);
  if (!parsed) return;
  if (parsed.hint !== undefined && parsed.hint !== hint) return;
  if (parsed.variable) return parsed.value;
  return validPropertyValue(parsed.value, property) ? parsed.value : undefined;
}

/** The color value for text/bg/border/shadow/ring, with an optional alpha. */
function colorValue(theme: UtilityTheme, color: string, alpha: string | undefined, allowBareVariable: boolean): string | undefined {
  let value = theme.colors.has(color)
    ? "var(--color-" + color + ")"
    : colorDefinition.keywords.get(color);
  if (!value) {
    if (!allowBareVariable && color.startsWith("(") && !color.startsWith("(color:")) return;
    value = arbitraryText(color, true);
    if (!value || !validValue(value, "color")) return;
  }
  if (alpha !== undefined) {
    const amount = opacity(alpha);
    if (!amount) return;
    if (amount !== "100%") value = "color-mix(in oklab, " + value + " " + amount + ", transparent)";
  }
  return value;
}

/** Replaces the color of every shadow layer with a variable reference. */
function shadowLayers(value: string, variable: string, alpha: string | undefined): string | undefined {
  const layers = splitTopLevel(value, ",");
  if (!layers) return;
  return layers.map((layer) => {
    const parts = splitTopLevel(layer.trim(), " ")?.filter(Boolean) ?? [];
    let index = -1;
    for (let position = parts.length - 1; position >= 0; position--) {
      if (validValue(parts[position], "color")) {
        index = position;
        break;
      }
    }
    const color = index >= 0 ? parts[index] : "currentcolor";
    const fallback = alpha === undefined || index < 0 ? color : `oklab(from ${color} l a b / ${alpha})`;
    const replaced = `var(${variable}, ${fallback})`;
    if (index >= 0) parts[index] = replaced;
    else parts.push(replaced);
    return parts.join(" ");
  }).join(", ");
}

/**
 * Converts `value × step` px to cqi of the element's reference, or of the
 * legacy `referenceWidth` when there is none.
 */
type CqiScale = (value: string, negative: boolean, step: number, legacyWidth: number) => string | undefined;

/** Resolves a parsed utility; scale values are cqi of `reference`. */
function resolveParsed(parsed: ParsedUtility, theme: UtilityTheme, reference?: CqiReference): Partial | undefined {
  let relative = false;
  const cqi: CqiScale = (value, negative, step, legacyWidth) => {
    const result = cqiLength(value, negative, step, reference?.width ?? legacyWidth, reference?.mode);
    if (result !== undefined && result !== "0") {
      relative = true;
      if (reference?.inherited) return `calc(${result} / var(--tesselane-column-reference))`;
    }
    return result;
  };
  const resolved = resolveFamily(parsed, theme, cqi);
  return resolved && relative ? { ...resolved, relative: true } : resolved;
}

function resolveFamily(parsed: ParsedUtility, theme: UtilityTheme, cqi: CqiScale): Partial | undefined {
  switch (parsed.family) {
    case "spacing": {
      const { negative, prefix, direction, value: raw } = parsed;
      const property = spacingDefinition.prefixes[prefix];
      if (negative && property === "padding") return;
      let value = cqiValue(raw, (step) => {
        if (step === "px") return negative ? "-1px" : "1px";
        if (step === "auto") return property === "margin" && !negative ? "auto" : undefined;
        return cqi(step, negative, theme.spacing.baseStep, theme.spacing.referenceWidth);
      }, spacingDefinition.arbitrary[property]);
      if (value && negative && (raw.startsWith("[") || raw.startsWith("("))) {
        value = value === "auto" ? undefined : "calc(" + value + " * -1)";
      }
      if (!value) return;
      const suffix = spacingDefinition.directions[direction as keyof typeof spacingDefinition.directions];
      return { group: "spacing", declarations: { [property + suffix]: value }, order: spacingDefinition.order(suffix) };
    }

    case "gap": {
      const property = gapDefinition.axes[parsed.axis];
      const raw = parsed.value;
      const value = cqiValue(raw, (step) =>
        step === "px" ? "1px" : cqi(step, false, theme.spacing.baseStep, theme.spacing.referenceWidth), gapDefinition.arbitrary);
      if (!property || !value) return;
      return { group: "spacing", declarations: { [property]: value }, order: gapDefinition.order(parsed.axis) };
    }

    case "radius": {
      const sides = radiusDefinition.directions[parsed.direction] ?? [];
      const raw = parsed.value;
      const value = raw === undefined ? theme.radius.default :
        theme.radius.scale.get(raw) ?? arbitraryValue(raw, "radius", sides.length !== 0);
      if (!value) return;
      const properties = sides.length
        ? sides.map((side) => "border-" + side + "-radius")
        : ["border-radius"];
      return {
        group: "radius",
        declarations: Object.fromEntries(properties.map((property) => [property, value])),
        order: radiusDefinition.order(sides.length),
      };
    }

    case "color": {
      const { target, direction, color, alpha } = parsed;
      if (target === "text" || target === "bg" || target === "border") {
        const property = target === "text" ? "color" : target === "bg" ? "background-color" :
          colorDefinition.borderDirections[direction];
        if (!property) return;
        const value = colorValue(theme, color, alpha, true);
        if (!value) return;
        return { group: "color", declarations: { [property]: value }, order: colorDefinition.order(property) };
      }
      // Shadow and ring colors set the variable their layer reads.
      const value = colorValue(theme, color, alpha, target === "ring" || target === "inset-ring");
      if (!value) return;
      const variable = effectDefinition.colors[target];
      const alphaVariable = effectDefinition.alphas[target];
      return {
        group: "effect",
        declarations: {
          [variable]: alphaVariable
            ? `color-mix(in oklab, ${value} var(${alphaVariable}), transparent)`
            : value,
        },
        order: effectDefinition.order[`${target}-color`],
      };
    }

    case "font-size": {
      const { value: raw, modifier } = parsed;
      const token = theme.fontSize.sizes.get(raw);
      const size = cqiValue(raw, () => token && cqi(String(token.size), false, 1, theme.fontSize.referenceWidth),
        typographyDefinition.fontSizeArbitrary);
      if (!size) return;
      if (modifier !== undefined) {
        const lineHeight = theme.lineHeight.get(modifier) ??
          (isMultiple(modifier, 0.25) ? times(modifier, lineHeightStepRem) + "rem" : undefined) ??
          arbitraryFor(modifier, "line-height", "number");
        if (!lineHeight) return;
        return { group: "typography", declarations: { "font-size": size, "line-height": lineHeight }, order: typographyDefinition.order["font-size"] };
      }
      const lineHeight = token?.lineHeight;
      if (!lineHeight) {
        return { group: "typography", declarations: { "font-size": size }, order: typographyDefinition.order["font-size"] };
      }
      return {
        group: "typography",
        coupling: "font-size",
        declarations: { "font-size": size, "line-height": `var(${typographyDefinition.leadingVariable}, ${lineHeight})` },
        staticDeclarations: { "font-size": size, "line-height": lineHeight },
        order: typographyDefinition.order["font-size"],
      };
    }

    case "leading": {
      const raw = parsed.value;
      const value = theme.lineHeight.get(raw) ??
        (isMultiple(raw, 0.25) ? times(raw, lineHeightStepRem) + "rem" : undefined) ??
        arbitraryFor(raw, "line-height", "number");
      if (!value) return;
      return {
        group: "typography",
        coupling: "leading",
        declarations: { [typographyDefinition.leadingVariable]: value, "line-height": value },
        staticDeclarations: { "line-height": value },
        order: typographyDefinition.order["line-height"],
      };
    }

    case "font-weight": {
      const raw = parsed.value;
      let value = theme.fontWeight.get(raw);
      if (!value) {
        const arbitrary = bracketValue(raw);
        if (!arbitrary || (arbitrary.hint !== undefined && arbitrary.hint !== "number")) return;
        // A bracket name is a font family in Tailwind; accept numbers only.
        if (arbitrary.variable) value = arbitrary.value;
        else if (/^\d+(?:\.\d+)?$/.test(arbitrary.value) && Number(arbitrary.value) >= 1 && Number(arbitrary.value) <= 1000) value = arbitrary.value;
        else if (/^(?:var|calc|min|max|clamp)\(/.test(arbitrary.value) && validPropertyValue(arbitrary.value, "font-weight")) value = arbitrary.value;
      }
      if (!value) return;
      return { group: "typography", declarations: { "font-weight": value }, order: typographyDefinition.order["font-weight"] };
    }

    case "tracking": {
      const { value: raw, negative } = parsed;
      const named = theme.letterSpacing.get(raw);
      let value: string | undefined;
      if (named !== undefined) {
        value = !negative ? named : named.startsWith("-") ? named.slice(1) : "-" + named;
      } else {
        const arbitrary = arbitraryFor(raw, "letter-spacing", "length");
        if (arbitrary) value = negative ? `calc(${arbitrary} * -1)` : arbitrary;
      }
      if (!value) return;
      return { group: "typography", declarations: { "letter-spacing": value }, order: typographyDefinition.order["letter-spacing"] };
    }

    case "border-width": {
      const suffix = borderDefinition.directions[parsed.direction];
      if (suffix === undefined) return;
      const raw = parsed.value;
      const width = raw === undefined ? theme.borderWidth :
        isMultiple(raw, 1, 1000) && !raw.includes(".") ? raw + "px" : arbitraryFor(raw, "border-width", "length");
      if (!width) return;
      const style = "border" + suffix + "-style";
      return {
        group: "border",
        coupling: "border-width",
        declarations: { [style]: `var(${borderDefinition.styleVariable}, solid)`, ["border" + suffix + "-width"]: width },
        staticDeclarations: { [style]: "solid", ["border" + suffix + "-width"]: width },
        order: borderDefinition.order(parsed.direction),
      };
    }

    case "border-style": {
      if (!borderDefinition.styles.has(parsed.style)) return;
      return {
        group: "border",
        coupling: "border-style",
        declarations: { [borderDefinition.styleVariable]: parsed.style, "border-style": parsed.style },
        staticDeclarations: { "border-style": parsed.style },
        order: borderDefinition.styleOrder,
      };
    }

    case "shadow": {
      const { kind, value: raw, alpha } = parsed;
      const layer = effectDefinition.layers[kind];
      const colorVariable = effectDefinition.colors[kind];
      const alphaVariable = effectDefinition.alphas[kind];
      const tokens = kind === "shadow" ? theme.shadow : theme.insetShadow;
      let amount: string | undefined;
      if (alpha !== undefined) {
        amount = opacity(alpha);
        if (!amount) return;
      }
      let value: string | undefined;
      if (raw === "none") {
        if (alpha !== undefined) return;
        value = kind === "shadow" ? "0 0 #0000" : "inset 0 0 #0000";
      } else {
        const named = tokens.get(raw ?? "DEFAULT");
        if (named !== undefined) {
          value = shadowLayers(named, colorVariable, amount);
        } else if (raw !== undefined) {
          const arbitrary = bracketValue(raw);
          if (!arbitrary || arbitrary.hint !== undefined) return;
          if (arbitrary.variable) {
            value = arbitrary.value;
          } else if (validPropertyValue(arbitrary.value, "box-shadow")) {
            const text = kind === "inset-shadow" && !/^inset\b/.test(arbitrary.value)
              ? "inset " + arbitrary.value
              : arbitrary.value;
            value = shadowLayers(text, colorVariable, amount);
          }
        }
      }
      if (!value) return;
      return {
        group: "effect",
        declarations: {
          ...(amount === undefined ? {} : { [alphaVariable]: amount }),
          [layer]: value,
          "box-shadow": effectDefinition.boxShadow,
        },
        order: effectDefinition.order[kind],
      };
    }

    case "ring": {
      const { kind, value: raw } = parsed;
      const width = raw === undefined ? theme.ringWidth :
        isMultiple(raw, 1, 1000) && !raw.includes(".") ? raw + "px" : arbitraryFor(raw, "border-width", "length");
      if (!width) return;
      const colorVariable = effectDefinition.colors[kind];
      const shadow = kind === "ring"
        ? `var(${effectDefinition.ringInset},) 0 0 0 ${width} var(${colorVariable}, currentcolor)`
        : `inset 0 0 0 ${width} var(${colorVariable}, currentcolor)`;
      return {
        group: "effect",
        declarations: { [effectDefinition.layers[kind]]: shadow, "box-shadow": effectDefinition.boxShadow },
        order: effectDefinition.order[kind],
      };
    }

    case "ring-inset":
      return {
        group: "effect",
        declarations: { [effectDefinition.ringInset]: "inset" },
        order: effectDefinition.order["ring-inset"],
      };

    case "background": {
      const value = backgroundValue(parsed.kind, parsed.value, parsed.explicit);
      const order = { image: 108, size: 109, position: 110 }[parsed.kind];
      return value ? { group: "layout", declarations: { ["background-" + parsed.kind]: value }, order } : undefined;
    }
    case "gradient": {
      const declarations = gradientImage(parsed.kind, parsed.value, parsed.negative, parsed.modifier);
      return declarations ? { group: "layout", declarations, order: 108 } : undefined;
    }
    case "gradient-stop": {
      const { stop, mode, value, alpha } = parsed;
      if (mode === "position") {
        const declarations = alpha === undefined ? gradientStopPosition(stop, value) : undefined;
        return declarations ? { group: "layout", declarations, order: 115 } : undefined;
      }
      if (stop === "via" && value === "none" && alpha === undefined) {
        return { group: "layout", declarations: withoutVia, order: 116 };
      }
      const color = colorValue(theme, value, alpha, true);
      return color ? { group: "layout", declarations: gradientStopColor(stop, color), order: 114 } : undefined;
    }
    case "overflow": {
      if (!overflowValues.has(parsed.value)) return;
      const declarations: Record<string, string> = {};
      if (parsed.axis !== "y") declarations["overflow-inline"] = parsed.value;
      if (parsed.axis !== "x") declarations["overflow-block"] = parsed.value;
      return { group: "layout", declarations, order: parsed.axis ? 113 : 112 };
    }
    case "white-space":
      return whiteSpaceValues.has(parsed.value)
        ? { group: "typography", declarations: { "white-space": parsed.value }, order: 55 } : undefined;
    case "position":
      return { group: "layout", declarations: { position: parsed.value }, order: 100 };
    case "z-index": {
      const value = zIndex(parsed.value, parsed.negative);
      return value ? { group: "layout", declarations: { "z-index": value }, order: 104 } : undefined;
    }
    case "text-align":
      return { group: "typography", declarations: { "text-align": parsed.value }, order: 54 };
    case "object": {
      if (objectFits.includes(parsed.value)) {
        return { group: "layout", declarations: { "object-fit": parsed.value }, order: 106 };
      }
      const value = objectPositions.get(parsed.value) ??
        arbitraryPositionValue(parsed.value, "object-position", ["position", "length", "percentage"]);
      return value ? { group: "layout", declarations: { "object-position": value }, order: 107 } : undefined;
    }
    case "aspect": {
      const value = aspectRatio(parsed.value, theme.aspectRatio);
      return value ? { group: "layout", declarations: { "aspect-ratio": value }, order: 105 } : undefined;
    }
    case "offset": {
      const { direction, value, negative } = parsed;
      const declarations = logicalOffsets(value, direction, negative, (raw, sign) =>
        cqi(raw, sign, theme.spacing.baseStep, theme.spacing.referenceWidth));
      const order = 101 + spacingDefinition.order(direction && (direction === "x" || direction === "y" ? "-inline" : "-side"));
      return declarations ? { group: "layout", declarations, order } : undefined;
    }
    case "basis": {
      const raw = parsed.value;
      // Numbers are the spacing scale, as cqi of the column; names,
      // fractions, and keywords keep Tailwind's values.
      const value = cqiValue(raw, (step) => {
        const named = flexDefinition.basisKeywords.get(step) ?? theme.containers.get(step);
        if (named !== undefined) return named;
        const fraction = /^(\d+)\/(\d+)$/.exec(step);
        if (fraction) return Number(fraction[2]) > 0 ? `calc(${fraction[1]} / ${fraction[2]} * 100%)` : undefined;
        return cqi(step, false, theme.spacing.baseStep, theme.spacing.referenceWidth);
      }, flexDefinition.basisArbitrary);
      if (!value) return;
      return { group: "flex", declarations: { "flex-basis": value }, order: flexDefinition.order["flex-basis"] };
    }

    case "items":
      return { group: "flex", declarations: { "align-items": alignItems(parsed.value) }, order: 480 };
    case "justify": {
      const value = parsed.value === "between" ? "space-between" : parsed.value === "center" ? "center" : "flex-" + parsed.value;
      return { group: "flex", declarations: { "justify-content": value }, order: 479 };
    }
    case "display":
      return { group: "flex", declarations: { display: "flex" }, order: 18 };
    case "flex-direction":
      return { group: "flex", declarations: { "flex-direction": parsed.value === "col" ? "column" : "row" }, order: 19 };
    case "list-style":
      return { group: "layout", declarations: { "list-style-type": "none" }, order: 117 };
    case "flex-wrap":
      if (!flexDefinition.wraps.has(parsed.style)) return;
      return { group: "flex", declarations: { "flex-wrap": parsed.style }, order: flexDefinition.order["flex-wrap"] };

    case "flex": {
      const raw = parsed.value;
      let value = flexDefinition.flexKeywords.get(raw);
      if (value === undefined && /^\d+$/.test(raw) && raw.length <= 9) value = raw;
      const fraction = /^(\d+)\/(\d+)$/.exec(raw);
      if (value === undefined && fraction && Number(fraction[2]) > 0) value = `calc(${fraction[1]}/${fraction[2]} * 100%)`;
      if (value === undefined) {
        const arbitrary = bracketValue(raw);
        if (arbitrary && arbitrary.hint === undefined) {
          value = arbitrary.variable ? arbitrary.value : validPropertyValue(arbitrary.value, "flex") ? arbitrary.value : undefined;
        }
      }
      if (value === undefined) return;
      return { group: "flex", declarations: { flex: value }, order: flexDefinition.order.flex };
    }

    case "grow":
    case "shrink": {
      const property = parsed.family === "grow" ? "flex-grow" : "flex-shrink";
      const raw = parsed.value;
      let value: string | undefined;
      if (raw === undefined) value = "1";
      else if (/^\d+$/.test(raw) && raw.length <= 9) value = raw;
      else {
        const arbitrary = bracketValue(raw);
        if (arbitrary && (arbitrary.hint === undefined || arbitrary.hint === "number")) {
          // flex-grow / flex-shrink are non-negative (CSS Tree does not check the range).
          value = arbitrary.variable ? arbitrary.value
            : !arbitrary.value.startsWith("-") && validPropertyValue(arbitrary.value, property) ? arbitrary.value : undefined;
        }
      }
      if (value === undefined) return;
      return { group: "flex", declarations: { [property]: value }, order: flexDefinition.order[property] };
    }

    case "order": {
      const { negative, value: raw } = parsed;
      let value = negative ? undefined : flexDefinition.orderKeywords.get(raw);
      if (value === undefined && /^\d+$/.test(raw) && raw.length <= 9) value = negative ? `calc(${raw} * -1)` : raw;
      if (value === undefined && !flexDefinition.orderKeywords.has(raw)) {
        const arbitrary = bracketValue(raw);
        if (arbitrary && (arbitrary.hint === undefined || arbitrary.hint === "integer")) {
          const text = arbitrary.variable ? arbitrary.value : validPropertyValue(arbitrary.value, "order") ? arbitrary.value : undefined;
          if (text !== undefined) value = negative ? `calc(${text} * -1)` : text;
        }
      }
      if (value === undefined) return;
      return { group: "flex", declarations: { order: value }, order: flexDefinition.order.order };
    }

    case "opacity": {
      const raw = parsed.value;
      let value: string | undefined;
      if (/^\d+(?:\.\d{1,2})?$/.test(raw) && Number(raw) <= 100) {
        value = times(raw, 0.01);
      } else {
        const arbitrary = bracketValue(raw);
        if (arbitrary && (arbitrary.hint === undefined || arbitrary.hint === "number")) {
          value = arbitrary.variable ? arbitrary.value :
            validPropertyValue(arbitrary.value, "opacity") ? arbitrary.value : undefined;
        }
      }
      if (!value) return;
      return { group: "effect", declarations: { opacity: value }, order: effectDefinition.order.opacity };
    }
  }
}

/** Families that existed before typography, borders, effects, and gap. */
function isOriginalFamily(parsed: ParsedUtility): boolean {
  return parsed.family === "spacing" || parsed.family === "radius" ||
    (parsed.family === "color" && (parsed.target === "text" || parsed.target === "bg" || parsed.target === "border"));
}

export interface UtilityResolverOptions {
  /**
   * Class names defined in `css.rules`. A token of a later-added family
   * (`text-xl`, `shadow-md`, `gap-4`, ...) with the same name keeps the
   * project's rule, as it did before the family existed.
   */
  manualRules?: Iterable<string>;
}

interface Resolution {
  parsed: ParsedUtility;
  utility: ResolvedUtility;
}

function sameDeclarations(left: ResolvedUtility, right: ResolvedUtility): boolean {
  const text = (utility: ResolvedUtility) =>
    JSON.stringify([utility.declarations, utility.staticDeclarations ?? null]);
  return text(left) === text(right);
}

export function createUtilityResolver(
  theme: UtilityTheme = defaultUtilityTheme,
  { manualRules = [] }: UtilityResolverOptions = {}
): UtilityResolver {
  const manual = new Set(manualRules);

  /**
   * The first reading of `token` that resolves (or, with `family`, the
   * first one of that family), as `token`'s utility.
   */
  const resolveReading = (token: string, reference: CqiReference | undefined, family?: string): Resolution | undefined => {
    for (const parsed of parseUtilityCandidates(token)) {
      // Padding, margin, and radius never had variants; `md:p-4` stays an
      // unknown class (it may be a project's own css.rules name).
      if (parsed.variants.length && (parsed.family === "spacing" || parsed.family === "radius")) continue;
      if (family !== undefined && utilityFamilyKey(parsed) !== family) continue;
      const resolved = resolveParsed(parsed, theme, reference);
      if (resolved && manual.has(token) && !isOriginalFamily(parsed)) return;
      if (resolved) {
        return {
          parsed,
          utility: { token, ...resolved, variants: parsed.variants, variantOrder: variantMask(parsed.variants) },
        };
      }
    }
  };

  /**
   * Responsive Expander: `[variants:]sp:pc` is the SP utility
   * `[variants:]sp` plus the same utility with the PC value under the PC
   * condition. The PC value takes the SP side's stem (prefix, direction,
   * sign): `px-2:4` → `px-4`, `-m-2:4` → `-m-4`, `border-t-gray-300:red-500`
   * → `border-t-red-500`; `m-2:-4` makes only the PC side negative.
   */
  const resolvePair = (token: string, variants: string[], values: string[], reference: CqiReference | undefined): ResolvedUtility | undefined => {
    const prefix = variants.map((variant) => variant + ":").join("");
    const sp = resolveReading(prefix + values[0], reference);
    if (!sp) {
      // Diagnose pairs whose SP side is a utility without these variants.
      if (variants.length && resolveReading(values[0], reference)) {
        throw new ResponsivePairError(token, new Set(variants).size !== variants.length
          ? "repeats a variant."
          : `uses ${prefix.slice(0, -1)}, which ${values[0]} does not support.`);
      }
      return;
    }
    if (values.length > 2) throw new ResponsivePairError(token, "has more than two values; write SP:PC (for example p-2:4).");
    if (variants.includes("md")) {
      throw new ResponsivePairError(token, "combines md: (viewport width) with an SP:PC pair (body container width); write them as separate classes.");
    }
    const value = values[1];
    const text = utilityValueText(sp.parsed);
    const base = values[0];
    if (text === undefined || (text !== "" && !base.endsWith(text))) {
      throw new ResponsivePairError(token, `cannot switch ${base}: it has no value.`);
    }
    const gradient = sp.parsed.family === "gradient" && !sp.parsed.value ? sp.parsed : undefined;
    const stem = gradient ? "bg-" + gradient.kind + (value.startsWith("/") ? "" : "-")
      : text === "" ? base + "-" : base.slice(0, base.length - text.length);
    let pcBase = stem + value;
    if (value.startsWith("-")) {
      // A sign on the PC value applies to the PC side only.
      if (stem.startsWith("-")) throw new ResponsivePairError(token, "is already negative; write the PC value without a sign.");
      pcBase = "-" + stem + value.slice(1);
    }
    const family = utilityFamilyKey(sp.parsed);
    const pc = resolveReading(prefix + pcBase, reference, family);
    if (!pc) {
      const other = resolveReading(prefix + pcBase, reference);
      throw new ResponsivePairError(token, other
        ? `switches ${base} to ${pcBase}, which is a different utility (${utilityFamilyKey(other.parsed)} instead of ${family}).`
        : `has a PC value ${JSON.stringify(value)} that is not valid for ${base} (${pcBase}).`);
    }
    const spUtility = { ...sp.utility, token };
    // `p-4:4`: the PC side would repeat the SP side.
    if (sameDeclarations(sp.utility, pc.utility)) return spUtility;
    return {
      ...spUtility,
      responsive: { ...pc.utility, token, variantOrder: variantMask(variants, true) },
    };
  };

  const resolveToken = (token: string, reference: CqiReference | undefined): ResolvedUtility | undefined => {
    const split = splitResponsiveToken(token);
    if (split && split.values.length > 1) {
      // A css.rules class of the same name keeps its rule (the pair syntax
      // is newer than any project class).
      if (manual.has(token)) return;
      return resolvePair(token, split.variants, split.values, reference);
    }
    return resolveReading(token, reference)?.utility;
  };

  // A token always resolves the same way for one theme, and templates repeat
  // tokens: cache the results (bounded, read-only to callers).
  const cache = new Map<string, ResolvedUtility | ResponsivePairError | undefined>();
  const resolve: UtilityResolver = (token, reference) => {
    const key = reference ? `${token}\u0000${reference.mode}\u0000${reference.width}\u0000${reference.key}` : token;
    let resolved = cache.get(key);
    if (!cache.has(key)) {
      try {
        resolved = resolveToken(token, reference);
      } catch (error) {
        if (!(error instanceof ResponsivePairError)) throw error;
        resolved = error;
      }
      if (cache.size >= 10000) cache.clear();
      cache.set(key, resolved);
    }
    if (resolved instanceof ResponsivePairError) throw resolved;
    return resolved;
  };
  resolve.isManualClass = (token) => manual.has(token);
  resolve.invalidPositioningValue = (token) => {
    if (manual.has(token)) return false;
    const base = splitResponsiveToken(token)?.values[0] ?? token;
    return /^-?(?:(?:z|aspect|inset(?:-(?:x|y|s|e|bs|be))?)-[\d.[(]|object-[[(])/.test(base);
  };
  return resolve;
}

/** Resolver for the default (Tailwind CSS v4 compatible) theme. */
export const defaultUtilityResolver: UtilityResolver = createUtilityResolver();
