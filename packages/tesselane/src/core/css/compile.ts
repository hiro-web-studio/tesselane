/**
 * Compiles a TESSELANE DOM template into its element tree with aggregated
 * utilities. The DOM plugin (HTML) and the CSS generator (stylesheet) both
 * call this, so they always agree on classes and identifiers.
 */
import { buildTesselaneTree, parseTesselaneDom } from "../../dom/index.js";
import type { TesselaneCqiContext, TesselaneRole, TesselaneTree } from "../../dom/index.js";
import { resolveLucideIcon } from "../lucide-icons.js";
import type { ResolveMediaAsset } from "../../dom/media.js";
import { wrapperAlignment } from "../../dom/structural-utilities.js";
import { colorVariants } from "./definitions.js";
import { defaultUtilityResolver } from "./resolver.js";
import { uiTargets } from "./positioning.js";
import { expandResponsive } from "./responsive.js";
import type { ResolvedUtility, UtilityResolver } from "./types.js";
import type { CqiReference } from "./values.js";

const variantNames = Object.keys(colorVariants);

/** Classes TESSELANE writes for aggregated groups. */
export const aggregateClasses = {
  spacing: "util-spacing",
  radius: "util-radius",
} as const;

export const reservedUtilityClasses: ReadonlySet<string> = new Set(
  Object.values(aggregateClasses)
);

/** The selector base for color rules: the role class, or the tag. */
const roleSelectors: Partial<Record<TesselaneRole, string>> = {
  root: ".tesselane",
  column: ".column",
  row: ".row",
  wrapper: ".wrapper",
  ui: ".ui",
  inline: ".ui-inline",
};

export interface TesselaneStyleSet {
  /** Value of `data-tsl-style`. */
  id: string;
  /** Normalized utility tokens the identifier was derived from. */
  key: string;
  /** Utilities in cascade order (same order as the legacy class rules). */
  utilities: ResolvedUtility[];
  /** Selector bases that need color rules for this set. */
  bases: Set<string>;
  /**
   * The UI type whose extra declarations this set needs (see `uiTargets`),
   * e.g. `media` for an aspect ratio on an image.
   */
  ui?: string;
}

export type TesselaneStyleSets = Map<string, TesselaneStyleSet>;

/**
 * Deterministic 53-bit string hash (cyrb53). The identifier only has to be
 * stable and collision-checked, not secret.
 */
