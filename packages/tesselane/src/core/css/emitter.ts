/**
 * Utility Emitter: writes CSS for resolved utilities. Two outputs exist
 * today:
 *
 * - class rules (one rule per class, `.p-4 { ... }`) for static JSX
 *   `className` values, as before;
 * - aggregated rules (`.util-spacing:where([data-tsl-style="..."])`) for
 *   TESSELANE DOM templates.
 *
 * Another output style can be added next to these without touching the
 * parser, the resolver, or the DOM generator.
 */
import { isGradientComposition } from "./background.js";
import {
  colorDefinition,
  colorVariants,
  conditionNames,
  effectDefinition,
  pcCondition,
  variableRegistrations,
} from "./definitions.js";
import type { ColorVariant, ConditionName } from "./definitions.js";
import { defaultResponsiveSettings, expandResponsive, pcContainerQuery } from "./responsive.js";
import type { ResponsiveSettings } from "./responsive.js";
import { aggregateClasses } from "./compile.js";
import type { TesselaneStyleSet } from "./compile.js";
import type { UtilityTheme } from "./theme.js";
import { defaultColorPalette } from "./tokens.js";
import type { ResolvedUtility } from "./types.js";


export type Declarations = Readonly<Record<string, string | number>>;

export function propertyName(name: string): string {
  if (name.startsWith("--")) return name;
  return name
    .replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase())
    .replace(/^ms-/, "-ms-");
}

// CSS identifier escaping (CSS.escape), independent of the browser.
export function classSelector(name: string): string {
  return "." + Array.from(name, (character, index) => {
    if (/\d/.test(character) && (index === 0 || (index === 1 && name[0] === "-"))) {
      return "\\" + character.charCodeAt(0).toString(16) + " ";
    }
    if (/^[a-z\d_-]$/i.test(character) && name !== "-") return character;
    if (character.charCodeAt(0) >= 128) return character;
    return "\\" + character;
  }).join("");
}

export function ruleBlock(selector: string, declarations: Declarations): string {
  return selector + " {\n" +
    Object.entries(declarations).map(([property, value]) =>
      "  " + propertyName(property) + ": " + value + ";\n"
    ).join("") +
    "}\n";
}

/** Palette names referenced through `var(--color-...)`. */
export function usedColorNames(utilities: Iterable<ResolvedUtility>, theme: UtilityTheme): Set<string> {
  const used = new Set<string>();
  for (const utility of utilities) {
    for (const value of Object.values(utility.declarations)) {
      if (!value.includes("--color-")) continue;
      for (const [, reference] of value.matchAll(/[vV][aA][rR]\(\s*--color-([a-z\d-]+)\s*[,)]/g)) {
        if (theme.colors.has(reference)) used.add(reference);
      }
    }
  }
  return used;
}

/** True when a used color still has its Tailwind palette value. */
export function usesTailwindPalette(used: ReadonlySet<string>, theme: UtilityTheme): boolean {
  return [...used].some((name) => defaultColorPalette.get(name) === theme.colors.get(name));
}

/**
 * `:root` color variables for the palette entries in use. The Tailwind
 * notice is emitted separately: minifiers keep a `/*!` comment only at the
 * start of a stylesheet, so the caller puts it first.
 */
export function emitColorTheme(used: ReadonlySet<string>, theme: UtilityTheme): string {
  if (!used.size) return "";
  const entries = [...theme.colors].filter(([name]) => used.has(name));
  return ruleBlock(
    ":root, :host",
    Object.fromEntries(entries.map(([name, value]) => ["--color-" + name, value]))
  );
}

/** The custom property that carries a color for one CSS property. */
export const colorVariable = colorDefinition.variable;

function block(selector: string, declarations: [string, string][]): string {
  return selector + " {\n" +
    declarations.map(([property, value]) => `  ${property}: ${value};\n`).join("") +
    "}\n";
}

/** Merges declarations in cascade order; a later value replaces an earlier one. */
function merge(entries: readonly Record<string, string>[]): [string, string][] {
  if (entries.length === 0) return [];
  if (entries.length === 1) return Object.entries(entries[0]);
  const merged = new Map<string, string>();

  for (const declarations of entries) {
    for (const [property, value] of Object.entries(declarations)) {
      merged.delete(property);
      merged.set(property, value);
    }
  }

  return [...merged];
}

function identifier(id: string): string {
  return `[data-tsl-style="${id}"]`;
}

/** Options of the emitters. */
export interface EmitOptions {
  /** Container condition of the PC side of SP:PC pairs. */
  responsive?: ResponsiveSettings;
}

interface Hook {
  pseudo: string;
  media: string;
  container?: string;
}

function hookOf(name: ConditionName, options: EmitOptions): Hook {
  if (name === pcCondition) {
    return { pseudo: "", media: "", container: pcContainerQuery(options.responsive ?? defaultResponsiveSettings) };
  }
  return colorVariants[name as ColorVariant];
}

