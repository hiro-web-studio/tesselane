import {
  bodyContainerCss,
  isPcSide,
  pcContainerQuery,
  classSelector,
  expandResponsive,
  resolveResponsiveSettings,
  validateResponsiveConfig,
  createUtilityResolver,
  emitClassRules,
  emitColorTheme,
  emitTesselaneStyles,
  registerVariables,
  reservedUtilityClasses,
  tailwindColorLicense,
  usesTailwindPalette,
  resolveUtilityTheme,
  ruleBlock,
  usedColorNames,
  validateUtilitiesConfig,
} from "./css/index.js";
import type {
  TesselaneLayoutSettings,
  TesselaneResponsiveConfig,
  TesselaneUtilitiesConfig,
  ResolvedUtility,
  TesselaneStyleSet,
  UtilityResolver,
  UtilityTheme,
} from "./css/index.js";
import { tesselaneBaseCss, tesselaneButtonCss, tesselaneIconCss, tesselaneLinkCss, tesselaneListCss, tesselaneTableCss } from "./css-base.js";
import { tesselaneFormCss } from "./css-form.js";

export type { TesselaneResponsiveConfig, TesselaneUtilitiesConfig } from "./css/index.js";

export interface TesselaneCssConfig {
  /** Explicit class rules: class name → CSS declarations. */
  rules?: Readonly<Record<string, Readonly<Record<string, string | number>>>>;
  /** Overrides for utility tokens (spacing scale, radius, colors). */
  utilities?: TesselaneUtilitiesConfig;
  /** The SP:PC pair condition (container name, PC inline size, body container). */
  responsive?: TesselaneResponsiveConfig;
  /** Column widths: the default column max width and unresolved columns. */
  layout?: TesselaneLayoutConfig;
}

/**
 * `css.layout`. Column max widths are written in templates
 * (`RN[maxWidth="1280"]`, `Section[maxWidth="1280"]`); these settings cover
 * the columns a template leaves undetermined.
 */
export interface TesselaneLayoutConfig {
  /** Max width (px) of columns without a determined width (layout and cqi). */
  columnMaxWidth?: number;
  /** `"legacy"` (default): previous cqi reference + warning; `"error"`: stop. */
  unresolvedColumns?: "legacy" | "error";
}

function validateLayoutConfig(value: unknown): asserts value is TesselaneLayoutConfig {
  if (!isPlainObject(value)) throw new Error("TESSELANE: css.layout must be an object.");
  const unknown = Object.keys(value).find((key) => key !== "columnMaxWidth" && key !== "unresolvedColumns");
  if (unknown !== undefined) {
    throw new Error(`TESSELANE: css.layout has an unknown option ${JSON.stringify(unknown)}. Use columnMaxWidth or unresolvedColumns.`);
  }
  const { columnMaxWidth, unresolvedColumns } = value;
  if (columnMaxWidth !== undefined && (typeof columnMaxWidth !== "number" || !Number.isFinite(columnMaxWidth) ||
    columnMaxWidth <= 0 || columnMaxWidth > 100000 || !/^\d+(?:\.\d{1,4})?$/.test(String(columnMaxWidth)))) {
    throw new Error("TESSELANE: css.layout.columnMaxWidth must be a positive number of pixels (up to 100000).");
  }
  if (unresolvedColumns !== undefined && unresolvedColumns !== "legacy" && unresolvedColumns !== "error") {
    throw new Error('TESSELANE: css.layout.unresolvedColumns must be "legacy" or "error".');
  }
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isDeclarationValue(value: string): boolean {
  if (!value.trim()) return false;
  let quote = "";
  const closers: string[] = [];

  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return false;
    if (char === "\\") {
      const next = value.charCodeAt(++i);
      if (!Number.isFinite(next) || next < 32 || next === 127) return false;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      closers.push(char === "(" ? ")" : "]");
    } else if (char === ")" || char === "]") {
      if (closers.pop() !== char) return false;
    } else if (
      char === "{" || char === "}" ||
      (char === ";" && closers.length === 0) ||
      (char === "/" && value[i + 1] === "*")
    ) {
      return false;
    }
  }
  return !quote && closers.length === 0;
}

export function validateTesselaneCssConfig(config: unknown): asserts config is TesselaneCssConfig {
  if (!isPlainObject(config)) {
    throw new Error("TESSELANE: css must be an object: css.rules must be an object mapping class names to CSS declarations, and css.utilities an object of utility overrides.");
  }
  const unknownKey = Object.keys(config).find((key) => !["rules", "utilities", "responsive", "layout"].includes(key));
  if (unknownKey !== undefined) {
    throw new Error("TESSELANE: Unknown css option " + JSON.stringify(unknownKey) + ". Use css.rules, css.utilities, css.responsive, or css.layout.");
  }
  if (config.layout !== undefined) validateLayoutConfig(config.layout);
  if (config.utilities !== undefined) validateUtilitiesConfig(config.utilities);
  if (config.responsive !== undefined) validateResponsiveConfig(config.responsive);
  if (config.rules === undefined) return;
  if (!isPlainObject(config.rules)) {
    throw new Error("TESSELANE: css.rules must be an object mapping class names to CSS declarations.");
  }

  for (const [name, declarations] of Object.entries(config.rules)) {
    const label = "css.rules[" + JSON.stringify(name) + "]";
    const invalidCharacter = Array.from(name).some((char) => {
      const code = char.charCodeAt(0);
      return code <= 32 || code === 127 ||
        (char.length === 1 && code >= 0xd800 && code <= 0xdfff);
    });
    if (!name || invalidCharacter) {
      throw new Error("TESSELANE: " + label + " must use a single, non-empty class name.");
    }
    if (!isPlainObject(declarations)) {
      throw new Error("TESSELANE: " + label + " must be an object of CSS declarations.");
    }
    for (const [property, value] of Object.entries(declarations)) {
      const path = label + "[" + JSON.stringify(property) + "]";
      if (!/^(?:--[a-z\d_-]+|-?[a-z][a-z\d-]*)$/i.test(property)) {
        throw new Error("TESSELANE: " + path + " is not a valid CSS property name.");
      }
      if (
        !(typeof value === "number" && Number.isFinite(value)) &&
        !(typeof value === "string" && isDeclarationValue(value))
      ) {
        throw new Error("TESSELANE: " + path + " must be a single CSS value string or a finite number.");
      }
    }
  }
}

