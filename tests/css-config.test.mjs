import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { loadTesselaneConfig } from "../packages/tesselane/dist/core/config.js";
import { createCssContext, generateTesselaneCss, validateTesselaneCssConfig } from "../packages/tesselane/dist/core/css.js";
import {
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultUtilityResolver,
  parseUtility,
  parseUtilityCandidates,
  resolveUtilityTheme,
} from "../packages/tesselane/dist/core/css/index.js";
import {
  createTesselaneProject, inProject, removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

const resolverFor = (utilities) => createUtilityResolver(resolveUtilityTheme(utilities));
const declaration = (resolve, token) => resolve(token)?.declarations;

test("the default scale is unchanged", () => {
  for (const [token, value] of [
    ["p-1", "0.3125cqi"], ["p-4", "1.25cqi"], ["p-0.1", "0.03125cqi"],
    ["p-0.0001", "0.00003125cqi"], ["-m-4", "-1.25cqi"], ["p-1000000", "312500cqi"],
  ]) {
    assert.equal(Object.values(declaration(defaultUtilityResolver, token))[0], value, token);
  }
});

test("spacing follows the configured column width and step", () => {
  const wide = resolverFor({ spacing: { referenceWidth: 1408 } });

  // 4px × 100 / 1408 = 0.284090...cqi; at 1408px that is 4.0000px.
  assert.deepEqual(declaration(wide, "p-1"), { padding: "0.284091cqi" });
  assert.deepEqual(declaration(wide, "p-4"), { padding: "1.136364cqi" });
  assert.deepEqual(declaration(wide, "-mx-2"), { "margin-inline": "-0.568182cqi" });
  assert.ok(Math.abs(1.136364 * 14.08 - 16) < 0.001);

  const step = resolverFor({ spacing: { baseStep: 8 } });
  assert.deepEqual(declaration(step, "p-1"), { padding: "0.625cqi" });

  const half = resolverFor({ spacing: { referenceWidth: 640, baseStep: 2.5 } });
  assert.deepEqual(declaration(half, "p-2"), { padding: "0.78125cqi" });

  // Arbitrary values and keywords are not scaled.
  assert.deepEqual(declaration(wide, "p-[16px]"), { padding: "16px" });
  assert.deepEqual(declaration(wide, "m-auto"), { margin: "auto" });
  assert.deepEqual(declaration(wide, "p-px"), { padding: "1px" });
});

test("radius and color tokens can be overridden and extended", () => {
  const resolve = resolverFor({
    radius: { lg: "0.625rem", card: "12px 4px", DEFAULT: "2px" },
    colors: { brand: "oklch(60% 0.2 250)", "red-500": "#f00" },
  });

  assert.deepEqual(declaration(resolve, "rounded-lg"), { "border-radius": "0.625rem" });
  assert.deepEqual(declaration(resolve, "rounded-card"), { "border-radius": "12px 4px" });
  assert.deepEqual(declaration(resolve, "rounded"), { "border-radius": "2px" });
  assert.deepEqual(declaration(resolve, "rounded-tl-xl"), { "border-top-left-radius": "0.75rem" });
  assert.deepEqual(declaration(resolve, "text-brand"), { color: "var(--color-brand)" });
  assert.deepEqual(declaration(resolve, "bg-brand/50"), {
    "background-color": "color-mix(in oklab, var(--color-brand) 50%, transparent)",
  });
  assert.equal(defaultUtilityResolver("rounded-card"), undefined);
  assert.equal(defaultUtilityResolver("text-brand"), undefined);

  const theme = resolveUtilityTheme({ colors: { brand: "oklch(60% 0.2 250)", "red-500": "#f00" } });
  const styles = new Map();
  compileTesselaneTemplate('Detail[text-brand bg-red-500] "A"', {
    styles,
    resolve: createUtilityResolver(theme),
  });
  const css = generateTesselaneCss(undefined, [], { styleSets: styles.values(), theme });

  assert.match(css, /--color-brand: oklch\(60% 0\.2 250\);/);
  assert.match(css, /--color-red-500: #f00;/);
  // Only overridden or custom colors are in use: no Tailwind notice needed.
  assert.doesNotMatch(css, /Tailwind Labs/);
});

test("typography and effect tokens can be overridden and extended", () => {
  const resolve = resolverFor({
    spacing: { referenceWidth: 1280, baseStep: 4 },
    fontSize: { referenceWidth: 1440, xl: 20, "2xl": 24, hero: { size: 56, lineHeight: "1.1" } },
    fontWeight: { bold: 700, heavy: "850" },
    letterSpacing: { wide: "0.03em", loose: "0.2em" },
    lineHeight: { cozy: 1.4 },
    shadow: { card: "0 2px 8px rgb(0 0 0 / 0.12)", DEFAULT: "0 1px 2px #000" },
    insetShadow: { well: "0 1px 2px red, inset 0 0 1px blue" },
  });
  const value = (token) => {
    const utility = resolve(token);
    return utility && (utility.staticDeclarations ?? utility.declarations);
  };

  // fontSize.referenceWidth is separate from spacing.referenceWidth.
  assert.deepEqual(value("text-xl"), { "font-size": "1.388889cqi", "line-height": "calc(1.75 / 1.25)" });
  assert.deepEqual(value("p-4"), { padding: "1.25cqi" });
  // A size alone keeps the name's default line height; a new name may set one.
  assert.deepEqual(value("text-2xl"), { "font-size": "1.666667cqi", "line-height": "calc(2 / 1.5)" });
  assert.deepEqual(value("text-hero"), { "font-size": "3.888889cqi", "line-height": "1.1" });
  assert.deepEqual(value("text-hero/cozy"), { "font-size": "3.888889cqi", "line-height": "1.4" });
  assert.deepEqual(value("text-sm"), { "font-size": "0.972222cqi", "line-height": "calc(1.25 / 0.875)" });
  assert.deepEqual(value("leading-cozy"), { "line-height": "1.4" });
  assert.deepEqual(value("font-heavy"), { "font-weight": "850" });
  assert.deepEqual(value("font-thin"), { "font-weight": "100" });
  assert.deepEqual(value("tracking-wide"), { "letter-spacing": "0.03em" });
  assert.deepEqual(value("-tracking-loose"), { "letter-spacing": "-0.2em" });
  assert.equal(value("shadow-card")["--tsl-shadow"], "0 2px 8px var(--tsl-shadow-color, rgb(0 0 0 / 0.12))");
  assert.equal(value("shadow")["--tsl-shadow"], "0 1px 2px var(--tsl-shadow-color, #000)");
  assert.equal(value("inset-shadow-well")["--tsl-inset-shadow"],
    "inset 0 1px 2px var(--tsl-inset-shadow-color, red), inset 0 0 1px var(--tsl-inset-shadow-color, blue)");
  // Without fontSize.referenceWidth, font sizes follow the spacing width.
  assert.deepEqual(declaration(resolverFor({ spacing: { referenceWidth: 640 } }), "text-base")["font-size"], "2.5cqi");
  assert.equal(defaultUtilityResolver("text-hero"), undefined);
  assert.equal(defaultUtilityResolver("shadow-card"), undefined);
});

test("css.rules keep classes that later utility families also define", () => {
  const config = { rules: { "text-xl": { fontSize: "30px" }, "shadow-md": { boxShadow: "none" }, "gap-4": { gap: "1px" } } };
  const styles = new Map();
  const { tree } = compileTesselaneTemplate('Detail[text-xl shadow-md gap-4 font-bold] "A"', {
    styles,
    resolve: createCssContext(config).resolve,
  });
  const detail = tree.children[0].children[0].children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual(detail.classes, ["ui", "ui-detail", "text-xl", "shadow-md", "gap-4"]);
  const css = generateTesselaneCss(config, ["text-xl", "shadow-md"], { styleSets: styles.values() });
  assert.match(css, /\.text-xl \{\n {2}font-size: 30px;\n\}/);
  assert.match(css, /font-weight: 700;/);
  assert.doesNotMatch(css, /1\.5625cqi|--tsl-shadow:/);
  // The original families still report a conflict, as before.
  assert.throws(() => generateTesselaneCss({ rules: { "p-4": { padding: "1px" } } }, ["p-4"]), /conflicts with the used standard utility "p-4"/);
  assert.throws(() => generateTesselaneCss({ rules: { "text-red-500": { color: "red" } } }, ["text-red-500"]), /conflicts/);
});

test("identifiers do not depend on configured values", () => {
  const source = 'Detail[p-4 rounded-lg text-red-500] "A"';
  const id = (utilities) => JSON.stringify(
    compileTesselaneTemplate(source, { resolve: resolverFor(utilities) }).tree
  ).match(/"data-tsl-style":"([^"]+)"/)[1];

  assert.equal(id(undefined), id({ spacing: { referenceWidth: 1408 } }));
  assert.equal(id(undefined), id({ radius: { lg: "1rem" }, colors: { "red-500": "#f00" } }));

  const typography = 'Detail[text-xl font-bold tracking-wide shadow-md gap-4] "A"';
  const typographyId = (utilities) => JSON.stringify(
    compileTesselaneTemplate(typography, { resolve: resolverFor(utilities) }).tree
  ).match(/"data-tsl-style":"([^"]+)"/)[1];
  assert.equal(typographyId(undefined), typographyId({
    fontSize: { referenceWidth: 1440, xl: 22 }, fontWeight: { bold: 650 },
    letterSpacing: { wide: "0.05em" }, shadow: { md: "0 0 1px red" },
  }));
});

