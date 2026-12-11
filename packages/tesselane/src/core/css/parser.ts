/**
 * Utility Parser: splits a class token into its parts by syntax only.
 * Whether a value is valid is decided by the resolver.
 *
 * A token can have several readings (`text-red-500` is a color, `text-xl`
 * a font size, `border-2` a width). `parseUtilityCandidates()` returns them
 * in the order the resolver tries them, which follows Tailwind CSS v4.
 */
import { colorVariants } from "./definitions.js";
import type { ColorVariant } from "./definitions.js";
import { objectFits, positions, textAlignments } from "./positioning.js";
import type { OffsetDirection } from "./positioning.js";
import type { BackgroundKind, GradientKind, Stop } from "./background.js";
import { splitTopLevel } from "./values.js";

interface Base {
  token: string;
  /** Variants in written order. */
  variants: ColorVariant[];
}

export type ColorTarget =
  | "text" | "bg" | "border"
  | "shadow" | "inset-shadow" | "ring" | "inset-ring";

export type ParsedUtility = Base & (
  | { family: "spacing"; negative: boolean; prefix: "p" | "m"; direction: string; value: string }
  | { family: "gap"; axis: string; value: string }
  | { family: "radius"; direction: string; value?: string }
  | { family: "color"; target: ColorTarget; direction: string; color: string; alpha?: string }
  | { family: "font-size"; value: string; modifier?: string }
  | { family: "font-weight"; value: string }
  | { family: "leading"; value: string }
  | { family: "tracking"; negative: boolean; value: string }
  | { family: "border-width"; direction: string; value?: string }
  | { family: "border-style"; style: string }
  | { family: "shadow"; kind: "shadow" | "inset-shadow"; value?: string; alpha?: string }
  | { family: "ring"; kind: "ring" | "inset-ring"; value?: string }
  | { family: "ring-inset" }
  | { family: "opacity"; value: string }
  | { family: "background"; kind: BackgroundKind; value: string; explicit: boolean }
  | { family: "gradient"; kind: GradientKind; value: string; negative: boolean; modifier?: string }
  | { family: "gradient-stop"; stop: Stop; mode: "color" | "position"; value: string; alpha?: string }
  | { family: "overflow"; axis: "" | "x" | "y"; value: string }
  | { family: "white-space"; value: string }
  | { family: "position" | "text-align" | "object" | "aspect"; value: string }
  | { family: "z-index"; negative: boolean; value: string }
  | { family: "offset"; direction: OffsetDirection; negative: boolean; value: string }
  | { family: "basis"; value: string }
  | { family: "justify" | "items"; value: string }
  | { family: "flex-wrap"; style: string }
  | { family: "flex"; value: string }
  | { family: "display" | "flex-direction" | "list-style"; value: string }
  | { family: "grow" | "shrink"; value?: string }
  | { family: "order"; negative: boolean; value: string }
);

/** Splits `name/modifier` at a top-level slash. */
function slash(value: string): [string, string?] | undefined {
  const parts = splitTopLevel(value, "/");
  if (!parts || parts.length > 2 || !parts[0]) return;
  return parts.length === 2 ? [parts[0], parts[1]] : [parts[0]];
}

const borderDirections = "bs|be|x|y|s|e|t|r|b|l";

function withAlpha(parts: [string, string?]) {
  return parts[1] === undefined ? {} : { alpha: parts[1] };
}

