import { bracketValue, normalizeMath, splitTopLevel, validLength, validPropertyValue } from "./values.js";

export const positions = ["static", "relative", "absolute", "fixed", "sticky"];
export const textAlignments = ["left", "center", "right", "justify", "start", "end"];
export const objectFits = ["contain", "cover", "fill", "none", "scale-down"];
export const objectPositions = new Map([
  ["top-left", "left top"], ["top", "top"], ["top-right", "right top"],
  ["left", "left"], ["center", "center"], ["right", "right"],
  ["bottom-left", "left bottom"], ["bottom", "bottom"], ["bottom-right", "right bottom"],
]);

/** Declarations applied to the actual replaced element inside Media. */
export const mediaProperties = new Set(["aspect-ratio", "object-fit", "object-position"]);

/**
 * UI types whose style sets need extra declarations for some properties,
 * one entry per type: Media's `aspect-ratio` also sizes the image box
 * (`inline-size: 100%; block-size: auto`). Such sets are kept apart from
 * the sets of other UI types; a new UI adds its entry here.
 */
export const uiTargets: Partial<Record<string, { properties: ReadonlySet<string> }>> = {
  media: { properties: new Set(["aspect-ratio"]) },
};

export const defaultAspectRatios = new Map([["video", "16 / 9"]]);

export const offsetDirections = {
  "": ["inset-inline", "inset-block"],
  x: ["inset-inline"],
  y: ["inset-block"],
  s: ["inset-inline-start"],
  e: ["inset-inline-end"],
  bs: ["inset-block-start"],
  be: ["inset-block-end"],
} as const;

export type OffsetDirection = keyof typeof offsetDirections;

function positionalValue(raw: string, hints: readonly string[]) {
  const parsed = bracketValue(raw);
  if (!parsed || (parsed.hint && !hints.includes(parsed.hint))) return;
  return normalizeMath(parsed.value);
}

export function arbitraryPositionValue(raw: string, property: string, hints: readonly string[]): string | undefined {
  const value = positionalValue(raw, hints);
  return value && validPropertyValue(value, property) ? value : undefined;
}

function negated(value: string): string {
  return `calc(${value} * -1)`;
}

export function zIndex(raw: string, negative: boolean): string | undefined {
  if (raw === "auto") return negative ? undefined : raw;
  if (/^\d+$/.test(raw) && validPropertyValue(raw, "z-index")) return negative ? negated(raw) : raw;
  const value = arbitraryPositionValue(raw, "z-index", ["integer", "number"]);
  if (!value || (negative && value === "auto")) return;
  return negative ? negated(value) : value;
}

export function aspectRatio(raw: string, theme: ReadonlyMap<string, string>): string | undefined {
  if (raw === "auto") return raw;
  if (raw === "square") return "1 / 1";
  const named = theme.get(raw);
  if (named !== undefined) return named;
  if (/^\d+\/\d+$/.test(raw)) return validPropertyValue(raw, "aspect-ratio") ? raw : undefined;
  return arbitraryPositionValue(raw, "aspect-ratio", ["ratio", "number"]);
}

/** inset accepts CSS lengths and percentages, and auto where CSS accepts it. */
const offsetLength = { negative: true, keywords: ["auto"] };
const offsetHints = ["length", "percentage"];

function offsetValues(
  raw: string, direction: OffsetDirection, negative: boolean,
  scale: (value: string, negative: boolean) => string | undefined
): string[] | undefined {
  if (/^[[(]/.test(raw)) {
    const value = positionalValue(raw, offsetHints);
    const parts = value ? splitTopLevel(value, " ")?.filter(Boolean) : undefined;
    const limit = direction === "" ? 4 : direction === "x" || direction === "y" ? 2 : 1;
    if (!parts?.length || parts.length > limit ||
      !parts.every(part => validLength(part, offsetLength) && (!negative || part !== "auto"))) return;
    return negative ? parts.map(negated) : parts;
  }
  if (raw === "auto") return negative ? undefined : [raw];
  if (raw === "px" || raw === "full") return [(negative ? "-" : "") + (raw === "px" ? "1px" : "100%")];
  const fraction = /^(\d+)\/(\d+)$/.exec(raw);
  if (fraction) {
    if (raw.length > 64 || Number(fraction[2]) === 0) return;
    const percent = `calc(${fraction[1]} / ${fraction[2]} * 100%)`;
    return [negative ? negated(percent) : percent];
  }
  const value = scale(raw, negative);
  return value === undefined ? undefined : [value];
}

export function logicalOffsets(
  raw: string, direction: OffsetDirection, negative: boolean,
  scale: (value: string, negative: boolean) => string | undefined
): Record<string, string> | undefined {
  const values = offsetValues(raw, direction, negative, scale);
  if (!values) return;
  if (direction) return { [offsetDirections[direction][0]]: values.join(" ") };

  // A variable in a written slot represents one value. Expanding an axis to
  // two identical slots prevents a multi-token variable changing that meaning.
  const axis = (value: string) => value.startsWith("var(") ? `${value} ${value}` : value;
  const [blockStart, inlineEnd = blockStart, blockEnd = blockStart, inlineStart = inlineEnd] = values;
  const inline: Record<string, string> = values.length === 4
    ? { "inset-inline-start": inlineStart, "inset-inline-end": inlineEnd }
    : { "inset-inline": axis(inlineEnd) };
  return values.length >= 3
    ? { ...inline, "inset-block-start": blockStart, "inset-block-end": blockEnd }
    : { ...inline, "inset-block": axis(blockStart) };
}
