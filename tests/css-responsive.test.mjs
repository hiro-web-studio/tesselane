import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  conditionNames,
  createUtilityResolver,
  defaultResponsiveSettings,
  defaultUtilityResolver,
  resolveUtilityTheme,
  splitResponsiveToken,
  pcContainerQuery,
  resolveResponsiveSettings,
  variantMask,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss, validateTesselaneCssConfig } from "../packages/tesselane/dist/core/css.js";

const strip = (css) => css.replace(/\/\*![\s\S]*?\*\/\n/, "");

test("css.responsive defaults and validation", () => {
  assert.deepEqual({ ...defaultResponsiveSettings }, { container: "body", pc: "64rem", bodyContainer: "auto" });
  assert.equal(pcContainerQuery(resolveResponsiveSettings()), "body (inline-size >= 64rem)");
  assert.equal(pcContainerQuery(resolveResponsiveSettings({ container: "page", pc: "1200px" })), "page (inline-size >= 1200px)");

  for (const [responsive, message] of [
    [[], /css\.responsive must be an object/],
    [{ breakpoint: "64rem" }, /unknown option "breakpoint"/],
    [{ pc: "0rem" }, /pc must be a positive length/],
    [{ pc: "10vw" }, /pc must be a positive length/],
    [{ pc: "calc(1px+2px)" }, /pc must be a positive length/],
    [{ pc: 1024 }, /pc must be a positive length/],
    [{ container: "none" }, /container must be a container name/],
    [{ container: "and" }, /container must be a container name/],
    [{ container: "a b" }, /container must be a container name/],
    [{ container: "1body" }, /container must be a container name/],
    [{ container: "x;y" }, /container must be a container name/],
    [{ bodyContainer: true }, /bodyContainer must be "auto", "always", or "never"/],
  ]) {
    assert.throws(() => validateTesselaneCssConfig({ responsive }), message, JSON.stringify(responsive));
  }
  validateTesselaneCssConfig({ responsive: { container: "body", pc: "64rem", bodyContainer: "auto" } });
  validateTesselaneCssConfig({ responsive: { pc: "1024px" } });
  validateTesselaneCssConfig({ responsive: { pc: "40em", container: "app-shell", bodyContainer: "never" } });
});

test("the body container rule", () => {
  const always = strip(generateTesselaneCss({ responsive: { bodyContainer: "always" } }, []));
  assert.equal(always, ":where(body) {\n  container-type: inline-size;\n  container-name: body;\n}\n");
  assert.match(strip(generateTesselaneCss({ responsive: { bodyContainer: "always", container: "page" } }, [])),
    /container-name: page;/);
  // Without SP:PC pairs ("auto") and with "never" the body is untouched.
  assert.doesNotMatch(generateTesselaneCss(undefined, ["p-4", "md:text-red-500"]), /body/);
  assert.doesNotMatch(generateTesselaneCss({ responsive: { bodyContainer: "never" } }, ["p-4"]), /body/);
});

test("condition order", () => {
  assert.deepEqual([...conditionNames], ["hover", "focus", "md", "pc", "dark"]);
  // Existing variants keep their relative order.
  const masks = [[], ["hover"], ["focus"], ["hover", "focus"], ["md"], ["md", "hover"], ["dark"], ["dark", "hover"], ["dark", "md"]]
    .map((variants) => variantMask(variants));
  assert.deepEqual(masks, [...masks].sort((left, right) => left - right));
  // The PC side comes after md and before dark.
  assert.ok(variantMask(["md"]) < variantMask([], true));
  assert.ok(variantMask(["md", "hover", "focus"]) < variantMask([], true));
  assert.ok(variantMask([], true) < variantMask(["dark"]));
  assert.ok(variantMask(["hover"], true) < variantMask(["dark"]));
});

// --- Phase 2: SP:PC pairs -------------------------------------------------

