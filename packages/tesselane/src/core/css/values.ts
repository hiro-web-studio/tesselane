/**
 * Value validation shared by the resolver and project overrides. Arbitrary
 * values accept only checked CSS numerics, variables, math, and colors; the
 * grammar is unchanged from the previous utility implementation.
 */
import { lexer, parse, tokenize, tokenTypes, walk } from "css-tree";
import type { SpacingTokens } from "./tokens.js";

const numberPattern = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

/**
 * Spacing number to cqi: value × baseStep × 100 / referenceWidth, computed
 * exactly. The result keeps every digit that the default 4px / 1280px scale
 * needs (it is always exact there) and rounds other scales to at least six
 * decimals.
 */
export function scaledSpacing(
  value: string,
  negative: boolean,
  { referenceWidth, baseStep }: SpacingTokens
): string | undefined {
  if (value.length > 64 || !numberPattern.test(value)) return;
  const [whole, fraction = ""] = value.split(".");
  const numerator = BigInt(whole + fraction);
  // Keep arithmetic exact and bound both input size and the resulting length.
  if (numerator > 1000000n * 10n ** BigInt(fraction.length)) return;
  if (numerator === 0n) return "0";

  const [stepWhole, stepFraction = ""] = String(baseStep).split(".");
  const step = BigInt(stepWhole + stepFraction);
  const scale = 10n ** BigInt(fraction.length + stepFraction.length);
  const precision = Math.max(fraction.length + 4, 6);
  // numerator × step × 100 / (scale × referenceWidth), in units of 10^-precision.
  const total = numerator * step * 100n * 10n ** BigInt(precision);
  const divisor = scale * BigInt(referenceWidth);
  const rounded = (total * 2n + divisor) / (divisor * 2n);

  if (rounded === 0n) return;

  const digits = rounded.toString().padStart(precision + 1, "0");
  const decimal = digits.slice(-precision).replace(/0+$/, "");

  return (negative ? "-" : "") + digits.slice(0, -precision) +
    (decimal ? "." + decimal : "") + "cqi";
}

/**
 * The cqi reference of one element's utilities (see TesselaneCqiContext):
 *
 * - `column`: cqi refers to a column whose content box is at most `width`
 *   px: `value × step` px becomes `value × step × 100 / width` cqi.
 * - `page`: cqi refers to the body or the viewport, and `width` is the
 *   element's own max inline size: the value is capped at its px size,
 *   `min(… cqi, N px)`, so it is exact at that width and scales below it.
 *
 * `key` identifies the reference in style-set identifiers.
 */
export interface CqiReference {
  mode: "column" | "page";
  width: number;
  key: string;
  inherited?: true;
}

/** `value × step` px (exact enough for CSS: six decimals). */
function pixels(value: string, step: number): string {
  return String(Number((Number(value) * step).toFixed(6)));
}

/**
 * A scale value as cqi of a reference width: the one conversion every cqi
 * utility (padding, margin, gap, font size, flex basis, ...) uses.
 */
export function cqiLength(
  value: string,
  negative: boolean,
  step: number,
  referenceWidth: number,
  mode: CqiReference["mode"] = "column"
): string | undefined {
  const cqi = scaledSpacing(value, negative, { referenceWidth, baseStep: step });
  if (cqi === undefined || cqi === "0" || mode === "column") return cqi;
  const px = pixels(value, step);
  return negative ? `max(${cqi}, -${px}px)` : `min(${cqi}, ${px}px)`;
}

const variable = /^--[a-zA-Z0-9_-]+$/;
const numericToken = /^[+-]?(?:\d*\.\d+|\d+)(?:[eE][+-]?\d+)?([a-z]+|%)?$/i;
const units = new Set(
  "px cm mm q in pc pt ch em ex cap ic lh rem rch rex rcap ric rlh vw vh vi vb vmin vmax svw svh svi svb svmin svmax lvw lvh lvi lvb lvmin lvmax dvw dvh dvi dvb dvmin dvmax cqw cqh cqi cqb cqmin cqmax %".split(" ")
);

type Dimension = "length" | "number" | "variable";

/**
 * What an arbitrary length value may contain. One rule per utility family;
 * see `arbitraryLength()`.
 */
export interface LengthRule {
  /** Negative lengths outside math (margin). */
  negative?: boolean;
  /** Keywords accepted as the whole value (`auto` for margin). */
  keywords?: readonly string[];
  /** Space-separated values (radius: 4, or 2 for a corner). Default 1. */
  maxValues?: number;
  /** A `/` between two value lists (radius). */
  slash?: boolean;
  /** Data-type hints accepted in `[hint:...]` and `(hint:--x)`. */
  hints?: readonly string[];
}