function hash(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The identifier of a normalized token set. Tokens are deduplicated and
 * sorted, and color variants are sorted, so class order and repetition do
 * not change it. It does not depend on configured values, so editing a
 * value only changes the CSS, not the HTML.
 */
export function styleSetId(key: string): string {
  return "s" + hash(key);
}

function normalizedToken(utility: ResolvedUtility): string {
  if (!utility.variants.length) return utility.token;

  const prefix = utility.variants.join(":") + ":";
  const sorted = [...utility.variants].sort(
    (left, right) => variantNames.indexOf(left) - variantNames.indexOf(right)
  );

  return sorted.join(":") + ":" + utility.token.slice(prefix.length);
}

/**
 * Column width settings (`css.layout`):
 *
 * - `columnMaxWidth`: the max width (px) of columns whose width the template
 *   does not determine; applied to the layout and used as their cqi
 *   reference.
 * - `unresolvedColumns`: what happens when a cqi utility has no determined
 *   reference. `"legacy"` (default) keeps the previous output (cqi of the
 *   `referenceWidth` settings) and reports a warning; `"error"` stops.
 */
export interface TesselaneLayoutSettings {
  columnMaxWidth?: number;
  unresolvedColumns?: "legacy" | "error";
}

/** A build-time message about a template (with its DSL line). */
export interface TesselaneDiagnostic {
  line?: number;
  message: string;
}

export interface CompileTesselaneOptions {
  resolve?: UtilityResolver;
  dynamic?: boolean;
  fragment?: boolean;
  columnReferences?: boolean;
  resolveMediaAsset?: ResolveMediaAsset;
  mediaBreakpoint?: string;
  /** Shared registry, so identifiers are collision-checked across files. */
  styles?: TesselaneStyleSets;
  /** Column width settings. */
  layout?: TesselaneLayoutSettings;
}

export interface CompiledTesselaneTemplate {
  tree: TesselaneTree;
  styles: TesselaneStyleSets;
  /** Warnings, e.g. cqi utilities without a determined column width. */
  diagnostics: TesselaneDiagnostic[];
}

/** Properties that change an element's content inline size. */
const insetProperty = /^(?:padding|margin)(?:-inline(?:-start|-end)?)?$|^border(?:-inline(?:-start|-end)?|-left|-right)?-width$/;

/** The style-set key part of a cqi reference (see TesselaneCqiContext). */
function referenceOf(cqi: TesselaneCqiContext): CqiReference | undefined {
  if (cqi.inheritedReference) return { mode: "column", width: 1, key: "ci", inherited: true };
  if (cqi.width === undefined) return;
  const mode = cqi.mode === "column" ? "c" : "p";
  // A configured default may change without changing the template: its
  // identifiers stay the same and only the CSS follows the setting.
  return { mode: cqi.mode, width: cqi.width, key: cqi.source === "default" ? `${mode}d` : `${mode}${cqi.width}` };
}

/**
 * Parses a template and builds its tree with aggregated utilities.
 * Throws TesselaneDomSyntaxError for invalid templates.
 */
export function compileTesselaneTemplate(
  source: string,
  {
    resolve = defaultUtilityResolver,
    dynamic = false,
    fragment = false,
    columnReferences = false,
    resolveMediaAsset,
    mediaBreakpoint,
    styles = new Map(),
    layout = {},
  }: CompileTesselaneOptions = {}
): CompiledTesselaneTemplate {
  // One diagnostic per undetermined reference (a column, or a page-level
  // element), listing the cqi utilities that fell back to the legacy width.
  const unresolved = new Map<string, { line?: number; where: string; tokens: Set<string> }>();
  const invalidValues: TesselaneDiagnostic[] = [];
  const tree = buildTesselaneTree(parseTesselaneDom(source, dynamic), {
    fragment,
    columnReferences,
    resolveMediaAsset,
    mediaBreakpoint,
    resolveIcon: resolveLucideIcon,
    ...(layout.columnMaxWidth === undefined ? {} : { columnMaxWidth: layout.columnMaxWidth }),
    ...(resolve.isManualClass ? { keepClass: resolve.isManualClass } : {}),
    classify({ role, tag, classes, line, cqi, component }) {
      const utilities = new Map<string, ResolvedUtility>();
      const rest: string[] = [];
      const reference = referenceOf(cqi);

      for (const token of role === "wrapper" ? wrapperAlignment(classes, line, token => !!resolve(token, reference)) : classes) {
        if (reservedUtilityClasses.has(token)) {
          throw new Error(
            `TESSELANE DOM: line ${line ?? "?"}: ${JSON.stringify(token)} ` +
            "is generated by TESSELANE and cannot be written as a class."
          );
        }

        let utility: ResolvedUtility | undefined;
        try {
          utility = resolve(token, reference);
        } catch (error) {
          throw new Error(`TESSELANE DOM: line ${line ?? "?"}: ${error instanceof Error ? error.message.replace(/^TESSELANE: /, "") : String(error)}`);
        }

        if (utility) utilities.set(normalizedToken(utility), utility);
        else {
          rest.push(token);
          if (resolve.invalidPositioningValue?.(token)) {
            invalidValues.push({ ...(line === undefined ? {} : { line }),
              message: `TESSELANE DOM: line ${line ?? "?"}: invalid CSS utility value in ${JSON.stringify(token)}.` });
          }
        }
      }

      /** Registers one style set; returns its id and the groups it uses. */
      const register = (selected: Map<string, ResolvedUtility>, base: string, ui?: string) => {
        const all = [...selected.values()].flatMap(expandResponsive);
        const relative = all.filter((utility) => utility.relative);
        if (relative.length && !reference) {
          const where = cqi.mode === "column"
            ? "the column has no determined max width"
            : `the ${role === "column" ? "column" : role === "root" ? "Layout" : role} has no maxWidth`;
          const at = cqi.line ?? line;
          const entry = unresolved.get(`${cqi.mode}:${at}`) ?? { ...(at === undefined ? {} : { line: at }), where, tokens: new Set() };
          for (const utility of relative) entry.tokens.add(utility.token);
          unresolved.set(`${cqi.mode}:${at}`, entry);
        }

        // Sets whose values depend on the reference width are told apart by
        // it; others (colors, radius, ...) are shared by every column. A set
        // that needs a UI type's extra declarations is told apart by the type.
        const key = [...selected.keys()].sort().join(" ") +
          (relative.length && reference ? ` @${reference.key}` : "") + (ui ? ` @ui-${ui}` : "");
        const id = styleSetId(key);
        let set = styles.get(id);

        if (!set) {
          set = {
            id,
            key,
            // An SP:PC pair contributes its PC side as a second utility.
            utilities: all.sort((left, right) =>
              left.variantOrder - right.variantOrder ||
              left.order - right.order ||
              (left.token < right.token ? -1 : left.token > right.token ? 1 : 0)
            ),
            bases: new Set(),
            ...(ui ? { ui } : {}),
          };
          styles.set(id, set);
        } else if (set.key !== key) {
          throw new Error(
            `TESSELANE: style identifier collision for ${JSON.stringify(id)} ` +
            `(${JSON.stringify(set.key)} and ${JSON.stringify(key)}).`
          );
        }

        const groups = new Set([...selected.values()].map((utility) => utility.group));

        // Everything except spacing and radius is written for the role.
        if ([...groups].some((group) => group !== "spacing" && group !== "radius")) set.bases.add(base);
        const classes = [
          ...(groups.has("spacing") ? [aggregateClasses.spacing] : []),
          ...(groups.has("radius") ? [aggregateClasses.radius] : []),
        ];
        return { id, classes, all };
      };

      if (!utilities.size) return { classes: rest };

      // A UI type with extra declarations for some properties (Media's
      // aspect-ratio sizing, see `uiTargets`) keeps such sets apart; every
      // other UI set is shared across UI types on `.ui`.
      const target = component === undefined ? undefined : uiTargets[component];
      const special = target && tag !== "audio" && [...utilities.values()].flatMap(expandResponsive).some((utility) =>
        Object.keys(utility.declarations).some((property) => target.properties.has(property)));
      // Inline elements, lists, list items, and table elements have no
      // role class: their tag (0,0,1).
      const base = (role === "inline" && tag !== "span") || role === "list" || role === "item" || role === "table"
        ? tag : roleSelectors[role] ?? `:where(${tag})`;
      const own = register(utilities, base, special ? component : undefined);
      return {
        classes: [...own.classes, ...rest],
        style: own.id,
        insetInline: own.all.some((utility) =>
          Object.keys(utility.declarations).some((property) => insetProperty.test(property))),
      };
    },
  });

  const diagnostics: TesselaneDiagnostic[] = [...unresolved.values()].map(({ line, where, tokens }) => ({
    ...(line === undefined ? {} : { line }),
    message: `TESSELANE DOM: line ${line ?? "?"}: ${[...tokens].join(" ")} use${tokens.size === 1 ? "s" : ""} ` +
      `the legacy cqi reference (css.utilities spacing/fontSize referenceWidth) because ${where}. ` +
      "Set maxWidth on the column (RN), its Layout or Section, or css.layout.columnMaxWidth.",
  }));
  if (diagnostics.length && layout.unresolvedColumns === "error") throw new Error(diagnostics[0].message);
  return { tree, styles, diagnostics: [...diagnostics, ...invalidValues] };
}