test("the parser is syntax only; the resolver decides validity", () => {
  assert.deepEqual(parseUtility("-mis-4"), {
    family: "spacing", token: "-mis-4", variants: [], negative: true, prefix: "m", direction: "is", value: "4",
  });
  assert.deepEqual(parseUtility("dark:hover:border-l-red-500/50"), {
    family: "color", token: "dark:hover:border-l-red-500/50", variants: ["dark", "hover"],
    target: "border", direction: "l", color: "red-500", alpha: "50",
  });
  // `text-xl/7` is read as a color first, then as a font size.
  assert.deepEqual(parseUtilityCandidates("text-xl/7").map((item) => item.family), ["color", "font-size"]);
  assert.deepEqual(parseUtilityCandidates("border-2").map((item) => item.family), ["color", "border-width"]);
  assert.equal(parseUtility("p-nonsense").family, "spacing");
  assert.equal(defaultUtilityResolver("p-nonsense"), undefined);
  assert.equal(parseUtility("gap-4").family, "gap");
  assert.equal(parseUtility("columns-2"), undefined);
});

test("validates css.utilities", () => {
  for (const [utilities, message] of [
    [[], /css\.utilities must be an object/],
    [{ preset: {} }, /unknown option "preset"/],
    [{ spacing: { referenceWidth: 0 } }, /referenceWidth must be an integer/],
    [{ spacing: { referenceWidth: 1280.5 } }, /referenceWidth must be an integer/],
    [{ spacing: { baseStep: -1 } }, /baseStep must be a positive number/],
    [{ spacing: { baseStep: 0.123456 } }, /baseStep must be a positive number/],
    [{ spacing: { gap: 4 } }, /spacing has an unknown option "gap"/],
    [{ radius: { tl: "1px" } }, /radius\["tl"\] must use a lowercase name/],
    [{ radius: { Big: "1px" } }, /radius\["Big"\] must use a lowercase name/],
    [{ radius: { card: "url(x)" } }, /radius\["card"\] must be a radius value/],
    [{ radius: { card: "1px; color: red" } }, /radius\["card"\] must be a radius value/],
    [{ colors: { transparent: "#000" } }, /colors\["transparent"\] must use a lowercase name/],
    [{ colors: { brand: "url(x)" } }, /colors\["brand"\] must be a single CSS color value/],
    [{ colors: { brand: "red; x: y" } }, /colors\["brand"\] must be a single CSS color value/],
    [{ fontSize: [] }, /fontSize must be an object/],
    [{ fontSize: { referenceWidth: 0 } }, /fontSize\.referenceWidth must be an integer/],
    [{ fontSize: { xl: 0 } }, /fontSize\["xl"\] must be a px number/],
    [{ fontSize: { xl: "20px" } }, /fontSize\["xl"\] must be a px number/],
    [{ fontSize: { xl: 20.123456 } }, /fontSize\["xl"\] must be a px number/],
    [{ fontSize: { xl: { size: 20, leading: 1 } } }, /fontSize\["xl"\] has an unknown option "leading"/],
    [{ fontSize: { xl: { size: 20, lineHeight: "red" } } }, /fontSize\["xl"\]\.lineHeight must be a line height/],
    [{ fontSize: { "red-500": 20 } }, /fontSize\["red-500"\] is also a color name/],
    [{ colors: { brand: "#000" }, fontSize: { brand: 20 } }, /fontSize\["brand"\] is also a color name/],
    [{ fontSize: { current: 20 } }, /fontSize\["current"\] must use a lowercase name/],
    [{ fontSize: { Big: 20 } }, /fontSize\["Big"\] must use a lowercase name/],
    [{ shadow: { "big shadow": "0 0 1px red" } }, /shadow\["big shadow"\] must use a lowercase name/],
    [{ fontWeight: { bold: 0 } }, /fontWeight\["bold"\] must be a weight from 1 to 1000/],
    [{ fontWeight: { bold: 1001 } }, /fontWeight\["bold"\] must be a weight/],
    [{ fontWeight: { bold: "bold" } }, /fontWeight\["bold"\] must be a weight/],
    [{ fontWeight: { 700: 700 } }, /fontWeight\["700"\] must use a lowercase name/],
    [{ letterSpacing: { wide: "red" } }, /letterSpacing\["wide"\] must be a letter-spacing length/],
    [{ letterSpacing: { wide: "1px; x: y" } }, /letterSpacing\["wide"\] must be a letter-spacing length/],
    [{ lineHeight: { 6: "1.5" } }, /lineHeight\["6"\] must use a lowercase name/],
    [{ lineHeight: { cozy: "url(x)" } }, /lineHeight\["cozy"\] must be a line height/],
    [{ shadow: { card: "url(x)" } }, /shadow\["card"\] must be a box-shadow value/],
    [{ shadow: { card: "0 0 1px red; x: y" } }, /shadow\["card"\] must be a box-shadow value/],
    [{ shadow: { none: "0 0 1px red" } }, /shadow\["none"\] must use a lowercase name/],
    [{ insetShadow: { DEFAULT: "0 0 1px red" } }, /insetShadow\["DEFAULT"\] must use a lowercase name/],
    [{ insetShadow: { well: "none" } }, /insetShadow\["well"\] must be a box-shadow value/],
  ]) {
    assert.throws(() => validateTesselaneCssConfig({ utilities }), message, JSON.stringify(utilities));
  }

  // rules are optional when utilities are configured.
  validateTesselaneCssConfig({ utilities: { spacing: { referenceWidth: 1408 } } });
  validateTesselaneCssConfig({
    utilities: {
      spacing: { referenceWidth: 1280, baseStep: 4 },
      fontSize: { referenceWidth: 1280, xl: 20, "2xl": 24 },
      fontWeight: { bold: 700 },
      letterSpacing: { wide: "0.025em" },
      shadow: { card: "0 2px 8px rgb(0 0 0 / 0.12)" },
    },
  });
  validateTesselaneCssConfig({ rules: {} });
});

