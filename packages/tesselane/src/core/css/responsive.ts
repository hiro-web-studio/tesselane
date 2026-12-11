/**
 * Responsive Engine: the condition behind TESSELANE's `SP:PC` utility pairs
 * (`p-2:4`).
 *
 * Two containers with separate roles:
 *
 * - The **body container** (named `body` by default) decides SP / PC: a PC
 *   value applies inside `@container body (inline-size >= 64rem)`.
 * - Every **`tsl-column`** stays an unnamed inline-size container and is the
 *   reference of `cqi` values, as before. Named queries skip it.
 *
 * `css.responsive` in tesselane.config.ts:
 *
 *   responsive: {
 *     container: "body",     // container name queried by SP:PC pairs
 *     pc: "64rem",           // PC from this inline size of that container
 *     bodyContainer: "auto", // make <body> that container: "auto" | "always" | "never"
 *   }
 *
 * - `"auto"` (default): the body rule is emitted only when a project uses an
 *   SP:PC pair or a responsive text break.
 * - `"never"`: TESSELANE does not touch `<body>`; give your own element
 *   `container: <name> / inline-size` (an alternative when the body cannot
 *   be a container).
 */

import { defaultPcBreakpoint } from "./responsive-defaults.js";
import { colorVariants, conditionNames, pcCondition } from "./definitions.js";
import { splitTopLevel } from "./values.js";
import type { ResolvedUtility } from "./types.js";

export interface TesselaneResponsiveConfig {
  /** Container name the PC condition queries. Default `"body"`. */
  container?: string;
  /** Inline size from which PC values apply (px, rem, or em). Default `"64rem"`. */
  pc?: string;
  /** Whether TESSELANE makes `<body>` that container. Default `"auto"`. */
  bodyContainer?: "auto" | "always" | "never";
}

export interface ResponsiveSettings {
  container: string;
  pc: string;
  bodyContainer: "auto" | "always" | "never";
}

export const defaultResponsiveSettings: Readonly<ResponsiveSettings> = {
  container: "body",
  pc: defaultPcBreakpoint,
  bodyContainer: "auto",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fail(path: string, message: string): never {
  throw new Error(`TESSELANE: css.responsive${path} ${message}`);
}

/** Names `container-name` cannot use (CSS-wide keywords and query words). */
const reservedNames = new Set([
  "none", "and", "not", "or", "initial", "inherit", "unset", "revert", "revert-layer", "default",
]);

export function validateResponsiveConfig(value: unknown): asserts value is TesselaneResponsiveConfig {
  if (!isPlainObject(value)) fail("", "must be an object.");
  const keys = ["container", "pc", "bodyContainer"];
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) fail("", `has an unknown option ${JSON.stringify(unknown)}. Use ${keys.join(", ")}.`);

  const { container, pc, bodyContainer } = value;
  if (container !== undefined &&
    (typeof container !== "string" || !/^[a-z_][a-z0-9_-]{0,63}$/i.test(container) ||
      reservedNames.has(container.toLowerCase()))) {
    fail(".container", "must be a container name such as \"body\" (letters, digits, - and _; not none, and, not, or).");
  }
  if (pc !== undefined) {
    const match = typeof pc === "string" ? /^(\d+(?:\.\d{1,4})?)(px|rem|em)$/.exec(pc.trim()) : null;
    if (!match || Number(match[1]) <= 0 || Number(match[1]) > 100000) {
      fail(".pc", "must be a positive length in px, rem, or em, such as \"64rem\" or \"1024px\".");
    }
  }
  if (bodyContainer !== undefined && !["auto", "always", "never"].includes(bodyContainer as string)) {
    fail(".bodyContainer", "must be \"auto\", \"always\", or \"never\".");
  }
}

export function resolveResponsiveSettings(config?: TesselaneResponsiveConfig): ResponsiveSettings {
  return {
    container: config?.container ?? defaultResponsiveSettings.container,
    pc: config?.pc?.trim() ?? defaultResponsiveSettings.pc,
    bodyContainer: config?.bodyContainer ?? defaultResponsiveSettings.bodyContainer,
  };
}

/** The container query prelude of the PC condition. */
export function pcContainerQuery(settings: ResponsiveSettings): string {
  return `${settings.container} (inline-size >= ${settings.pc})`;
}

/**
 * Makes `<body>` the named inline-size container. Inside `:where()` so a
 * project's own body rules win; a project that names its body container
 * itself must keep this name in the list (`container-name: app body`).
 */
export function bodyContainerCss(settings: ResponsiveSettings): string {
  return `:where(body) {\n  container-type: inline-size;\n  container-name: ${settings.container};\n}\n`;
}

/** A utility and, for an SP:PC pair, its PC side. */
export function expandResponsive(utility: ResolvedUtility): ResolvedUtility[] {
  return utility.responsive ? [utility, utility.responsive] : [utility];
}

/** True for the PC side of an SP:PC pair. */
export function isPcSide(utility: ResolvedUtility): boolean {
  return (utility.variantOrder & (1 << conditionNames.indexOf(pcCondition))) !== 0;
}

/**
 * Splits a class token into its written variants and its values:
 * `hover:bg-red-500:blue-500` → variants `hover`, values `bg-red-500`,
 * `blue-500`. Colons inside `[...]` and `(...)` do not separate. One value is
 * an ordinary utility; two values are an SP:PC pair.
 */
export function splitResponsiveToken(token: string): { variants: string[]; values: string[] } | undefined {
  const parts = splitTopLevel(token, ":");
  if (!parts || parts.some((part) => part === "")) return;
  let index = 0;
  while (index < parts.length - 1 && Object.hasOwn(colorVariants, parts[index])) index++;
  return { variants: parts.slice(0, index), values: parts.slice(index) };
}

/** A diagnostic for a class that looks like an SP:PC pair but is not valid. */
export class ResponsivePairError extends Error {
  constructor(readonly token: string, reason: string) {
    super(`TESSELANE: the responsive class ${JSON.stringify(token)} ${reason}`);
    this.name = "ResponsivePairError";
  }
}
