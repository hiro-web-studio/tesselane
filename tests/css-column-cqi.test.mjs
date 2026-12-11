// Column-based cqi: scale values are cqi of each column's own max width.
import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  createUtilityResolver,
  resolveUtilityTheme,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss, validateTesselaneCssConfig } from "../packages/tesselane/dist/core/css.js";
import { evaluate } from "./helpers/tailwind-reference.mjs";

const strip = (css) => css.replace(/\/\*![\s\S]*?\*\/\n/, "").replace(/:root, :host \{[^}]*\}\n|@property[^}]*\}\n/g, "");

/** Compiles a template; returns its CSS, tree, diagnostics, and per-marker declarations. */
function compile(source, options = {}) {
  const styles = new Map();
  const result = compileTesselaneTemplate(source, { styles, ...options });
  const css = strip(generateTesselaneCss(undefined, [], { styleSets: styles.values() }));
  const ids = new Map();
  const walk = (element) => {
    const marker = element.attributes["data-k"];
    if (marker) ids.set(marker, element.attributes["data-tsl-style"]);
    element.children.forEach(walk);
  };
  result.tree.children.forEach(walk);
  /** Declarations of one marked element (base rules only). */
  const declarations = (marker) => {
    const id = ids.get(marker);
    const out = {};
    const base = css.split(/@(?:container|media)/)[0];
    for (const [, selector, body] of base.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!selector.includes(`"${id}"`)) continue;
      for (const [, property, value] of body.matchAll(/ {2}([\w-]+): ([^;]+);/g)) out[property] = value;
    }
    return out;
  };
  return { ...result, css, ids, declarations };
}

const twoColumns = (a, b, classes) => [
  "Section[]",
  "  Layout1[]",
  '    "1 2",',
  `    R1[maxWidth="${a}"]`,
  `      Detail[${classes} data-k="a"] "A"`,
  `    R2[maxWidth="${b}"]`,
  `      Detail[${classes} data-k="b"] "B"`,
].join("\n");

test("the same classes get each column's coefficients", () => {
  const { declarations, ids, diagnostics } = compile(twoColumns(1280, 1408, "p-4 m-4 text-xl"));
  assert.deepEqual(declarations("a"), {
    margin: "1.25cqi", padding: "1.25cqi", "font-size": "1.5625cqi", "line-height": "calc(1.75 / 1.25)",
  });
  assert.deepEqual(declarations("b"), {
    margin: "1.136364cqi", padding: "1.136364cqi", "font-size": "1.420455cqi", "line-height": "calc(1.75 / 1.25)",
  });
  assert.notEqual(ids.get("a"), ids.get("b"));
  assert.deepEqual(diagnostics, []);

  const small = compile(twoColumns(1280, 1408, "p-1 gap-4"));
  assert.deepEqual(small.declarations("a"), { gap: "1.25cqi", padding: "0.3125cqi" });
  assert.deepEqual(small.declarations("b"), { gap: "1.136364cqi", padding: "0.284091cqi" });
});

test("at its max width every column gives the same px; below it they scale", () => {
  const families = { "p-4": ["padding", 16], "m-4": ["margin", 16], "gap-4": ["gap", 16], "text-xl": ["font-size", 20], "p-0.5": ["padding", 2], "-m-2": ["margin", -8] };
  for (const width of [640, 960, 1280, 1408]) {
    const { declarations } = compile([
      "Section[]",
      "  Layout1[]",
      '    "1",',
      `    R1[maxWidth="${width}"]`,
      ...Object.keys(families).map((token) => `      Detail[${token} data-k="${token}"] "x"`),
    ].join("\n"));
    for (const [token, [property, px]] of Object.entries(families)) {
      const value = declarations(token)[property];
      assert.equal(evaluate(value, { width }), `${px}px`, `${token} at its ${width}px max`);
      assert.equal(evaluate(value, { width: width / 2 }), `${px / 2}px`, `${token} at half of ${width}px`);
    }
  }
});

test("identifiers: reuse within one width, separate across widths", () => {
  const same = compile(twoColumns(1280, 1280, "p-4"));
  assert.equal(same.ids.get("a"), same.ids.get("b"), "same width, same classes: one style set");
  const colors = compile(twoColumns(1280, 1408, "text-red-500 rounded-lg"));
  assert.equal(colors.ids.get("a"), colors.ids.get("b"), "width-independent sets are shared");
  // Deterministic across compilations.
  assert.deepEqual([...compile(twoColumns(1280, 1408, "p-4")).ids], [...compile(twoColumns(1280, 1408, "p-4")).ids]);
  // The legacy settings no longer change column-based output.
  const wide = createUtilityResolver(resolveUtilityTheme({ spacing: { referenceWidth: 1408, baseStep: 4 } }));
  assert.deepEqual(compile(twoColumns(1280, 1408, "p-4"), { resolve: wide }).declarations("a"), { padding: "1.25cqi" });
  // baseStep still sets the scale.
  const step = createUtilityResolver(resolveUtilityTheme({ spacing: { baseStep: 8 } }));
  assert.deepEqual(compile(twoColumns(1280, 1408, "p-4"), { resolve: step }).declarations("a"), { padding: "2.5cqi" });
});