test("project overrides reach the generated DOM and CSS in SSG and SSR", async (t) => {
  const page = [
    'import { tesselane } from "@tesselane/react/dom";',
    "export default function Page() {",
    "  return tesselane`",
    "    Section[]",
    '      Detail[p-4 rounded-card text-brand] "Configured"',
    '      +[gap-4 p-2 data-case="effects"]',
    '        Heading2[text-hero font-bold tracking-wide border-2 border-dashed shadow-card ring-2 opacity-75] "Typography"',
    "  `;",
    "}",
  ].join("\n");
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/live.tsx": page,
    "src/routes/live.server.ts": 'export const render = "server";',
  }, {
    config: [
      'import { defineTesselaneConfig } from "tesselane/config";',
      'import react from "@tesselane/react";',
      "export default defineTesselaneConfig({",
      "  integrations: [react()],",
      "  css: {",
      "    utilities: {",
      "      spacing: { referenceWidth: 1408 },",
      '      radius: { card: "12px" },',
      '      colors: { brand: "#336699" },',
      '      fontSize: { hero: { size: 64, lineHeight: "1.1" } },',
      '      fontWeight: { bold: 650 },',
      '      shadow: { card: "0 2px 8px #000" },',
      "    },",
      "  },",
      "});",
    ].join("\n"),
  });

  t.after(() => removeTesselaneProject(root));

  assert.deepEqual((await inProject(root, () => loadTesselaneConfig(root))).css.utilities.radius, { card: "12px" });
  await inProject(root, buildStaticSite);

  const ssg = await readFile(join(root, "dist/index.html"), "utf8");
  const { handler } = await import(pathToFileURL(join(root, "dist/server/entry.mjs")).href);
  const ssr = await (await handler(new Request("http://tesselane.local/live"))).text();
  const detail = /<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail util-spacing util-radius" data-tsl-style="(s[a-z0-9]+)">/;
  const id = detail.exec(ssg)?.[1];

  assert.ok(id, ssg);
  assert.equal(detail.exec(ssr)?.[1], id);

  const asset = /href="(\/assets\/[^"]+\.css)"/.exec(ssg)[1];
  const css = (await readFile(join(root, "dist", asset), "utf8")).replace(/\s+/g, "");

  assert.ok(css.includes(`.util-spacing:where([data-tsl-style=${id}]){padding:1.13636cqi}`) ||
    css.includes(`.util-spacing:where([data-tsl-style=${id}]){padding:1.136364cqi}`), css);
  assert.ok(css.includes(`.util-radius:where([data-tsl-style=${id}]){border-radius:12px}`), css);
  assert.match(css, /--color-brand:#369/);

  // Typography, borders, effects, and gap: the same identifiers in SSG and SSR.
  const heading = /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading" data-tsl-style="(s[a-z0-9]+)" id="typography" data-tsl-heading="[^"]+">/;
  const wrapper = /<div class="wrapper util-spacing" data-case="effects" data-tsl-flow="stack" data-tsl-style="(s[a-z0-9]+)">/;
  const headingId = heading.exec(ssg)?.[1];
  const wrapperId = wrapper.exec(ssg)?.[1];
  assert.ok(headingId && wrapperId, ssg);
  assert.equal(heading.exec(ssr)?.[1], headingId);
  assert.equal(wrapper.exec(ssr)?.[1], wrapperId);
  const headingRule = new RegExp(`\\.ui:where\\(\\[data-tsl-style=${headingId}\\]\\)\\{([^}]*)\\}`).exec(css)?.[1];
  assert.ok(headingRule, css);
  // 64px at the 1408px reference width (the minifier may round to 5 digits).
  assert.match(headingRule, /font-size:4\.5454[56]{1,2}cqi/);
  for (const declaration of [
    "line-height:1.1", "font-weight:650", "letter-spacing:.025em",
    "border-style:dashed", "border-width:2px", "--tsl-shadow:02px8pxvar(--tsl-shadow-color,#000)",
    "--tsl-ring-shadow:var(--tsl-ring-inset,)0002pxvar(--tsl-ring-color,currentcolor)",
    "box-shadow:var(--tsl-inset-shadow),var(--tsl-inset-ring-shadow),var(--tsl-ring-shadow),var(--tsl-shadow)",
    "opacity:.75",
  ]) {
    assert.ok(headingRule.includes(declaration), `${declaration} in ${headingRule}`);
  }
  assert.ok(css.includes(`.util-spacing:where([data-tsl-style=${wrapperId}]){gap:`), css);
  assert.match(css, /@property--tsl-shadow\{syntax:"\*";inherits:false;initial-value:00#0000\}/);

  const js = (await Promise.all((await readdir(join(root, "dist/assets")))
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFile(join(root, "dist/assets", file), "utf8")))).join("");
  assert.ok(js.includes(id));
});