/** Condition hooks of a mask, in cascade order. */
function hooksOf(mask: number, options: EmitOptions): Hook[] {
  return conditionNames
    .filter((_, index) => mask & (1 << index))
    .map((name) => hookOf(name, options));
}

function wrapHooks(hooks: readonly Hook[], rule: string): string {
  return hooks.reduceRight((inner, hook) => {
    if (hook.container) return `@container ${hook.container} {\n${inner}}\n`;
    return hook.media ? `@media ${hook.media} {\n${inner}}\n` : inner;
  }, rule);
}

function wrap(mask: number, rule: string, options: EmitOptions): string {
  return wrapHooks(hooksOf(mask, options), rule);
}

/** `--tsl-*` names written or read by declarations. */
function variablesIn(declarations: Iterable<[string, string]>, into: Set<string>): void {
  for (const [property, value] of declarations) {
    if (property.startsWith("--tsl-")) into.add(property);
    if (!value.includes("--tsl-")) continue;
    for (const name of value.match(/--tsl-[a-z-]+/g) ?? []) into.add(name);
  }
}

/**
 * Coupled utilities (font size and line height, border width and style)
 * share a variable only when they use different variants on the element;
 * otherwise their values are written directly.
 */
function declarationsFor(utilities: readonly ResolvedUtility[]): Map<ResolvedUtility, Record<string, string>> {
  const variable = new Set<string>();
  for (const [left, right] of [["font-size", "leading"], ["border-width", "border-style"]] as const) {
    const coupled = utilities.filter((utility) => utility.coupling === left || utility.coupling === right);
    if (coupled.some((utility) => utility.coupling === left) &&
      coupled.some((utility) => utility.coupling === right) &&
      new Set(coupled.map((utility) => utility.variantOrder)).size > 1) {
      variable.add(left);
      variable.add(right);
    }
  }
  return new Map(utilities.map((utility) => [
    utility,
    utility.staticDeclarations && !(utility.coupling && variable.has(utility.coupling))
      ? utility.staticDeclarations
      : utility.declarations,
  ]));
}

/** Class rules (`.p-4 { ... }`) in the legacy cascade order. */
export function emitClassRules(utilities: readonly ResolvedUtility[], options: EmitOptions = {}): EmittedTesselaneStyles {
  const variables = new Set<string>();
  const pcBit = 1 << conditionNames.indexOf(pcCondition);
  let css = "";
  // Consecutive rules with the same conditions share one wrapper; the order
  // of the rules is unchanged.
  let group: { key: string; hooks: Hook[]; rules: string } | undefined;
  const flush = () => {
    if (group) css += wrapHooks(group.hooks, group.rules);
    group = undefined;
  };
  for (const { token, declarations, variants, variantOrder } of [...utilities]
    .flatMap(expandResponsive)
    .sort((left, right) =>
      left.variantOrder - right.variantOrder || left.order - right.order ||
      (left.token < right.token ? -1 : left.token > right.token ? 1 : 0))) {
    const entries = Object.entries(declarations);
    variablesIn(entries, variables);
    // Written variants keep their written order; the PC container wraps them.
    const hooks: Hook[] = variants.map((variant) => colorVariants[variant as ColorVariant]);
    if (variantOrder & pcBit) hooks.unshift(hookOf(pcCondition, options));
    const rule = block(classSelector(token) + hooks.map((hook) => hook.pseudo).join(""), entries);
    const key = hooks.map((hook) => `${hook.container ?? ""}|${hook.media}`).join("\u0000");
    if (group?.key === key) {
      group.rules += rule;
    } else {
      flush();
      group = { key, hooks, rules: rule };
    }
  }
  flush();
  return { css, variables };
}

export interface EmittedTesselaneStyles {
  css: string;
  /** `--tsl-*` variables in use (registered without inheritance). */
  variables: Set<string>;
}

interface PendingRule {
  base: string;
  ids: string[];
  pseudo: string;
  target: string;
  body: string;
  /** The own rule of each id (for a shared rule that ends with one id). */
  owners?: Map<string, PendingRule | undefined>;
}

/**
 * Emits the rules for aggregated style sets.
 *
 * - Selectors keep the specificity of a single class (`:where()` around the
 *   identifier), so the cascade with `css.rules` and variants stays as it
 *   was with one class per utility.
 * - Rules are written variant by variant (base rules first, then hover,
 *   focus, md, dark, ...). An element has one identifier, so rules of
 *   different style sets never meet on one element; within a variant group,
 *   style sets with the same declarations share one rule.
 */