test("a column's own utilities and other page-level elements", () => {
  const { declarations } = compile([
    'Section[maxWidth="1280" data-k="section"]',
    "  Layout1[]",
    '    "1",',
    '    R1[maxWidth="1280" p-4 -mx-2 text-xl data-k="column"]',
    "      Layout2[]",
    '        "1",',
    '        R1[maxWidth="640" p-4 data-k="inner"]',
    '          Detail[p-4 data-k="detail"] "A"',
  ].join("\n").replace('Section[maxWidth="1280" data-k="section"]', 'Section[maxWidth="1280" p-2 data-k="section"]'));
  // No column above: capped cqi of the page, exact at the element's max.
  assert.deepEqual(declarations("section"), { padding: "min(0.625cqi, 8px)" });
  assert.deepEqual(declarations("column"), {
    padding: "min(1.25cqi, 16px)", "margin-inline": "max(-0.625cqi, -8px)",
    "font-size": "min(1.5625cqi, 20px)", "line-height": "calc(1.75 / 1.25)",
  });
  // min(1.25cqi, 16px): 16px from a 1280px page, 8px at 640px.
  const capped = (width) => Math.min(Number.parseFloat(evaluate("1.25cqi", { width })), 16);
  assert.deepEqual([capped(640), capped(1280), capped(2000)], [8, 16, 16]);
  // A nested column's own utilities refer to the outer column.
  assert.deepEqual(declarations("inner"), { padding: "1.25cqi" });
  assert.deepEqual(declarations("detail"), { padding: "2.5cqi" });
});

test("arbitrary values and pairs", () => {
  const { declarations, css } = compile(twoColumns(1280, 1408, "text-[20px] gap-(--g) p-2:4"));
  assert.deepEqual(declarations("a"), { gap: "var(--g)", padding: "0.625cqi", "font-size": "20px" });
  assert.deepEqual(declarations("b"), { gap: "var(--g)", padding: "0.568182cqi", "font-size": "20px" });
  const pc = css.slice(css.indexOf("@container body"));
  assert.match(pc, /padding: 1\.25cqi;/);
  assert.match(pc, /padding: 1\.136364cqi;/);
  const arbitrary = compile(twoColumns(1280, 1408, "p-[16px] m-[2rem] text-[20px]"));
  assert.deepEqual(arbitrary.declarations("a"), arbitrary.declarations("b"));
  assert.equal(arbitrary.ids.get("a"), arbitrary.ids.get("b"), "arbitrary values do not depend on the column");
});

test("undetermined columns: legacy output with a diagnostic, the default, or an error", () => {
  const source = 'Section[]\n  Detail[p-4 text-red-500 data-k="a"] "A"';
  const legacy = compile(source);
  assert.deepEqual(legacy.declarations("a"), { padding: "1.25cqi", "--tsl-text-color": "var(--color-red-500)", color: "var(--tsl-text-color)" });
  assert.equal(legacy.diagnostics.length, 1);
  assert.match(legacy.diagnostics[0].message, /line 2: p-4 uses the legacy cqi reference .* because the column has no determined max width\. Set maxWidth on the column \(RN\), its Layout or Section, or css\.layout\.columnMaxWidth\./);
  // One diagnostic per column, listing its classes.
  const many = compile('Section[]\n  +[gap-4]\n    Detail[p-4] "A"\n    Detail[p-4 text-xl] "B"\nSection[]\n  Detail[m-2] "C"');
  assert.deepEqual(many.diagnostics.map((item) => [item.line, item.message.match(/: ([^:]+) uses? the legacy/)[1]]),
    [[2, "gap-4 p-4 text-xl"], [6, "m-2"]]);
  // The legacy identifier is the one earlier versions wrote.
  const before = compileTesselaneTemplate('Detail[p-4 text-red-500] "A"').tree;
  assert.match(JSON.stringify(before), new RegExp(legacy.ids.get("a")));
  // No diagnostic when nothing depends on the width.
  assert.deepEqual(compile('Section[]\n  Detail[p-[4px] text-red-500] "A"').diagnostics, []);

  const configured = compile(source, { layout: { columnMaxWidth: 960 } });
  assert.deepEqual(configured.declarations("a").padding, "1.666667cqi");
  assert.deepEqual(configured.diagnostics, []);
  assert.equal(configured.tree.children[0].children[0].children[0].style["max-inline-size"], "960px");
  // The configured value is not part of the identifier.
  assert.equal(compile(source, { layout: { columnMaxWidth: 1200 } }).ids.get("a"), configured.ids.get("a"));

  assert.throws(() => compile(source, { layout: { unresolvedColumns: "error" } }), /line 2: p-4 uses the legacy cqi reference/);

  // A wrapper keeps its ancestor column for its own utilities, but loss of
  // available width prevents an inner column from inheriting that width.
  const nested = (wrapper) => [
    'Section[maxWidth="1600"]', '  ' + wrapper,
    '    Layout2[]', '      Detail[p-4 data-k="inner"] "A"',
  ].join("\n");
  assert.equal(compile(nested("+article[]")).declarations("inner").padding, "1cqi");
  for (const wrapper of ["+aside[px-2]", "+nav[mx-1]", "+article[border]", "-nav[]"]) {
    assert.equal(compile(nested(wrapper)).diagnostics.length, 1, wrapper);
    assert.throws(() => compile(nested(wrapper), { layout: { unresolvedColumns: "error" } }), /no determined max width/, wrapper);
  }
});