/**
 * The checked length grammar: CSS numerics with known units, `var()`, and
 * `calc()` / `min()` / `max()` / `clamp()` with type-checked arithmetic
 * (`1px * 2px`, `2 / 1px`, `1px + 2deg`, and `1rem+2px` without spaces are
 * rejected because browsers drop them). Declarations, URLs, comments,
 * quotes, escapes, and other functions are never accepted.
 */
export function validLength(value: string, rule: LengthRule = {}): boolean {
  if (value.length > 256) return false;
  if (rule.keywords?.includes(value)) return true;

  const parts = value.match(/--[\w-]+|[+-]?(?:\d*\.\d+|\d+)(?:[eE][+-]?\d+)?[a-z%]*|[a-z][\w-]*|[()+*/,-]| +/gi);
  if (!parts || parts.join("") !== value) return false;
  const tokens = parts;
  let index = 0;
  const peek = () => tokens[index];
  function skipSpace() {
    if (peek()?.startsWith(" ")) index++;
  }

  function component(inMath = false): Dimension | undefined {
    skipSpace();
    const current = tokens[index++] ?? "";
    const numeric = numericToken.exec(current);
    if (numeric) {
      const unit = numeric[1]?.toLowerCase();
      const amount = Number(unit ? current.slice(0, -unit.length) : current);
      if (!Number.isFinite(amount) || Math.abs(amount) > 1e9 ||
        (!inMath && !rule.negative && amount < 0)) return;
      if (unit) return units.has(unit) ? "length" : undefined;
      return inMath || amount === 0 ? "number" : undefined;
    }
    if (inMath && current === "(") {
      const dimension = math();
      return tokens[index++] === ")" ? dimension : undefined;
    }
    if (!["var", "calc", "min", "max", "clamp"].includes(current) || tokens[index++] !== "(") {
      return;
    }
    skipSpace();
    if (current === "var") {
      if (!variable.test(tokens[index++] ?? "")) return;
      skipSpace();
      if (peek() === ",") {
        index++;
        skipSpace();
        if (rule.keywords?.includes(peek() ?? "")) index++;
        else if (!component(inMath)) return;
        skipSpace();
      }
      return tokens[index++] === ")" ? "variable" : undefined;
    }
    let dimension = math();
    if (!dimension) return;
    let count = 1;
    while (peek() === ",") {
      index++;
      const next = math();
      if (!next) return;
      dimension = compatible(dimension, next);
      if (!dimension) return;
      count++;
    }
    if (tokens[index++] !== ")" || (current === "calc" && count !== 1) ||
      (current === "clamp" && count !== 3) || (!inMath && dimension === "number")) return;
    return dimension;
  }

  function compatible(left: Dimension, right: Dimension): Dimension | undefined {
    if (left === "variable") return right;
    if (right === "variable" || left === right) return left;
  }

  function product(): { dimension: Dimension; spaced: boolean } | undefined {
    let dimension = component(true);
    while (dimension) {
      const spaced = Boolean(peek()?.startsWith(" "));
      skipSpace();
      const operator = peek();
      if (operator !== "*" && operator !== "/") return { dimension, spaced };
      index++;
      const right = component(true);
      if (!right) return;
      if (dimension === "variable" || right === "variable") dimension = "variable";
      else if (operator === "*" && dimension === "length" && right === "length") return;
      else if (operator === "*") dimension = dimension === "length" || right === "length" ? "length" : "number";
      else if (right === "length") {
        if (dimension === "number") return;
        dimension = "number";
      }
    }
  }

  function math(): Dimension | undefined {
    let term = product();
    let dimension = term?.dimension;
    while (term && dimension) {
      const operator = peek();
      if (operator !== "+" && operator !== "-") return dimension;
      index++;
      if (!term.spaced || !peek()?.startsWith(" ")) return;
      term = product();
      if (!term) return;
      dimension = compatible(dimension, term.dimension);
    }
  }

  let count = 0;
  let slash = false;
  const max = rule.maxValues ?? 1;
  while (index < tokens.length) {
    if (!component() || ++count > max) return false;
    const spaced = peek()?.startsWith(" ");
    skipSpace();
    if (peek() === "/" && rule.slash && !slash) {
      slash = true;
      count = 0;
      index++;
    } else if (index < tokens.length && !spaced) {
      return false;
    }
  }
  return count > 0;
}