export function emitTesselaneStyles(styles: Iterable<TesselaneStyleSet>, options: EmitOptions = {}): EmittedTesselaneStyles {
  const variables = new Set<string>();
  const chains = new Map<number, { pseudo: string; rules: Map<string, PendingRule> }>();
  /** `shared` rules record each id's own rule (see below). */
  const add = (
    mask: number, base: string, id: string, declarations: [string, string][],
    shared?: { owner: PendingRule | undefined }, target = ""
  ): PendingRule | undefined => {
    if (!declarations.length) return;
    variablesIn(declarations, variables);
    let chain = chains.get(mask);
    if (!chain) {
      chain = { pseudo: hooksOf(mask, options).map((hook) => hook.pseudo).join(""), rules: new Map() };
      chains.set(mask, chain);
    }
    const { pseudo, rules } = chain;
    let body = "";
    for (const [property, value] of declarations) body += `  ${property}: ${value};\n`;
    const key = `${base}${target}\u0000${body}`;
    let rule = rules.get(key);
    if (rule) {
      rule.ids.push(id);
    } else {
      rule = { base, ids: [id], pseudo, target, body, ...(shared ? { owners: new Map() } : {}) };
      rules.set(key, rule);
    }
    if (shared) rule.owners?.set(id, shared.owner);
    return rule;
  };

  for (const set of [...styles].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  )) {
    const resolved = declarationsFor(set.utilities);
    const byChain = new Map<number, ResolvedUtility[]>();
    for (const utility of set.utilities) {
      const chain = byChain.get(utility.variantOrder);
      if (chain) chain.push(utility);
      else byChain.set(utility.variantOrder, [utility]);
    }

    for (const [mask, utilities] of byChain) {
      const spacing: Record<string, string>[] = [];
      const radius: Record<string, string>[] = [];
      const role: Record<string, string>[] = [];
      for (const utility of utilities) {
        const declarations = resolved.get(utility) ?? {};
        if (utility.group === "spacing") spacing.push(declarations);
        else if (utility.group === "radius") radius.push(declarations);
        else role.push(declarations);
      }
      add(mask, `.${aggregateClasses.spacing}`, set.id, merge(spacing));
      add(mask, `.${aggregateClasses.radius}`, set.id, merge(radius));
      if (!role.length) continue;

      const roleDeclarations = merge(role)
        .flatMap(([property, value]): [string, string][] => {
          if (!colorDefinition.colorProperties.has(property)) return [[property, value]];
          const variable = colorDefinition.variable(property);
          return [[variable, value], [property, `var(${variable})`]];
        });

      // Share the composition of effects and gradients across style sets
      // with the same role and conditions. Each set still owns its values.
      const shared = roleDeclarations.filter(([property, value]) =>
        (property === "box-shadow" && value === effectDefinition.boxShadow) || isGradientComposition(property, value));
      // Media's aspect-ratio also sizes the image box (see `uiTargets`).
      const own = shared.length ? roleDeclarations.filter((entry) => !shared.includes(entry)) : roleDeclarations;
      const ratio = set.ui === "media" ? own.find(([property]) => property === "aspect-ratio") : undefined;
      if (ratio) {
        // With a forced ratio the image fills the available media width, and
        // object-fit controls how the original content fills that box.
        own.push(["inline-size", ratio[1] === "auto" ? "auto" : "100%"], ["block-size", "auto"]);
      }
      for (const base of set.bases) {
        const owner = add(mask, base, set.id, own);
        add(mask, base, set.id, shared, { owner });
      }
    }
  }

  let css = "";
  for (const [mask, { rules }] of [...chains].sort(([left], [right]) => left - right)) {
    // A shared rule that only one style set needs goes back into that set's
    // own rule when the own rule is not shared either.
    for (const [key, rule] of rules) {
      const owner = rule.owners?.get(rule.ids[0]);
      if (rule.ids.length === 1 && owner && owner.ids.length === 1) {
        owner.body += rule.body;
        rules.delete(key);
      }
    }
    // Rules of one variant chain share the media wrappers; their order is kept.
    let chain = "";
    for (const { base, ids, pseudo, target, body } of rules.values()) {
      const selector = base.startsWith(":where(")
        ? ids.map((id) => base + identifier(id) + pseudo + target).join(", ")
        : `${base}:where(${ids.map(identifier).join(", ")})${pseudo}${target}`;
      chain += selector + " {\n" + body + "}\n";
    }
    css += wrap(mask, chain, options);
  }

  return { css, variables };
}

/**
 * `@property` registrations for the variables in use. They never inherit,
 * so a value on one element does not reach its descendants.
 */
export function registerVariables(names: Iterable<string>): string {
  return [...new Set(names)].sort().map((name) => {
    const registration = variableRegistrations[name] ?? { syntax: "*" };
    return `@property ${name} {\n  syntax: "${registration.syntax}";\n  inherits: false;\n` +
      (registration.initialValue === undefined ? "" : `  initial-value: ${registration.initialValue};\n`) +
      "}\n";
  }).join("");
}

/** Compatibility name for `registerVariables`. */
export const registerColorVariables = registerVariables;
