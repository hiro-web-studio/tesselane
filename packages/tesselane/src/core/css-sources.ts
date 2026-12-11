import { readdirSync, readFileSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join } from "node:path";
import { parseSync } from "vite";
import type { ESTree } from "vite";
import { functionBodyScope, localValueNames, syntaxNode } from "./template-scope.js";
import { templateSkeleton } from "../dom/template-slots.js";
import { TesselaneDomSyntaxError, parseTesselaneDom } from "../dom/index.js";

export function isUtilitySource(file: string): boolean {
  return /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) &&
    !/\.(?:d|server|api|fn)\.[^.]+$/.test(file);
}

function templateText(template: ESTree.TemplateLiteral): string | undefined {
  return template.expressions.length === 0
    ? template.quasis[0]?.value.cooked ?? undefined
    : undefined;
}

export interface TesselaneSourceTemplate {
  file: string;
  /** Static template text (as the tag receives it). */
  source: string;
  /** Offsets of the whole tagged template expression in the file. */
  start: number;
  end: number;
  /** Local name of the tag (`tesselane` or an alias). */
  tag: string;
  fragment?: true;
  expressions?: { start: number; end: number }[];
}

export interface TesselaneSourceScan {
  /** Static JSX `className` tokens. */
  classes: Set<string>;
  /** Static TESSELANE DOM templates. */
  templates: TesselaneSourceTemplate[];
}

/**
 * Finds static JSX classes and static TESSELANE DOM templates in one source
 * file. Expressions keep their original source ranges for the DOM transform.
 */
export function collectTesselaneSources(file: string, source: string, identifiers?: Set<string>): TesselaneSourceScan {
  const { program, errors } = parseSync(file, source);
  const result: TesselaneSourceScan = { classes: new Set(), templates: [] };
  if (errors.length > 0) return result;

  const tags = new Set<string>();
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== "@tesselane/react/dom" || statement.importKind === "type") {
      continue;
    }
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type" && specifier.imported.type === "Identifier" &&
        specifier.imported.name === "tesselane") {
        tags.add(specifier.local.name);
      }
    }
  }

  const stack: { node: unknown; tags: ReadonlySet<string> }[] = [{ node: program, tags }];
  for (let frame = stack.pop(); frame; frame = stack.pop()) {
    const { node: next, tags: incoming } = frame;
    if (!next || typeof next !== "object") continue;
    const syntax = incoming.size ? syntaxNode(next) : undefined;
    const shadowed = syntax ? localValueNames(syntax) : undefined;
    const without = (names: ReadonlySet<string>, excluded?: Set<string>) =>
      excluded ? new Set([...names].filter(name => !excluded.has(name))) : names;
    const visible = without(incoming, shadowed);
    const vars = syntax && visible.size ? functionBodyScope(syntax) : undefined;
    if (identifiers && "type" in next && next.type === "Identifier" && "name" in next && typeof next.name === "string") {
      identifiers.add(next.name);
    }
    if ("type" in next && next.type === "TaggedTemplateExpression") {
      const expression = next as ESTree.TaggedTemplateExpression;
      const { tag, quasi } = expression;
      const fragment = tag.type === "MemberExpression" && !tag.computed && tag.object.type === "Identifier" &&
        visible.has(tag.object.name) && tag.property.type === "Identifier" && tag.property.name === "fragment" ? tag.object.name : undefined;
      const local = tag.type === "Identifier" && visible.has(tag.name) ? tag.name : fragment;
      if (local) {
        const quasis = quasi.quasis.map(part => part.value.cooked);
        if (quasis.every((part): part is string => typeof part === "string")) {
          const dynamic = quasi.expressions.length > 0;
          result.templates.push({
            file,
            source: dynamic ? templateSkeleton(quasis) : quasis[0],
            start: expression.start,
            end: expression.end,
            tag: local,
            ...(fragment ? { fragment: true as const } : {}),
            ...(dynamic ? { expressions: quasi.expressions.map(({ start, end }) => ({ start, end })) } : {}),
          });
        }
      }
    }
    if ("type" in next && next.type === "JSXAttribute") {
      const { name, value } = next as ESTree.JSXAttribute;
      if (name.type === "JSXIdentifier" && name.name === "className") {
        const expression = value?.type === "JSXExpressionContainer" ? value.expression : value;
        const text = expression?.type === "Literal" ? expression.value :
          expression?.type === "TemplateLiteral" ? templateText(expression) : undefined;
        if (typeof text === "string") {
          for (const name of text.split(/\s+/)) if (name) result.classes.add(name);
        }
      }
    }
    for (const child of Object.values(next)) {
      if (child && typeof child === "object") {
        const scope = syntax?.type === "SwitchStatement" && child === syntax.discriminant ? incoming :
          vars && child === syntax?.body ? without(visible, vars) : visible;
        stack.push({ node: child, tags: scope });
      }
    }
  }
  result.templates.sort((left, right) => left.start - right.start);
  return result;
}

/** Class tokens written in a parsed template (all elements). */
export function templateClasses(source: string, dynamic = false): Set<string> {
  const classes = new Set<string>();
  try {
    const elements = [...parseTesselaneDom(source, dynamic).children];
    while (elements.length) {
      const element = elements.pop();
      if (!element) break;
      for (const name of element.classes) classes.add(name);
      for (const piece of element.inline ?? []) {
        if (typeof piece !== "string") for (const name of piece.classes) classes.add(name);
      }
      elements.push(...element.children);
    }
  } catch (error) {
    // Let the existing renderer report its own syntax diagnostics.
    if (!(error instanceof TesselaneDomSyntaxError)) throw error;
  }
  return classes;
}

/** Compatibility: every static class token in a file (JSX and templates). */
export function collectUtilityClasses(file: string, source: string): Set<string> {
  const { classes, templates } = collectTesselaneSources(file, source);
  for (const template of templates) {
    for (const name of templateClasses(template.source, !!template.expressions)) classes.add(name);
  }
  return classes;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function scanTesselaneSources(root: string): TesselaneSourceScan {
  const directories = [join(root, "src")];
  const result: TesselaneSourceScan = { classes: new Set(), templates: [] };
  const files: string[] = [];
  while (directories.length) {
    const directory = directories.pop();
    if (!directory) break;
    let entries: Dirent[];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const file = join(directory, entry.name);
      if (entry.isDirectory()) directories.push(file);
      if (entry.isFile() && isUtilitySource(file)) files.push(file);
    }
  }
  // A stable file order keeps generated CSS deterministic.
  for (const file of files.sort()) {
    try {
      const scan = collectTesselaneSources(file, readFileSync(file, "utf8"));
      for (const name of scan.classes) result.classes.add(name);
      result.templates.push(...scan.templates);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return result;
}

/** Compatibility: every static class token below `src`. */
export function scanUtilityClasses(root: string): Set<string> {
  const { classes, templates } = scanTesselaneSources(root);
  for (const template of templates) {
    for (const name of templateClasses(template.source, !!template.expressions)) classes.add(name);
  }
  return classes;
}
