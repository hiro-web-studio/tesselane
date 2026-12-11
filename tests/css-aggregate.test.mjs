import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneTree } from "@tesselane/react/dom";
import {
  compileTesselaneTemplate,
  defaultUtilityResolver,
  styleSetId,
} from "../packages/tesselane/dist/core/css-aggregate.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { compileTesselaneModule } from "../packages/tesselane/dist/core/vite-dom.js";

function compile(source) {
  const styles = new Map();
  const { tree } = compileTesselaneTemplate(source, { styles });
  const html = renderToStaticMarkup(renderTesselaneTree(tree));
  const css = generateTesselaneCss(undefined, [], { styleSets: styles.values() })
    .replace(/\/\*![\s\S]*?\*\/\n/, "");
  return { html, css, styles, tree };
}

const styleOf = (html, pattern) => new RegExp(pattern + '[^>]*data-tsl-style="([^"]+)"').exec(html)?.[1];

test("aggregates padding and margin into util-spacing", () => {
  const { html, css } = compile('Detail[p-4 mx-2 -mbs-1 mie-auto pis-[16px] lead] "A"');
  const id = styleOf(html, "<p");

  assert.match(html, new RegExp(`<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail util-spacing lead" data-tsl-style="${id}">`));
  assert.ok(css.includes(
    `.util-spacing:where([data-tsl-style="${id}"]) {\n` +
    "  padding: 1.25cqi;\n" +
    "  margin-inline: 0.625cqi;\n" +
    "  margin-block-start: -0.3125cqi;\n" +
    "  margin-inline-end: auto;\n" +
    "  padding-inline-start: 16px;\n" +
    "}\n"
  ), css);
  assert.doesNotMatch(css, /util-radius|--tsl-/);
});

test("aggregates radius into util-radius", () => {
  const { html, css } = compile('+[rounded-lg rounded-tl-xl rounded-ss-[6px]]\n  Detail[] "A"');
  const id = styleOf(html, '<div class="wrapper');

  assert.match(html, /<div class="wrapper util-radius" data-tsl-flow="stack" data-tsl-style=/);
  assert.ok(css.includes(
    `.util-radius:where([data-tsl-style="${id}"]) {\n` +
    "  border-radius: 0.5rem;\n" +
    "  border-start-start-radius: 6px;\n" +
    "  border-top-left-radius: 0.75rem;\n" +
    "}\n"
  ), css);
});