/**
 * The arbitrary-value convention of TESSELANE utilities: `[...]` and `(...)`
 * keep exactly the units that were written; they are never converted to cqi.
 *
 *   `[16px]`, `[1.25rem]`, `[50%]`, `[2cqi]`, `[calc(100%_-_2rem)]`
 *   `[length:16px]`, `(--space)`, `(length:--space)`
 *
 * Underscores are spaces (except in custom property names). The value must
 * pass `validLength()` with the family's rule; a data-type hint must be one
 * of `rule.hints` (default `length`). Returns undefined for anything else.
 */
export function arbitraryLength(raw: string, rule: LengthRule = {}): string | undefined {
  if (raw.length > 256) return;
  const parsed = bracketValue(raw);
  if (!parsed) return;
  if (parsed.hint !== undefined && !(rule.hints ?? ["length"]).includes(parsed.hint)) return;
  if (parsed.variable) return parsed.value;
  return validLength(parsed.value, rule) ? parsed.value : undefined;
}

/** Rules of the original families (kept for `arbitraryValue`). */
const legacyRules = {
  padding: {},
  margin: { negative: true, keywords: ["auto"] },
  radius: { maxValues: 4, slash: true },
} satisfies Record<string, LengthRule>;

/**
 * Compatibility entry for padding, margin, and radius values (no hints, as
 * before). New code uses `arbitraryLength()` with a `LengthRule`.
 */
export function arbitraryValue(token: string, kind: "padding" | "margin" | "radius", corner = false): string | undefined {
  if (token.length > 256) return;
  if (token.startsWith("(") && token.endsWith(")")) {
    const name = token.slice(1, -1);
    return variable.test(name) ? "var(" + name + ")" : undefined;
  }
  if (!token.startsWith("[") || !token.endsWith("]")) return;
  const value = token.slice(1, -1).replace(/--[a-zA-Z0-9_-]+|_/g, (part) =>
    part === "_" ? " " : part
  ).trim();
  const rule: LengthRule = kind === "radius" && corner ? { maxValues: 2 } : legacyRules[kind];
  return validLength(value, rule) ? value : undefined;
}


const customProperty = /^--[a-z\d_-]+$/i;
const decimal = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const cssNumber = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
const colorFunctions = new Set([
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch",
  "color", "device-cmyk", "color-mix", "light-dark", "contrast-color", "var",
]);
const mathFunctions = new Set([
  "calc", "min", "max", "clamp", "round", "mod", "rem", "abs", "sign",
  "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "pow", "sqrt",
  "hypot", "log", "exp",
]);

export function splitTopLevel(value: string, separator: string): string[] | undefined {
  const stack: string[] = [];
  const result: string[] = [];
  let start = 0;
  let quote = "";
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === "\\") { index++; continue; }
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === "[" || char === "(") stack.push(char === "[" ? "]" : ")");
    else if (char === "]" || char === ")") {
      if (stack.pop() !== char) return;
    } else if (char === separator && stack.length === 0) {
      result.push(value.slice(start, index));
      start = index + 1;
    }
  }
  if (stack.length || quote) return;
  result.push(value.slice(start));
  return result;
}