function parseBase(base: string, common: Base): ParsedUtility[] {
  const negative = base.startsWith("-");
  const name = negative ? base.slice(1) : base;

  const spacing = /^([pm])(is|ie|bs|be|x|y|s|e)?-(.+)$/.exec(name);
  if (spacing) {
    return [{ ...common, family: "spacing", negative, prefix: spacing[1] as "p" | "m", direction: spacing[2] ?? "", value: spacing[3] }];
  }

  // Inset shadow and inset ring are existing effect families.
  const offset = /^inset(?:-(bs|be|x|y|s|e))?-(?!(?:shadow|ring)(?:-|$))(.+)$/.exec(name);
  if (offset) return [{ ...common, family: "offset", direction: (offset[1] ?? "") as OffsetDirection, negative, value: offset[2] }];

  const z = /^z-(.+)$/.exec(name);
  if (z) return [{ ...common, family: "z-index", negative, value: z[1] }];

  const gradient = /^bg-(linear|radial|conic)(?:-(.+)|(\/.+))?$/.exec(name);
  if (gradient) {
    if (gradient[2]?.startsWith("/")) return [];
    const parts = splitTopLevel(gradient[2] ?? gradient[3] ?? "", "/");
    if (!parts || parts.length > 2 || (parts.length === 2 && !parts[1])) return [];
    const parsed: ParsedUtility = { ...common, family: "gradient", kind: gradient[1] as GradientKind, value: parts[0], negative,
      ...(parts.length === 2 ? { modifier: parts[1] } : {}) };
    const color = !negative && slash(name.slice(3));
    return color ? [{ ...common, family: "color", target: "bg", direction: "", color: color[0], ...withAlpha(color) }, parsed] : [parsed];
  }

  if (negative) {
    const tracking = /^tracking-(.+)$/.exec(name);
    if (tracking) return [{ ...common, family: "tracking", negative, value: tracking[1] }];
    const order = /^order-(.+)$/.exec(name);
    return order ? [{ ...common, family: "order", negative, value: order[1] }] : [];
  }

  if (positions.includes(name)) return [{ ...common, family: "position", value: name }];

  const object = /^object-(.+)$/.exec(name);
  if (object) return [{ ...common, family: "object", value: object[1] }];
  const aspect = /^aspect-(.+)$/.exec(name);
  if (aspect) return [{ ...common, family: "aspect", value: aspect[1] }];

  const align = /^(justify|items)-(start|center|end|between)$/.exec(name);
  if (align && !(align[1] === "items" && align[2] === "between")) return [{ ...common, family: align[1] as "justify" | "items", value: align[2] }];

  const basis = /^basis-(.+)$/.exec(name);
  if (basis) return [{ ...common, family: "basis", value: basis[1] }];

  // Bare `flex` (display) and the two directions, then `flex-wrap` and
  // friends, then the `flex-*` shorthand.
  if (name === "flex") return [{ ...common, family: "display", value: name }];
  if (name === "flex-row" || name === "flex-col") return [{ ...common, family: "flex-direction", value: name.slice(5) }];
  if (name === "list-none") return [{ ...common, family: "list-style", value: "none" }];
  const flex = /^flex-(.+)$/.exec(name);
  if (flex) {
    return /^(?:nowrap|wrap|wrap-reverse)$/.test(flex[1])
      ? [{ ...common, family: "flex-wrap", style: flex[1] }]
      : [{ ...common, family: "flex", value: flex[1] }];
  }

  const grow = /^(grow|shrink)(?:-(.+))?$/.exec(name);
  if (grow) {
    const family = grow[1] as "grow" | "shrink";
    return [{ ...common, family, ...(grow[2] === undefined ? {} : { value: grow[2] }) }];
  }

  const order = /^order-(.+)$/.exec(name);
  if (order) return [{ ...common, family: "order", negative: false, value: order[1] }];

  const gap = /^gap(?:-(x|y))?-(.+)$/.exec(name);
  if (gap) return [{ ...common, family: "gap", axis: gap[1] ?? "", value: gap[2] }];

  const radius = /^rounded(?:-(ss|se|es|ee|tl|tr|bl|br|s|e|t|r|b|l)(?=-|$))?(?:-(.+))?$/.exec(name);
  if (radius) {
    return [{ ...common, family: "radius", direction: radius[1] ?? "", ...(radius[2] === undefined ? {} : { value: radius[2] }) }];
  }

  const text = /^text-(.+)$/.exec(name);
  if (text) {
    const parts = slash(text[1]);
    if (!parts) return [];
    return [
      { ...common, family: "color", target: "text", direction: "", color: parts[0], ...withAlpha(parts) },
      ...(textAlignments.includes(text[1]) ? [{ ...common, family: "text-align" as const, value: text[1] }] : []),
      { ...common, family: "font-size", value: parts[0], ...(parts[1] === undefined ? {} : { modifier: parts[1] }) },
    ];
  }

  const overflow = /^overflow(?:-(x|y))?-(.+)$/.exec(name);
  if (overflow) return [{ ...common, family: "overflow", axis: (overflow[1] ?? "") as "" | "x" | "y", value: overflow[2] }];
  const whitespace = /^whitespace-(.+)$/.exec(name);
  if (whitespace) return [{ ...common, family: "white-space", value: whitespace[1] }];

  const stop = /^(from|via|to)-(.+)$/.exec(name);
  if (stop) {
    const parts = slash(stop[2]);
    if (!parts) return [];
    return [
      { ...common, family: "gradient-stop", stop: stop[1] as Stop, mode: "position", value: parts[0], ...withAlpha(parts) },
      { ...common, family: "gradient-stop", stop: stop[1] as Stop, mode: "color", value: parts[0], ...withAlpha(parts) },
    ];
  }

  const background = /^bg-(.+)$/.exec(name);
  if (background) {
    const parts = slash(background[1]);
    if (!parts) return [];
    const candidates: ParsedUtility[] = [{ ...common, family: "color", target: "bg", direction: "", color: parts[0], ...withAlpha(parts) }];
    if (parts[1] !== undefined) return candidates;
    const explicit = /^(size|position)-(.+)$/.exec(parts[0]);
    if (explicit) candidates.push({ ...common, family: "background", kind: explicit[1] as BackgroundKind, value: explicit[2], explicit: true });
    else for (const kind of ["image", "size", "position"] as const) {
      candidates.push({ ...common, family: "background", kind, value: parts[0], explicit: false });
    }
    return candidates;
  }

  if (name === "border" || name.startsWith("border-")) {
    const out: ParsedUtility[] = [];
    const color = new RegExp(`^border(?:-(${borderDirections}))?-(.+)$`).exec(name);
    const colorParts = color ? slash(color[2]) : undefined;
    if (color && colorParts) {
      out.push({ ...common, family: "color", target: "border", direction: color[1] ?? "", color: colorParts[0], ...withAlpha(colorParts) });
    }
    const width = new RegExp(`^border(?:-(${borderDirections}))?(?:-(.+))?$`).exec(name);
    if (width) {
      out.push({ ...common, family: "border-width", direction: width[1] ?? "", ...(width[2] === undefined ? {} : { value: width[2] }) });
    }
    const style = /^border-([a-z]+)$/.exec(name);
    if (style) out.push({ ...common, family: "border-style", style: style[1] });
    return out;
  }

  const shadow = /^(inset-shadow|shadow)(?:-(.+))?$/.exec(name);
  if (shadow) {
    const kind = shadow[1] as "shadow" | "inset-shadow";
    if (shadow[2] === undefined) return [{ ...common, family: "shadow", kind }];
    const parts = slash(shadow[2]);
    if (!parts) return [];
    return [
      { ...common, family: "color", target: kind, direction: "", color: parts[0], ...withAlpha(parts) },
      { ...common, family: "shadow", kind, value: parts[0], ...withAlpha(parts) },
    ];
  }

  if (name === "ring-inset") return [{ ...common, family: "ring-inset" }];

  const ring = /^(inset-ring|ring)(?:-(.+))?$/.exec(name);
  if (ring) {
    const kind = ring[1] as "ring" | "inset-ring";
    if (ring[2] === undefined) return [{ ...common, family: "ring", kind }];
    const parts = slash(ring[2]);
    return [
      ...(parts ? [{ ...common, family: "color" as const, target: kind, direction: "", color: parts[0], ...withAlpha(parts) }] : []),
      { ...common, family: "ring", kind, value: ring[2] },
    ];
  }

  const rest = /^(font|leading|tracking|opacity)-(.+)$/.exec(name);
  if (rest) {
    const value = rest[2];
    switch (rest[1]) {
      case "font": return [{ ...common, family: "font-weight", value }];
      case "leading": return [{ ...common, family: "leading", value }];
      case "tracking": return [{ ...common, family: "tracking", negative: false, value }];
      default: return [{ ...common, family: "opacity", value }];
    }
  }

  return [];
}