const resolvePair = (token, resolve = defaultUtilityResolver) => {
  const utility = resolve(token);
  if (!utility) return;
  const declarations = (item) => item.staticDeclarations ?? item.declarations;
  return { sp: declarations(utility), pc: utility.responsive && declarations(utility.responsive), utility };
};

test("splits variants and values; colons inside brackets do not separate", () => {
  assert.deepEqual(splitResponsiveToken("p-2:4"), { variants: [], values: ["p-2", "4"] });
  assert.deepEqual(splitResponsiveToken("hover:bg-red-500:blue-500"), { variants: ["hover"], values: ["bg-red-500", "blue-500"] });
  assert.deepEqual(splitResponsiveToken("dark:hover:text-blue-400"), { variants: ["dark", "hover"], values: ["text-blue-400"] });
  assert.deepEqual(splitResponsiveToken("text-[length:16px]:[length:24px]"), { variants: [], values: ["text-[length:16px]", "[length:24px]"] });
  assert.deepEqual(splitResponsiveToken("bg-[color:var(--a)]:(color:--b)"), { variants: [], values: ["bg-[color:var(--a)]", "(color:--b)"] });
  assert.deepEqual(splitResponsiveToken("hover"), { variants: [], values: ["hover"] });
  assert.equal(splitResponsiveToken("p-2:"), undefined);
  assert.equal(splitResponsiveToken("p-[2:4"), undefined);
});

test("every utility family switches with SP:PC", () => {
  for (const [token, sp, pc] of [
    ["p-2:4", { padding: "0.625cqi" }, { padding: "1.25cqi" }],
    ["px-2:4", { "padding-inline": "0.625cqi" }, { "padding-inline": "1.25cqi" }],
    ["m-2:8", { margin: "0.625cqi" }, { margin: "2.5cqi" }],
    ["gap-2:6", { gap: "0.625cqi" }, { gap: "1.875cqi" }],
    ["gap-x-1:px", { "column-gap": "0.3125cqi" }, { "column-gap": "1px" }],
    ["text-sm:xl", { "font-size": "1.09375cqi", "line-height": "calc(1.25 / 0.875)" }, { "font-size": "1.5625cqi", "line-height": "calc(1.75 / 1.25)" }],
    ["text-xl/7:2xl", { "font-size": "1.5625cqi", "line-height": "1.75rem" }, { "font-size": "1.875cqi", "line-height": "calc(2 / 1.5)" }],
    ["font-normal:bold", { "font-weight": "400" }, { "font-weight": "700" }],
    ["leading-5:8", { "line-height": "1.25rem" }, { "line-height": "2rem" }],
    ["tracking-tight:wide", { "letter-spacing": "-0.025em" }, { "letter-spacing": "0.025em" }],
    ["text-red-500:blue-500", { color: "var(--color-red-500)" }, { color: "var(--color-blue-500)" }],
    ["bg-white:black", { "background-color": "var(--color-white)" }, { "background-color": "var(--color-black)" }],
    ["bg-red-500/50:blue-500", { "background-color": "color-mix(in oklab, var(--color-red-500) 50%, transparent)" }, { "background-color": "var(--color-blue-500)" }],
    ["border-gray-300:red-500", { "border-color": "var(--color-gray-300)" }, { "border-color": "var(--color-red-500)" }],
    ["border-t-gray-300:red-500", { "border-top-color": "var(--color-gray-300)" }, { "border-top-color": "var(--color-red-500)" }],
    ["rounded-sm:lg", { "border-radius": "0.25rem" }, { "border-radius": "0.5rem" }],
    ["rounded:lg", { "border-radius": "0.25rem" }, { "border-radius": "0.5rem" }],
    ["rounded-tl-sm:xl", { "border-top-left-radius": "0.25rem" }, { "border-top-left-radius": "0.75rem" }],
    ["border-1:2", { "border-style": "solid", "border-width": "1px" }, { "border-style": "solid", "border-width": "2px" }],
    ["border:2", { "border-style": "solid", "border-width": "1px" }, { "border-style": "solid", "border-width": "2px" }],
    ["border-x-2:4", { "border-inline-style": "solid", "border-inline-width": "2px" }, { "border-inline-style": "solid", "border-inline-width": "4px" }],
    ["border-solid:dashed", { "border-style": "solid" }, { "border-style": "dashed" }],
    ["opacity-50:100", { opacity: "0.5" }, { opacity: "1" }],
  ]) {
    const result = resolvePair(token);
    assert.deepEqual(result?.sp, sp, token);
    assert.deepEqual(result?.pc, pc, token);
    assert.equal(result.utility.responsive.token, token, "both sides keep the written token");
  }
  for (const [token, sp, pc] of [
    ["shadow-sm:xl", "0 1px 3px 0", "0 20px 25px -5px"],
    ["shadow:xl", "0 1px 3px 0", "0 20px 25px -5px"],
  ]) {
    const result = resolvePair(token);
    assert.ok(result.sp["--tsl-shadow"].startsWith(sp), token);
    assert.ok(result.pc["--tsl-shadow"].startsWith(pc), token);
    assert.equal(result.pc["box-shadow"], result.sp["box-shadow"]);
  }
  assert.match(resolvePair("ring-2:4").pc["--tsl-ring-shadow"], /0 0 0 4px/);
  assert.match(resolvePair("inset-shadow-xs:sm").pc["--tsl-inset-shadow"], /inset 0 2px 4px/);
  assert.match(resolvePair("shadow-red-500:blue-500").pc["--tsl-shadow-color"], /blue-500/);
});