test("emits colors as non-inheriting variables on the element's role", () => {
  const { html, css } = compile([
    "Section[bg-white]",
    "  Layout1[text-gray-900]",
    '    "1",',
    "    R1[border-l-red-500/50]",
    "      +article[bg-[#123456]]",
    "        +[bg-blue-500 text-(--brand)]",
    '          Heading2[text-red-500 border-x-transparent] "A"',
  ].join("\n"));

  assert.match(css, /@property --tsl-bg-color \{\n {2}syntax: "\*";\n {2}inherits: false;\n\}/);
  assert.match(css, /@property --tsl-text-color \{/);
  assert.match(css, /@property --tsl-border-left-color \{/);
  assert.match(css, /@property --tsl-border-inline-color \{/);

  const rule = (selector) => {
    const id = styleOf(html, selector);
    return id;
  };
  const expectations = [
    ["<section", ':where(section)[data-tsl-style="ID"] {\n  --tsl-bg-color: var(--color-white);\n  background-color: var(--tsl-bg-color);\n}'],
    ["<tesselane-dom", '.tesselane:where([data-tsl-style="ID"]) {\n  --tsl-text-color: var(--color-gray-900);\n  color: var(--tsl-text-color);\n}'],
    ["<tsl-column", '.column:where([data-tsl-style="ID"]) {\n  --tsl-border-left-color: color-mix(in oklab, var(--color-red-500) 50%, transparent);\n  border-left-color: var(--tsl-border-left-color);\n}'],
    ["<article", '.wrapper:where([data-tsl-style="ID"]) {\n  --tsl-bg-color: #123456;\n  background-color: var(--tsl-bg-color);\n}'],
    ['<div class="wrapper', '.wrapper:where([data-tsl-style="ID"]) {\n  --tsl-bg-color: var(--color-blue-500);\n  background-color: var(--tsl-bg-color);\n  --tsl-text-color: var(--brand);\n  color: var(--tsl-text-color);\n}'],
    ["<h2", '.ui:where([data-tsl-style="ID"]) {\n  --tsl-border-inline-color: transparent;\n  border-inline-color: var(--tsl-border-inline-color);\n  --tsl-text-color: var(--color-red-500);\n  color: var(--tsl-text-color);\n}'],
  ];

  for (const [selector, expected] of expectations) {
    const id = rule(selector);
    assert.ok(id, selector);
    assert.ok(css.includes(expected.replace("ID", id)), `${selector}\n${css}`);
  }

  // Color-only elements get no util-* class.
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading" data-tsl-style=/);
  // Only the palette colors in use are declared.
  assert.match(css, /--color-red-500: oklch\(63\.7% 0\.237 25\.331\);/);
  assert.doesNotMatch(css, /--color-red-400/);
});

test("keeps color variants as pseudo-classes and media queries", () => {
  const { html, css } = compile('Button[bg-black md:bg-gray-900 hover:bg-blue-600 focus:text-white dark:hover:text-blue-400] "B"');
  const id = styleOf(html, "<button");
  const at = (text) => css.indexOf(text.replace("ID", id));
  const base = at('.ui:where([data-tsl-style="ID"]) {\n  --tsl-bg-color: var(--color-black);');
  const hover = at('@media (hover: hover) {\n.ui:where([data-tsl-style="ID"]):hover {\n  --tsl-bg-color: var(--color-blue-600);');
  const focus = at('.ui:where([data-tsl-style="ID"]):focus {\n  --tsl-text-color: var(--color-white);');
  const md = at('@media (width >= 48rem) {\n.ui:where([data-tsl-style="ID"]) {\n  --tsl-bg-color: var(--color-gray-900);');
  const dark = at('@media (hover: hover) {\n@media (prefers-color-scheme: dark) {\n.ui:where([data-tsl-style="ID"]):hover {\n  --tsl-text-color: var(--color-blue-400);');

  // Same order as the legacy class rules: base, hover, focus, md, dark.
  for (const position of [base, hover, focus, md, dark]) assert.ok(position >= 0, css);
  assert.ok(base < hover && hover < focus && focus < md && md < dark, css);
});

test("identifiers are stable, shared, and independent of order and repetition", () => {
  const { html, styles } = compile([
    "+[]",
    '  Detail[p-4 text-red-500 hover:dark:text-red-300] "A"',
    '  Detail[dark:hover:text-red-300 text-red-500 p-4 p-4] "B"',
    '  Detail[p-4 text-red-600] "C"',
    '  Detail[keep-me] "D"',
  ].join("\n"));
  const ids = [...html.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);

  assert.equal(ids.length, 3);
  assert.equal(ids[0], ids[1], "same set, different order and duplicates");
  assert.notEqual(ids[0], ids[2], "different values");
  assert.equal(styles.size, 2, "one style set per distinct set");
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="4"><p class="ui ui-detail keep-me">/);
  // The same template compiles to the same identifiers every time.
  assert.equal(compile('Detail[p-4 text-red-500 dark:hover:text-red-300] "X"').html.match(/data-tsl-style="([^"]+)"/)[1], ids[0]);
  assert.equal(styleSetId("p-4"), styleSetId("p-4"));
  assert.match(styleSetId("p-4"), /^s[a-z0-9]+$/);
});

test("matches the legacy one-class-per-utility cascade", () => {
  const tokens = [
    "p-4", "p-1", "px-2", "pis-3", "p-[10px]", "m-2", "mx-auto", "-m-1", "mbs-1",
    "rounded-lg", "rounded-t-sm", "rounded-tl-xl", "rounded",
    "text-red-500", "text-blue-500", "bg-white", "bg-black/50", "border-gray-200",
    "border-l-red-500", "border-x-blue-100", "hover:text-blue-700",
  ];
  const legacyRules = generateTesselaneCss(undefined, tokens);
  const legacyOrder = [...legacyRules.matchAll(/^\.([^ {:]+(?:\\:[^ {]+)?)[^{]* \{\n((?: {2}[^\n]+\n)+)\}/gm)];

  // Random subsets in random order resolve to the same final declarations.
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  for (let round = 0; round < 60; round++) {
    const chosen = tokens.filter(() => random() < 0.45)
      .filter((token) => !token.includes(":"))
      .sort(() => random() - 0.5);

    if (!chosen.length) continue;

    const legacy = new Map();
    for (const [, selector, body] of legacyOrder) {
      const token = selector.replace(/\\/g, "");
      if (!chosen.includes(token)) continue;
      for (const [, property, value] of body.matchAll(/ {2}([^:]+): ([^;]+);/g)) {
        legacy.delete(property);
        legacy.set(property, value);
      }
    }

    const { css } = compile(`Detail[${chosen.join(" ")}] "x"`);
    const aggregated = new Map();
    for (const [, body] of css.matchAll(/:where\(\[data-tsl-style="[^"]+"\]\) \{\n((?: {2}[^\n]+\n)+)\}/g)) {
      for (const [, property, value] of body.matchAll(/ {2}([^:]+): ([^;]+);/g)) {
        if (property.startsWith("--")) continue;
        aggregated.set(property, value.startsWith("var(--tsl-")
          ? new RegExp(`${value.slice(4, -1)}: ([^;]+);`).exec(body)[1]
          : value);
      }
    }

    assert.deepEqual(
      Object.fromEntries([...aggregated].sort()),
      Object.fromEntries([...legacy].sort()),
      chosen.join(" ")
    );
  }
});

test("only written utilities produce rules", () => {
  const { css, html } = compile('Detail[unknown another] "A"');

  assert.equal(css, "");
  assert.doesNotMatch(html, /data-tsl-style|util-/);
});

test("reports reserved classes and css.rules conflicts", () => {
  assert.throws(
    () => compile('Detail[util-spacing] "A"'),
    /"util-spacing" is generated by TESSELANE/
  );

  const styles = new Map();
  compileTesselaneTemplate('Detail[p-4] "A"', { styles });

  assert.throws(
    () => generateTesselaneCss({ rules: { "p-4": { padding: "1px" } } }, [], { styleSets: styles.values() }),
    /conflicts with the used standard utility "p-4"/
  );
  assert.throws(
    () => generateTesselaneCss({ rules: { "util-radius": { color: "red" } } }, []),
    /cannot define the generated class "util-radius"/
  );
  assert.equal(defaultUtilityResolver("unknown"), undefined);
});

test("compiles modules without moving the following lines", () => {
  const source = [
    'import { tesselane as t } from "@tesselane/react/dom";',
    "const \\u005f_tesselaneRenderTree = 1;",
    "export const view = t`",
    '  Detail[p-4] "日本語"',
    "`;",
    "export const line = new Error().stack;",
    // An interpolated template (written without a literal "${" in this file).
    "export const dynamic = t`Detail[] \"$" + '{"x"}\"`;',
  ].join("\n");
  const output = compileTesselaneModule("/src/view.tsx", source);

  assert.match(output, /export const view = __tesselaneRenderTree_\(\{"kind":"tesselane-tree"/);
  assert.match(output, /import \{ renderTesselaneTree as __tesselaneRenderTree_, renderTesselaneDynamicTree as __tesselaneRenderTree_Dynamic \}/);
  assert.match(output, /"text":"日本語"/);
  assert.doesNotMatch(output, /"(?:role|implicit|line)":/);
  assert.equal(
    output.split("\n").indexOf("export const line = new Error().stack;"),
    source.split("\n").indexOf("export const line = new Error().stack;")
  );
  // The expression stays a normal source expression, outside the compiled tree.
  assert.match(output, /export const dynamic = __tesselaneRenderTree_Dynamic\(.*?, \[\("x"\)\]\)/);
  // Modules without the TESSELANE import are left alone.
  assert.equal(compileTesselaneModule("/src/a.tsx", "const t = (x) => x; t`Detail[]`;"), undefined);
  // Syntax errors are left to the runtime tag, which reports the DSL line.
  assert.match(
    compileTesselaneModule("/src/b.tsx", 'import { tesselane } from "@tesselane/react/dom";\ntesselane`Nope[]`;'),
    /tesselane`Nope\[\]`/
  );
});

test("keeps the Tailwind notice first so minifiers preserve it", () => {
  const styles = new Map();
  compileTesselaneTemplate('Detail[text-red-500] "A"', { styles });
  const css = generateTesselaneCss(undefined, ["bg-blue-500"], { dom: true, styleSets: styles.values() });

  assert.ok(css.startsWith("/*! MIT License"), css.slice(0, 80));
  assert.equal(css.match(/Tailwind Labs/g).length, 1);
  // No palette color in use: no notice.
  assert.doesNotMatch(generateTesselaneCss(undefined, ["p-4"], { dom: true }), /Tailwind Labs/);
});

test("wrapper role shares style sets across semantic tags and nesting in one column", () => {
  const tokens = "p-2:4 gap-4 text-xl basis-4 border rounded bg-white flex-wrap";
  const source = ['Section[maxWidth="1280"]', '+[]', '  +article[]', '    -nav[]', '+aside[]']
    .map((line, index) => index ? "  " + line.replace("[]", "[" + tokens + "]") : line).join("\n");
  const { html, styles, css } = compile(source);
  const ids = [...html.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(ids.length, 4);
  assert.equal(new Set(ids).size, 1);
  assert.equal(styles.size, 1);
  assert.equal(compile(source).html, html);
  assert.match(css, /\.wrapper:where\(/);
  assert.doesNotMatch(css, /(?:article|aside|nav)\.wrapper/);
});