export interface GenerateTesselaneCssOptions {
  /** Emit the TESSELANE DOM base rules (the project uses templates). */
  dom?: boolean;
  responsiveBreaks?: boolean;
  icons?: boolean;
  /** Default rules of the UIs the templates use (emitted only with `dom`). */
  buttons?: boolean;
  links?: boolean;
  lists?: boolean;
  tables?: boolean;
  forms?: boolean;
  fragments?: boolean;
  /** Aggregated style sets from compiled TESSELANE DOM templates. */
  styleSets?: Iterable<TesselaneStyleSet>;
  /** Theme to resolve with (defaults to the config's utilities). */
  theme?: UtilityTheme;
  /** Reuse the project resolver that compiled the templates. */
  resolve?: UtilityResolver;
}

/** The utility theme, resolver, and column settings for a css config. */
export function createCssContext(config?: TesselaneCssConfig): {
  theme: UtilityTheme;
  resolve: UtilityResolver;
  layout: TesselaneLayoutSettings;
} {
  const theme = resolveUtilityTheme(config?.utilities);
  return {
    theme,
    resolve: createUtilityResolver(theme, { manualRules: Object.keys(config?.rules ?? {}) }),
    layout: { ...config?.layout },
  };
}

export function generateTesselaneCss(
  config?: TesselaneCssConfig,
  classes: Iterable<string> = [],
  options: GenerateTesselaneCssOptions = {}
): string {
  const manual = config?.rules ?? {};
  const theme = options.theme ?? resolveUtilityTheme(config?.utilities);
  const resolve = options.resolve ?? createUtilityResolver(theme, { manualRules: Object.keys(manual) });
  const styleSets = [...(options.styleSets ?? [])];
  const conflict = (name: string) => {
    if (Object.hasOwn(manual, name)) {
      throw new Error("TESSELANE: css.rules conflicts with the used standard utility " + JSON.stringify(name) + ".");
    }
  };

  for (const name of Object.keys(manual)) {
    if (reservedUtilityClasses.has(name)) {
      throw new Error("TESSELANE: css.rules cannot define the generated class " + JSON.stringify(name) + ".");
    }
  }

  const classUtilities: ResolvedUtility[] = [];
  for (const name of [...new Set(classes)].sort()) {
    const utility = resolve(name);
    if (!utility) continue;
    conflict(name);
    classUtilities.push(utility);
  }
  for (const set of styleSets) {
    for (const utility of set.utilities) conflict(utility.token);
  }

  const all = [...classUtilities.flatMap(expandResponsive), ...styleSets.flatMap((set) => set.utilities)];
  const used = usedColorNames(all, theme);
  const responsive = resolveResponsiveSettings(config?.responsive);
  const aggregated = emitTesselaneStyles(styleSets, { responsive });
  const classRules = emitClassRules(classUtilities, { responsive });
  // The body becomes the SP:PC container only when it is needed ("auto"), so
  // projects without pairs keep their page (and body) exactly as before.
  const bodyContainer = responsive.bodyContainer === "always" ||
    (responsive.bodyContainer === "auto" && (options.responsiveBreaks || all.some((utility) => utility.responsive || isPcSide(utility))));
  const breaks = options.responsiveBreaks
    ? `:where(tesselane-dom br[data-tsl-break="pc"]) { display: none; }\n` +
      `@container ${pcContainerQuery(responsive)} {\n` +
      `  :where(tesselane-dom br[data-tsl-break="sp"]) { display: none; }\n` +
      `  :where(tesselane-dom br[data-tsl-break="pc"]) { display: revert; }\n}\n`
    : "";

  // The license notice must stay first so minified output keeps it.
  return (usesTailwindPalette(used, theme) ? tailwindColorLicense + "\n" : "") +
    (options.dom ? tesselaneBaseCss : "") +
    (options.icons ? tesselaneIconCss : "") +
    (options.dom && options.buttons ? tesselaneButtonCss : "") +
    (options.dom && options.links ? tesselaneLinkCss : "") +
    (options.dom && options.lists ? tesselaneListCss : "") +
    (options.dom && options.tables ? tesselaneTableCss : "") +
    (options.forms ? tesselaneFormCss : "") +
    (options.fragments ? ":where(tesselane-dom tsl-column) { --tesselane-column-reference: initial; }\n" : "") +
    (bodyContainer ? bodyContainerCss(responsive) : "") +
    breaks +
    emitColorTheme(used, theme) +
    registerVariables([...aggregated.variables, ...classRules.variables]) +
    aggregated.css +
    classRules.css +
    Object.entries(manual)
      .map(([name, declarations]) => ruleBlock(classSelector(name), declarations)).join("");
}