test("signs follow one rule", () => {
  // The sign on the SP side applies to both sides.
  assert.deepEqual(Object.values(resolvePair("-m-2:4").pc), ["-1.25cqi"]);
  assert.deepEqual(Object.values(resolvePair("-m-2:4").sp), ["-0.625cqi"]);
  assert.deepEqual(Object.values(resolvePair("-mx-[1rem]:[2rem]").pc), ["calc(2rem * -1)"]);
  // A sign on the PC value makes only the PC side negative.
  assert.deepEqual(Object.values(resolvePair("m-2:-4").sp), ["0.625cqi"]);
  assert.deepEqual(Object.values(resolvePair("m-2:-4").pc), ["-1.25cqi"]);
  assert.deepEqual(Object.values(resolvePair("m-2:-[4px]").pc), ["calc(4px * -1)"]);
  assert.deepEqual(Object.values(resolvePair("tracking-wide:-wide").pc), ["-0.025em"]);
  assert.throws(() => defaultUtilityResolver("-m-2:-4"), /already negative/);
  // Families without negatives reject a negative PC value.
  assert.throws(() => defaultUtilityResolver("p-2:-4"), /not valid for p-2/);
});

test("arbitrary values keep their units on both sides", () => {
  for (const [token, sp, pc] of [
    ["p-[8px]:[16px]", "8px", "16px"],
    ["m-[1rem]:[2rem]", "1rem", "2rem"],
    ["gap-[2cqi]:[4cqi]", "2cqi", "4cqi"],
    ["text-[16px]:[24px]", "16px", "24px"],
    ["text-[length:16px]:[length:24px]", "16px", "24px"],
    ["p-[calc(1rem_+_2px)]:[24px]", "calc(1rem + 2px)", "24px"],
    ["p-2:[20px]", "0.625cqi", "20px"],
    ["p-[20px]:4", "20px", "1.25cqi"],
    ["p-(--sp):(--pc)", "var(--sp)", "var(--pc)"],
    ["text-[16px]:(length:--pc)", "16px", "var(--pc)"],
    // A PC reading of the SP family wins over other readings.
    ["text-[16px]:[var(--x)]", "16px", "var(--x)"],
  ]) {
    const result = resolvePair(token);
    assert.equal(Object.values(result.sp)[0], sp, token);
    assert.equal(Object.values(result.pc)[0], pc, token);
  }
  // Validation is not relaxed for either side.
  for (const token of ["p-[8px]:[1px;color:red]", "p-[8px]:[url(x)]", "text-[16px]:[calc(1px*2px)]", "p-2:[-4px]"]) {
    assert.throws(() => defaultUtilityResolver(token), /not valid/, token);
  }
});