test("JSX classes keep the legacy reference", () => {
  assert.match(generateTesselaneCss(undefined, ["p-4"]), /\.p-4 \{\n {2}padding: 1\.25cqi;\n\}/);
  assert.match(generateTesselaneCss({ utilities: { spacing: { referenceWidth: 1408 } } }, ["p-4"]), /padding: 1\.136364cqi;/);
});

test("css.layout is validated", () => {
  for (const [layout, message] of [
    [[], /css\.layout must be an object/],
    [{ maxWidth: 1 }, /unknown option "maxWidth"/],
    [{ columnMaxWidth: 0 }, /columnMaxWidth must be a positive number/],
    [{ columnMaxWidth: "1280" }, /columnMaxWidth must be a positive number/],
    [{ columnMaxWidth: 1280.123456 }, /columnMaxWidth must be a positive number/],
    [{ unresolvedColumns: "warn" }, /unresolvedColumns must be "legacy" or "error"/],
  ]) {
    assert.throws(() => validateTesselaneCssConfig({ layout }), message, JSON.stringify(layout));
  }
  validateTesselaneCssConfig({ layout: { columnMaxWidth: 1280, unresolvedColumns: "error" } });
});

test("SSG and SSR share column-based output", async (t) => {
  const { createTesselaneProject, inProject, removeTesselaneProject } = await import("./helpers/project-fixture.mjs");
  const { buildStaticSite } = await import("../packages/tesselane/dist/build/index.js");
  const { loadTesselaneConfig } = await import("../packages/tesselane/dist/core/config.js");
  const { readFile, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const page = [
    'import { tesselane } from "@tesselane/react/dom";',
    "export default function Page() {",
    "  return tesselane`",
    twoColumns(1280, 1408, "p-4 basis-4 text-xl").split("\n").map((line) => "    " + line).join("\n"),
    "  `;",
    "}",
  ].join("\n");
  const config = (layout) => [
    'import { defineTesselaneConfig } from "tesselane/config";',
    'import react from "@tesselane/react";',
    `export default defineTesselaneConfig({ integrations: [react()], css: { layout: ${layout} } });`,
  ].join("\n");
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/live.tsx": page,
    "src/routes/live.server.ts": 'export const render = "server";',
  }, { config: config("{ unresolvedColumns: \"error\" }") });
  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);
  const ssg = await readFile(join(root, "dist/index.html"), "utf8");
  const { handler } = await import(pathToFileURL(join(root, "dist/server/entry.mjs")).href);
  const ssr = await (await handler(new Request("http://tesselane.local/live"))).text();
  const ids = (html) => [...html.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids(ssr), ids(ssg));
  assert.equal(new Set(ids(ssg)).size, 2, "one style set per column width");
  assert.match(ssg, /max-inline-size:1280px;box-sizing:content-box/);
  assert.match(ssg, /max-inline-size:1408px;box-sizing:content-box/);
  const asset = /href="(\/assets\/[^"]+\.css)"/.exec(ssg)[1];
  const css = (await readFile(join(root, "dist", asset), "utf8")).replace(/\s+/g, "");
  assert.match(css, /padding:1\.25cqi/);
  assert.match(css, /padding:1\.13636\d*cqi/);
  assert.match(css, /flex-basis:1\.25cqi/);
  assert.match(css, /font-size:1\.4204[56]\d*cqi/);

  await writeFile(join(root, "tesselane.config.ts"), config("{ columnMaxWidth: -1 }"));
  await assert.rejects(inProject(root, () => loadTesselaneConfig(root)), /css\.layout\.columnMaxWidth must be a positive number/);
});