/** Every reading of a token, in resolution order. */
export function parseUtilityCandidates(token: string): ParsedUtility[] {
  if (token.length > 1024) return [];
  const parts = splitTopLevel(token, ":");
  if (!parts) return [];
  const variants = parts.slice(0, -1) as ColorVariant[];
  if (variants.some((part) => !Object.hasOwn(colorVariants, part)) ||
    new Set(variants).size !== variants.length) return [];
  return parseBase(parts.at(-1) ?? "", { token, variants });
}

/** The first reading of a token (see `parseUtilityCandidates`). */
export function parseUtility(token: string): ParsedUtility | undefined {
  return parseUtilityCandidates(token)[0];
}

/**
 * The part of a utility's base that is its value, including a modifier
 * (`p-2` → `2`, `text-red-500/50` → `red-500/50`, `border-t` → ``). The rest
 * (prefix, direction, sign) is the stem shared by both sides of an SP:PC
 * pair. Undefined for utilities without a value to switch (`ring-inset`).
 *
 * A future family adds its case here; a keyword family whose whole name is
 * the value (`hidden`, `block`) returns the whole base.
 */
export function utilityValueText(parsed: ParsedUtility): string | undefined {
  const modifier = (value: string, extra?: string) => extra === undefined ? value : value + "/" + extra;
  switch (parsed.family) {
    case "spacing":
    case "gap":
    case "position":
    case "text-align":
    case "background":
    case "overflow":
    case "white-space":
    case "object":
    case "aspect":
    case "z-index":
    case "offset":
    case "justify":
    case "items":
    case "basis":
    case "flex":
    case "order":
    case "font-weight":
    case "leading":
    case "tracking":
    case "opacity":
    case "display":
    case "flex-direction":
    case "list-style":
      return parsed.value;
    case "radius":
    case "border-width":
    case "ring":
    case "grow":
    case "shrink":
      return parsed.value ?? "";
    case "flex-wrap":
      return parsed.style;
    case "color":
      return modifier(parsed.color, parsed.alpha);
    case "gradient":
      return modifier(parsed.value, parsed.modifier);
    case "gradient-stop":
      return modifier(parsed.value, parsed.alpha);
    case "font-size":
      return modifier(parsed.value, parsed.modifier);
    case "border-style":
      return parsed.style;
    case "shadow":
      return parsed.value === undefined ? "" : modifier(parsed.value, parsed.alpha);
    case "ring-inset":
      return undefined;
  }
}

/** Readings that may be switched by an SP:PC pair (same family and target). */
export function utilityFamilyKey(parsed: ParsedUtility): string {
  switch (parsed.family) {
    case "background":
    case "gradient":
      return parsed.family + ":" + parsed.kind;
    case "gradient-stop":
      return parsed.family + ":" + parsed.stop + ":" + parsed.mode;
    case "overflow":
      return parsed.family + ":" + parsed.axis;
    case "object":
      return objectFits.includes(parsed.value) ? "object-fit" : "object-position";
    case "color":
      return "color:" + parsed.target;
    case "shadow":
    case "ring":
      return parsed.family + ":" + parsed.kind;
    default:
      return parsed.family;
  }
}