test("state variants combine with pairs", () => {
  const order = (token) => [defaultUtilityResolver(token).variantOrder, defaultUtilityResolver(token).responsive.variantOrder];
  assert.deepEqual(order("hover:bg-red-500:blue-500"), [variantMask(["hover"]), variantMask(["hover"], true)]);
  assert.deepEqual(order("dark:text-white:gray-300"), [variantMask(["dark"]), variantMask(["dark"], true)]);
  assert.deepEqual(order("focus:hover:ring-1:2"), [variantMask(["hover", "focus"]), variantMask(["hover", "focus"], true)]);
  assert.deepEqual(defaultUtilityResolver("dark:hover:text-white:gray-300").responsive.variants, ["dark", "hover"]);
});

test("diagnoses ambiguous or invalid pairs instead of converting them", () => {
  for (const [token, message] of [
    ["p-2:4:6", /more than two values/],
    ["md:text-sm:xl", /combines md: \(viewport width\) with an SP:PC pair/],
    ["hover:hover:bg-red-500:blue-500", /repeats a variant/],
    ["hover:p-2:4", /uses hover, which p-2 does not support/],
    ["text-xl:red-500", /different utility \(color:text instead of font-size\)/],
    ["text-red-500:xl", /different utility \(font-size instead of color:text\)/],
    ["border-2:red-500", /different utility \(color:border instead of border-width\)/],
    ["border-2:dashed", /different utility \(border-style instead of border-width\)/],
    ["shadow-sm:red-500", /different utility/],
    ["p-2:red", /PC value "red" that is not valid for p-2/],
    ["font-normal:huge", /not valid/],
    ["ring-inset:2", /cannot switch ring-inset/],
  ]) {
    assert.throws(() => defaultUtilityResolver(token), message, token);
  }
  // Diagnostics carry the template line.
  assert.throws(() => compileTesselaneTemplate('Section[]\n  Detail[p-2:red] "A"'), /TESSELANE DOM: line 2: the responsive class "p-2:red"/);
  assert.throws(() => generateTesselaneCss(undefined, ["p-2:red"]), /the responsive class "p-2:red"/);
});

test("other classes with colons stay classes", () => {
  for (const token of ["demo/spacing:card", "foo:bar", "a:b:c", "hover:foo:bar", "p-2:", "unknown-2:4"]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }
  // `p-4:4` repeats the SP side: no PC rule.
  assert.equal(defaultUtilityResolver("p-4:4").responsive, undefined);
  // A css.rules class with the pair's name keeps its rule.
  const css = generateTesselaneCss({ rules: { "p-2:4": { padding: "3px" } } }, ["p-2:4"]);
  assert.match(css, /\.p-2\\:4 \{\n {2}padding: 3px;\n\}/);
  assert.doesNotMatch(css, /@container|0\.625cqi/);
});

test("identifiers are deterministic and independent of the responsive settings", () => {
  const id = (source, resolve) => JSON.stringify(compileTesselaneTemplate(`Detail[${source}] "A"`, { resolve }).tree)
    .match(/"data-tsl-style":"([^"]+)"/)[1];
  assert.equal(id("p-2:4 text-sm:xl"), id("text-sm:xl p-2:4 p-2:4"));
  assert.equal(id("focus:hover:bg-red-500:blue-500"), id("hover:focus:bg-red-500:blue-500"));
  assert.notEqual(id("p-2:4"), id("p-2"));
  assert.notEqual(id("p-2:4"), id("p-4:2"));
  const wide = createUtilityResolver(resolveUtilityTheme({ spacing: { referenceWidth: 1408 } }));
  assert.equal(id("p-2:4", wide), id("p-2:4"));
});

// --- Phase 3: CSS generation -------------------------------------------------

