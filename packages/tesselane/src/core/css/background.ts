import { objectPositions } from "./positioning.js";
import { bracketValue, normalizeMath, validBackgroundValue, validLength } from "./values.js";

export type BackgroundKind = "image" | "size" | "position";
export type GradientKind = "linear" | "radial" | "conic";
export type Stop = "from" | "via" | "to";

const sizeKeywords = new Set(["auto", "cover", "contain"]);
const backgroundHints = {
  image: ["image", "url"],
  size: ["length", "size", "percentage"],
  position: ["position"],
};

/** Background-* are independent longhands with separate SP:PC families. */
export function backgroundValue(kind: BackgroundKind, raw: string, explicit: boolean): string | undefined {
  if (!explicit) {
    if (kind === "image" && raw === "none") return raw;
    if (kind === "size" && sizeKeywords.has(raw)) return raw;
    if (kind === "position" && objectPositions.has(raw)) return objectPositions.get(raw);
  }
  const value = bracketValue(raw);
  if (!value || (value.hint && !backgroundHints[kind].includes(value.hint))) return;
  const text = normalizeMath(value.value);
  if (!explicit && !value.hint) {
    // A bare variable belongs to background-color. Untyped CSS image
    // functions also identify their own longhand without a type hint.
    if (kind !== "image" || !/^(?:none\s*,|(?:[\w-]*gradient|url|image|(?:-webkit-)?(?:image-set|cross-fade)|(?:-moz-)?element|paint)\()/i.test(text)) return;
  }
  if (validBackgroundValue(text, "background-" + kind)) return text;
}

const linearDirections = new Map([
  ["to-t", "to top"], ["to-tr", "to top right"], ["to-r", "to right"], ["to-br", "to bottom right"],
  ["to-b", "to bottom"], ["to-bl", "to bottom left"], ["to-l", "to left"], ["to-tl", "to top left"],
]);
const hueModes = new Set(["longer", "shorter", "increasing", "decreasing"]);
const colorSpaces = new Set([
  "srgb", "srgb-linear", "display-p3", "display-p3-linear", "a98-rgb", "prophoto-rgb", "rec2020",
  "lab", "oklab", "xyz", "xyz-d50", "xyz-d65", "hsl", "hwb", "lch", "oklch",
]);
const polarSpaces = new Set(["hsl", "hwb", "lch", "oklch"]);

function interpolation(modifier?: string): string | undefined {
  if (modifier === undefined) return "in oklab";
  if (hueModes.has(modifier)) return `in oklch ${modifier} hue`;
  const value = bracketValue(modifier);
  if (!value && colorSpaces.has(modifier)) return "in " + modifier;
  const words = value?.value.split(/ +/);
  if (!words || value?.hint) return;
  if (words[0] === "in") words.shift();
  if (words.length === 1 && colorSpaces.has(words[0])) return "in " + words[0];
  if (words.length === 3 && polarSpaces.has(words[0]) && hueModes.has(words[1]) && words[2] === "hue") {
    return "in " + words.join(" ");
  }
}

const direction = "--tsl-gradient-direction";
const stops = "--tsl-gradient-stops";
const viaStops = "--tsl-gradient-via-stops";
const standardGradients = new Set(["linear", "radial", "conic"].map(kind => `${kind}-gradient(var(${stops}))`));

/** Composition can be shared across elements with different colors or directions. */
export function isGradientComposition(property: string, value: string): boolean {
  return property === stops || property === viaStops ||
    (property === "background-image" && standardGradients.has(value));
}

const stopPair = (stop: Stop) => `var(--tsl-gradient-${stop}) var(--tsl-gradient-${stop}-position)`;

export const gradientRegistrations = {
  [direction]: { syntax: "*" },
  [stops]: { syntax: "*" },
  [viaStops]: { syntax: "*" },
  "--tsl-gradient-from": { syntax: "*", initialValue: "#0000" },
  "--tsl-gradient-via": { syntax: "*", initialValue: "#0000" },
  "--tsl-gradient-to": { syntax: "*", initialValue: "#0000" },
  "--tsl-gradient-from-position": { syntax: "*", initialValue: "0%" },
  "--tsl-gradient-via-position": { syntax: "*", initialValue: "50%" },
  "--tsl-gradient-to-position": { syntax: "*", initialValue: "100%" },
};

export function gradientImage(kind: GradientKind, raw: string, negative: boolean, modifier?: string): Record<string, string> | undefined {
  const name = kind + "-gradient";
  const arbitrary = bracketValue(raw);
  if (arbitrary) {
    if (negative || modifier || arbitrary.hint) return;
    const value = normalizeMath(arbitrary.value);
    if (!validBackgroundValue(`${name}(${value})`, "background-image") &&
      !validBackgroundValue(`${name}(${value}, red, blue)`, "background-image")) return;
    // Tailwind 4.3.5 uses the same var fallback for arbitrary conic, radial,
    // and linear arguments. Raw full gradients keep their interpolation.
    return { [direction]: value, "background-image": `${name}(var(${stops}, ${value}))` };
  }
  const space = interpolation(modifier);
  if (!space) return;
  let orientation = "";
  if (!negative && kind === "linear" && linearDirections.has(raw)) orientation = linearDirections.get(raw) ?? "";
  else if (kind !== "radial" && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw))) {
    const angle = negative ? `calc(${raw}deg * -1)` : raw + "deg";
    orientation = kind === "conic" ? "from " + angle : angle;
  } else if (kind === "linear" || raw || negative) return;
  return { [direction]: [orientation, space].filter(Boolean).join(" "), "background-image": `${name}(var(${stops}))` };
}

export function gradientStopColor(stop: Stop, color: string): Record<string, string> {
  const pair = `var(${direction}), ${stopPair("from")}, ${stopPair("to")}`;
  return {
    [`--tsl-gradient-${stop}`]: color,
    ...(stop === "via" ? { [viaStops]: `var(${direction}), ${stopPair("from")}, ${stopPair("via")}, ${stopPair("to")}` } : {}),
    [stops]: `var(${viaStops}, ${pair})`,
  };
}

export const withoutVia = { [viaStops]: "initial" };

export function gradientStopPosition(stop: Stop, raw: string): Record<string, string> | undefined {
  const arbitrary = bracketValue(raw);
  if (arbitrary?.hint && arbitrary.hint !== "length" && arbitrary.hint !== "percentage") return;
  const value = arbitrary ? normalizeMath(arbitrary.value) : raw;
  if ((arbitrary && (!value.startsWith("var(") || arbitrary.hint) && validLength(value, { negative: true })) ||
    (!arbitrary && /^\d+%$/.test(value))) {
    return { [`--tsl-gradient-${stop}-position`]: value };
  }
}

export const overflowValues = new Set(["auto", "hidden", "clip", "visible", "scroll"]);
export const whiteSpaceValues = new Set(["normal", "nowrap", "pre", "pre-line", "pre-wrap", "break-spaces"]);