// URL contents use CSS escaping and keep literal underscores. Other arbitrary
// values use the conventional "_" for a space and "\\_" for a literal underscore.
function decodeArbitrary(value: string): string {
  return value.replace(/url\((?:[^"'()\\]|\\.|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*\)|--[a-z\d_-]+|\\_|_/gi,
    match => match === "_" ? " " : match === "\\_" ? "_" : match).trim();
}

/** CSS requires spaces around binary + and - in math functions. */
export function normalizeMath(value: string): string {
  if (!value.includes("(")) return value;
  return value.replace(/url\((?:[^"'()\\]|\\.|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|--[a-z\d_-]+|(\d*\.?\d+(?:e[+-]?\d+)?(?:[a-z]+|%)?|\))([+-])(?=[\w.(])/gi,
    (match, left, operator) => operator ? `${left} ${operator} ` : match);
}

export function arbitraryText(value: string, color: boolean): string | undefined {
  if (value.startsWith("(") && value.endsWith(")")) {
    const name = (color ? value.slice(1, -1).replace(/^color:/, "") : value.slice(1, -1));
    return customProperty.test(name) ? "var(" + name + ")" : undefined;
  }
  if (!value.startsWith("[") || !value.endsWith("]")) return;
  const text = value.slice(1, -1);
  return decodeArbitrary(color ? text.replace(/^color:/, "") : text);
}

export function validValue(value: string, property: "color" | "opacity"): boolean {
  if (value.length > 512 || !/^[a-z\d_#%.,()+*/ -]+$/i.test(value) ||
    value.includes("/*") || value.includes("*/") || !splitTopLevel(value, ",")) return false;

  try {
    const tree = parse(value, { context: "value" });
    if (tree.type !== "Value" || tree.children.size !== 1) return false;
    const top = tree.children.first;
    const functionName = top?.type === "Function" ? top.name.toLowerCase() : "";
    if (functionName && (property === "color" ? !colorFunctions.has(functionName) :
      functionName !== "var" && !mathFunctions.has(functionName))) return false;

    let valid = true;
    let variable = false;
    walk(tree, {
      visit: "Function",
      enter(node) {
        const name = node.name.toLowerCase();
        if (!mathFunctions.has(name) && (property !== "color" || !colorFunctions.has(name)) &&
          name !== "var") valid = false;
        if (name === "var") {
          variable = true;
          const args = node.children.toArray();
          if (args[0]?.type !== "Identifier" || !customProperty.test(args[0].name) ||
            (args.length > 1 && (args[1].type !== "Operator" || args[1].value !== ","))) valid = false;
        }
      },
    });
    if (!valid) return false;
    // Variable contents are resolved by the browser. Validate literal
    // fallbacks on a standalone variable when they are present.
    if (functionName === "var") {
      const args = splitTopLevel(value.slice(4, -1), ",");
      return args?.length === 1 || Boolean(args && validValue(args.slice(1).join(",").trim(), property));
    }
    if (variable) return true;
    if (lexer.matchProperty(property, tree).matched) return true;
    if (property !== "color") return false;

    // CSS Tree's color grammar does not yet recognize these modern forms.
    if (functionName === "contrast-color") {
      return validValue(value.slice("contrast-color(".length, -1).trim(), "color");
    }
    const relative = /^([a-z-]+)\(from +(.+)\)$/i.exec(value);
    if (!relative || !["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color"].includes(functionName)) return false;
    const [origin, ...channels] = (splitTopLevel(relative[2], " ") ?? []).filter(Boolean);
    if (!origin || !validValue(origin, "color")) return false;
    const absolute = channels.map((channel) =>
      /^(?:[rgbhslwcaxyz]|alpha)$/i.test(channel) ? "0" : channel
    ).join(" ");
    return Boolean(lexer.matchProperty("color", relative[1] + "(" + absolute + ")").matched);
  } catch {
    return false;
  }
}

export function opacity(raw: string): string | undefined {
  const arbitrary = raw.startsWith("[") || raw.startsWith("(");
  const value = arbitrary ? arbitraryText(raw, false) : raw;
  if (!value) return;
  const percentage = value.endsWith("%");
  const numeric = percentage ? value.slice(0, -1) : value;
  if ((arbitrary ? cssNumber : decimal).test(numeric)) {
    if (!arbitrary && (percentage || raw.startsWith("+") || raw.startsWith("-"))) return;
    const number = Number(numeric) * (arbitrary && !percentage ? 100 : 1);
    if (number < 0 || number > 100 || !Number.isFinite(number)) return;
    return number + "%";
  }
  if (arbitrary && /^[a-z-]+\(/i.test(value) && validValue(value, "opacity")) return value;
}


/**
 * An arbitrary value with its optional data-type hint:
 * `[22px]`, `[length:16px]`, `(--x)`, `(length:--x)`. Underscores become
 * spaces (except in custom property names). Returns undefined for other
 * syntax.
 */
export function bracketValue(raw: string): { value: string; hint?: string; variable: boolean } | undefined {
  if (raw.length > 512) return;
  if (raw.startsWith("(") && raw.endsWith(")")) {
    const inner = raw.slice(1, -1);
    const hinted = /^([a-z-]+):(.+)$/.exec(inner);
    const name = hinted ? hinted[2] : inner;
    if (!customProperty.test(name)) return;
    return { value: "var(" + name + ")", hint: hinted?.[1], variable: true };
  }
  if (!raw.startsWith("[") || !raw.endsWith("]")) return;
  const inner = raw.slice(1, -1);
  const hinted = /^([a-z-]+):(.+)$/.exec(inner);
  // `[var(--x)]` has no hint even though it contains a colon-free name.
  const text = decodeArbitrary(hinted ? hinted[2] : inner);
  if (!text) return;
  return { value: text, hint: hinted && !inner.startsWith("var(") ? hinted[1] : undefined, variable: false };
}

/**
 * Checks a value for one CSS property with the same safety rules as color
 * values: limited characters, no comments, known functions only (math and
 * `var()`, plus color functions where colors are allowed), then the
 * property grammar. Values with `var()` are accepted once their structure is
 * safe, because the browser resolves them.
 */
export function validPropertyValue(value: string, property: string): boolean {
  if (value.length > 512 || !/^[a-z\d_#%.,()+*/ -]+$/i.test(value) ||
    value.includes("/*") || value.includes("*/") || !splitTopLevel(value, ",")) return false;
  // `calc(1rem+2px)` parses, but browsers need spaces around `+`.
  if (/[^\s(,]\+/.test(value)) return false;
  const colors = property === "box-shadow";
  try {
    const tree = parse(value, { context: "value" });
    if (tree.type !== "Value" || tree.children.size === 0) return false;
    let valid = true;
    let variable = false;
    walk(tree, {
      visit: "Function",
      enter(node) {
        const name = node.name.toLowerCase();
        if (name === "var") {
          variable = true;
          const args = node.children.toArray();
          if (args[0]?.type !== "Identifier" || !customProperty.test(args[0].name) ||
            (args.length > 1 && (args[1].type !== "Operator" || args[1].value !== ","))) valid = false;
          return;
        }
        if (!mathFunctions.has(name) && !(colors && colorFunctions.has(name))) valid = false;
      },
    });
    if (!valid) return false;
    if (variable) return true;
    return Boolean(lexer.matchProperty(property, tree).matched);
  } catch {
    return false;
  }
}

const imageFunctions = new Set([
  "url", "image", "image-set", "-webkit-image-set", "cross-fade", "-webkit-cross-fade",
  "element", "-moz-element", "linear-gradient", "radial-gradient", "conic-gradient",
  "repeating-linear-gradient", "repeating-radial-gradient", "repeating-conic-gradient",
  "-webkit-linear-gradient", "-webkit-radial-gradient", "type", "paint",
]);

const unsafeValueTokens = new Set([
  tokenTypes.Semicolon, tokenTypes.LeftCurlyBracket, tokenTypes.RightCurlyBracket,
  tokenTypes.BadString, tokenTypes.BadUrl, tokenTypes.AtKeyword, tokenTypes.Comment,
  tokenTypes.CDC, tokenTypes.CDO,
]);

/** Validates a background longhand with CSS token boundaries, including URLs
 * and quoted strings. Substituted variable values are checked by the browser. */
export function validBackgroundValue(value: string, property: string): boolean {
  if (!value || value.length > 1024 || (value.includes("\0") || /[\r\n]/.test(value)) || !splitTopLevel(value, ",")) return false;
  const image = property === "background-image";
  let safe = true;
  let variable = false;
  tokenize(value, (type, start, end) => {
    const token = value.slice(start, end);
    if (unsafeValueTokens.has(type) || token === "!" || token === "<" || token === ">") safe = false;
    if (type === tokenTypes.Url && !image) safe = false;
    if (type === tokenTypes.Function) {
      const name = token.slice(0, -1).toLowerCase();
      if (name === "var") variable = true;
      else if (!mathFunctions.has(name) && !(image && (imageFunctions.has(name) || colorFunctions.has(name)))) safe = false;
    }
  });
  if (!safe) return false;
  try {
    const tree = parse(value, { context: "value" });
    if (!variable) return Boolean(lexer.matchProperty(property, tree).matched);
    walk(tree, { visit: "Function", enter(node) {
      if (node.name.toLowerCase() !== "var") return;
      const args = node.children.toArray();
      if (args[0]?.type !== "Identifier" || !customProperty.test(args[0].name) ||
        (args.length > 1 && (args[1].type !== "Operator" || args[1].value !== ","))) safe = false;
    } });
    return safe;
  } catch {
    return false;
  }
}

/** True for a plain non-negative number that is a multiple of `step`. */
export function isMultiple(raw: string, step: number, max = 1000): boolean {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) || raw.length > 16) return false;
  const value = Number(raw);
  return value <= max && Math.abs(value / step - Math.round(value / step)) < 1e-9;
}

/** Formats `value × factor` without floating-point noise. */
export function times(raw: string, factor: number): string {
  return String(Number((Number(raw) * factor).toFixed(6)));
}
