// Generates CSS with the real Tailwind CSS v4.3.5 compiler so TESSELANE
// utilities can be compared with the reference output.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { compile } from "tailwindcss";

const require = createRequire(import.meta.url);
const root = dirname(require.resolve("tailwindcss/package.json"));

export const tailwindVersion = JSON.parse(
  await readFile(join(root, "package.json"), "utf8")
).version;

/** CSS for the given class candidates (theme variables resolved on :root). */
export async function tailwindCss(candidates) {
  const compiler = await compile(
    '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);',
    {
      base: root,
      async loadStylesheet(id) {
        const path = join(root, id.replace(/^tailwindcss\//, ""));
        return { path, base: dirname(path), content: await readFile(path, "utf8") };
      },
    }
  );
  return compiler.build(candidates);
}

const themeSource = await readFile(join(root, "theme.css"), "utf8");

/** Tailwind theme variables (`--text-xl: 1.25rem`, ...). */
export const tailwindTheme = new Map(
  [...themeSource.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name, value.trim()])
);

/** Declarations of each generated class rule: Map<className, Map<prop, value>>. */
export async function tailwindDeclarations(candidates) {
  const css = await tailwindCss(candidates);
  const result = new Map();
  for (const candidate of candidates) {
    const escaped = candidate.replace(/[^\w-]/g, (character) => "\\" + character);
    const start = css.indexOf(`  .${escaped} {`);
    if (start < 0) continue;
    const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n  }", start));
    const declarations = new Map();
    // Nested @supports declarations (modern color-mix) come later and win.
    for (const [, property, value] of body.matchAll(/^ {4,6}([\w-]+):\s*([^;]+);$/gm)) {
      declarations.set(property, value.trim());
    }
    result.set(candidate, declarations);
  }
  return result;
}

/**
 * Evaluates a declaration value at a given column width (root font 16px):
 * variables are resolved (theme values, or the fallback), lengths become px
 * (rem, px, cqi), and simple calc() arithmetic is computed. Values that are
 * not numeric are returned normalized.
 */
export function evaluate(value, { width = 1280, variables = new Map() } = {}) {
  let text = value;
  for (let depth = 0; depth < 20 && /var\(/.test(text); depth++) {
    text = text.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, (_, name, fallback) => {
      if (name === "--spacing") return "0.25rem";
      if (variables.has(name)) return variables.get(name);
      if (tailwindTheme.has(name)) return tailwindTheme.get(name);
      return (fallback ?? "").trim();
    });
  }
  const units = { px: 1, rem: 16, cqi: width / 100 };
  const expression = text.replace(/calc\(/g, "(")
    .replace(/(-?\d*\.?\d+)(px|rem|cqi)\b/g, (_, number, unit) => `(${number}*${units[unit]})`);
  const em = /^[\s\d.()*/+-]*-?\d*\.?\d+em[\s\d.()*/+-]*$/.test(expression);
  const numeric = expression.replace(/(-?\d*\.?\d+)em\b/g, "($1)");
  if (/^[\s\d.()*/+-]+$/.test(numeric)) {
    const result = Function(`"use strict"; return (${numeric});`)();
    return (Math.round(result * 1e4) / 1e4) + (em ? "em" : /px|rem|cqi/.test(text) ? "px" : "");
  }
  return text.replace(/\s+/g, " ").trim();
}