const templateCss = (source, config) => {
  const styles = new Map();
  compileTesselaneTemplate(source, { styles });
  return strip(generateTesselaneCss(config, [], { styleSets: styles.values() }));
};

test("PC rules sit in one @container block in cascade order", () => {
  const css = templateCss([
    "+[p-2:4 gap-2:6 rounded-sm:lg]",
    '  Detail[text-sm:xl md:font-bold hover:bg-red-500:blue-500 bg-white:black dark:text-white:gray-300 m-2] "A"',
  ].join("\n"));
  const at = (pattern) => css.search(pattern);
  const blocks = [
    /\.ui:where\([^)]*\) \{\n {2}--tsl-bg-color: var\(--color-white\)/,
    /@media \(hover: hover\) \{\n\.ui:where\([^)]*\):hover \{\n {2}--tsl-bg-color: var\(--color-red-500\)/,
    /@media \(width >= 48rem\) \{/,
    /@container body \(inline-size >= 64rem\) \{\n/,
    /@media \(hover: hover\) \{\n@container body \(inline-size >= 64rem\) \{\n\.ui:where\([^)]*\):hover \{\n {2}--tsl-bg-color: var\(--color-blue-500\)/,
    /@media \(prefers-color-scheme: dark\) \{\n\.ui:where\([^)]*\) \{\n {2}--tsl-text-color: var\(--color-white\)/,
    /@container body \(inline-size >= 64rem\) \{\n@media \(prefers-color-scheme: dark\) \{\n\.ui:where\([^)]*\) \{\n {2}--tsl-text-color: var\(--color-gray-300\)/,
  ].map(at);
  assert.ok(blocks.every((index) => index >= 0), JSON.stringify(blocks));
  assert.deepEqual(blocks, [...blocks].sort((left, right) => left - right), "base, hover, md, pc, pc+hover, dark, dark+pc");

  // Every plain PC rule of the page is in the one @container block.
  const pc = /@container body \(inline-size >= 64rem\) \{\n((?:(?!@)[\s\S])*?)\}\n(?=@|$)/.exec(css)[1];
  assert.match(pc, /\.util-spacing:where\([^)]*\) \{\n {2}gap: 1\.875cqi;\n {2}padding: 1\.25cqi;\n\}/);
  assert.match(pc, /\.util-radius:where\([^)]*\) \{\n {2}border-radius: 0\.5rem;\n\}/);
  assert.match(pc, /\.ui:where\([^)]*\) \{\n {2}--tsl-bg-color: var\(--color-black\);\n {2}background-color: var\(--tsl-bg-color\);\n {2}font-size: 1\.5625cqi;\n {2}line-height: calc\(1\.75 \/ 1\.25\);\n\}/);
  // (hover + PC and dark + PC are their own condition blocks.)
  assert.equal(css.match(/\}\n@container body \(inline-size >= 64rem\) \{\n\./g).length, 1);
  // The body container rule is emitted once, first.
  assert.equal(css.match(/:where\(body\)/g).length, 1);
});

test("the output does not depend on class order", () => {
  const a = templateCss('Detail[p-2:4 text-sm:xl hover:bg-red-500:blue-500 shadow-sm:xl ring-1:2] "A"');
  const b = templateCss('Detail[ring-1:2 shadow-sm:xl hover:bg-red-500:blue-500 text-sm:xl p-2:4 p-2:4] "A"');
  assert.equal(a, b);
});

test("coupled utilities and shared variables work across SP and PC", () => {
  // The size switches, leading-6 always wins (Tailwind's precedence).
  const leading = templateCss('Detail[text-sm:xl leading-6] "A"');
  assert.match(leading, /\{\n {2}font-size: 1\.09375cqi;\n {2}--tsl-leading: 1\.5rem;\n {2}line-height: 1\.5rem;\n\}/);
  assert.match(leading, /@container body \(inline-size >= 64rem\) \{\n\.ui:where\([^)]*\) \{\n {2}font-size: 1\.5625cqi;\n {2}line-height: var\(--tsl-leading, calc\(1\.75 \/ 1\.25\)\);/);
  // A width pair with a style elsewhere shares the style variable.
  const border = templateCss('Detail[border-1:2 border-dashed] "A"');
  assert.match(border, /\{\n {2}border-width: 1px;\n {2}--tsl-border-style: dashed;\n {2}border-style: dashed;\n\}/);
  assert.match(border, /@container body \(inline-size >= 64rem\) \{\n\.ui:where\([^)]*\) \{\n {2}border-style: var\(--tsl-border-style, solid\);\n {2}border-width: 2px;/);
  // Shadow layers: the PC side replaces only its layer; the ring stays.
  const shadow = templateCss('Detail[shadow-sm:xl ring-2 ring-red-500:blue-500] "A"');
  assert.match(shadow, /@container body \(inline-size >= 64rem\) \{\n\.ui:where\([^)]*\) \{\n {2}--tsl-shadow: 0 20px 25px -5px[^\n]*\n {2}--tsl-ring-color: var\(--color-blue-500\);\n {2}box-shadow:/);
  assert.doesNotMatch(shadow.slice(shadow.indexOf("@container")), /--tsl-ring-shadow:/);
  assert.match(shadow, /@property --tsl-shadow \{/);
  // The composed box-shadow declaration is shared by the style sets of one
  // condition.
  const shared = templateCss('+[]\n  Detail[shadow-sm:xl] "A"\n  Detail[shadow-xs:lg] "B"');
  const pc = shared.slice(shared.indexOf("@container"));
  assert.equal(pc.match(/box-shadow:/g).length, 1);
  assert.match(pc, /\.ui:where\(\[data-tsl-style="[^"]+"\], \[data-tsl-style="[^"]+"\]\) \{\n {2}box-shadow:/);
});

test("settings change the query, not the identifiers", () => {
  const source = 'Detail[p-2:4] "A"';
  const css = templateCss(source, { responsive: { container: "page", pc: "1200px", bodyContainer: "never" } });
  assert.match(css, /@container page \(inline-size >= 1200px\) \{/);
  assert.doesNotMatch(css, /:where\(body\)/);
  assert.match(templateCss(source, { responsive: { container: "page" } }), /:where\(body\) \{\n {2}container-type: inline-size;\n {2}container-name: page;\n\}/);
  const id = (text) => /data-tsl-style="([^"]+)"/.exec(text)?.[1];
  assert.equal(id(templateCss(source)), id(templateCss(source, { responsive: { pc: "80rem" } })));
});

test("JSX classes keep one rule per class", () => {
  const css = strip(generateTesselaneCss(undefined, ["p-2:4", "m-2:8", "hover:bg-red-500:blue-500", "text-[16px]:[24px]"]));
  assert.match(css, /^:where\(body\)/);
  assert.match(css, /\.p-2\\:4 \{\n {2}padding: 0\.625cqi;\n\}/);
  assert.match(css, /\.text-\\\[16px\\\]\\:\\\[24px\\\] \{\n {2}font-size: 16px;\n\}/);
  assert.match(css, /@container body \(inline-size >= 64rem\) \{\n\.m-2\\:8 \{\n {2}margin: 2\.5cqi;\n\}\n\.p-2\\:4 \{\n {2}padding: 1\.25cqi;\n\}\n\.text-\\\[16px\\\]\\:\\\[24px\\\] \{\n {2}font-size: 24px;\n\}\n\}/);
  assert.match(css, /@container body \(inline-size >= 64rem\) \{\n@media \(hover: hover\) \{\n\.hover\\:bg-red-500\\:blue-500:hover \{/);
  // Templates and JSX together still emit one body rule.
  const styles = new Map();
  compileTesselaneTemplate('Detail[p-2:4] "A"', { styles });
  assert.equal(generateTesselaneCss(undefined, ["m-2:8"], { styleSets: styles.values() }).match(/:where\(body\)/g).length, 1);
});

test("templates accept arbitrary values on both sides of a pair", () => {
  const css = templateCss('+[p-[8px]:[16px] gap-[2cqi]:[4cqi] m-2:[20px]]\n  Detail[text-[length:16px]:[length:24px] p-[calc(1rem_+_2px)]:[24px]] "A"');
  assert.match(css, /\{\n {2}gap: 2cqi;\n {2}margin: 0\.625cqi;\n {2}padding: 8px;\n\}/);
  assert.match(css, /@container body \(inline-size >= 64rem\) \{[\s\S]*gap: 4cqi;\n {2}margin: 20px;\n {2}padding: 16px;/);
  assert.match(css, /font-size: 24px;/);
  assert.match(css, /padding: calc\(1rem \+ 2px\);/);
  for (const token of ["p-[]:[1px]", "p-[1px]:[a[b]]", "p-[1px]:[2px]x"]) {
    assert.throws(() => compileTesselaneTemplate(`Detail[${token}] "A"`), /Invalid attribute or class token/, token);
  }
});

// --- Phase 4: integration -------------------------------------------------------

test("SSG and SSR share the pair output and the configured condition", async (t) => {
  const { createTesselaneProject, inProject, removeTesselaneProject } = await import("./helpers/project-fixture.mjs");
  const { buildStaticSite } = await import("../packages/tesselane/dist/build/index.js");
  const { loadTesselaneConfig } = await import("../packages/tesselane/dist/core/config.js");
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const page = [
    'import { tesselane } from "@tesselane/react/dom";',
    "export default function Page() {",
    "  return tesselane`",
    "    Section[]",
    '      Detail[p-2:4 text-sm:xl hover:bg-red-500:blue-500] "Pair"',
    "  `;",
    "}",
  ].join("\n");
  const config = (responsive) => [
    'import { defineTesselaneConfig } from "tesselane/config";',
    'import react from "@tesselane/react";',
    `export default defineTesselaneConfig({ integrations: [react()], css: { responsive: ${responsive} } });`,
  ].join("\n");
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/live.tsx": page,
    "src/routes/live.server.ts": 'export const render = "server";',
    "src/routes/jsx.tsx": 'export default function Jsx() { return <p className="m-2:8 p-[8px]:[16px]">JSX</p>; }',
  }, { config: config('{ container: "page", pc: "1200px" }') });
  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);
  const ssg = await readFile(join(root, "dist/index.html"), "utf8");
  const { handler } = await import(pathToFileURL(join(root, "dist/server/entry.mjs")).href);
  const ssr = await (await handler(new Request("http://tesselane.local/live"))).text();
  const detail = /<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail util-spacing" data-tsl-style="(s[a-z0-9]+)">/;
  const id = detail.exec(ssg)?.[1];
  assert.ok(id, ssg);
  assert.equal(detail.exec(ssr)?.[1], id);
  assert.doesNotMatch(ssg, /p-2:4/);

  const asset = /href="(\/assets\/[^"]+\.css)"/.exec(ssg)[1];
  const css = (await readFile(join(root, "dist", asset), "utf8")).replace(/\s+/g, "");
  assert.equal(css.match(/:where\(body\)\{/g).length, 1);
  assert.match(css, /:where\(body\)\{(?:container:page\/inline-size|container-type:inline-size;container-name:page)\}/);
  assert.match(css, new RegExp(`@containerpage\\(inline-size>=1200px\\)\\{[^@]*\\.util-spacing:where\\(\\[data-tsl-style=${id}\\]\\)\\{padding:1\\.25cqi\\}`));
  // JSX classes keep one rule per class, escaped.
  assert.match(css, /\.m-2\\:8\{margin:\.625cqi\}/);
  assert.match(css, /\.p-\\\[8px\\\]\\:\\\[16px\\\]\{padding:16px\}/);

  // css.responsive is validated when the config is loaded.
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(root, "tesselane.config.ts"), config('{ pc: "wide" }'));
  await assert.rejects(inProject(root, () => loadTesselaneConfig(root)), /css\.responsive\.pc must be a positive length/);
});
