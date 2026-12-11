// Compares the TESSELANE DOM output with a previous build: HTML size, CSS
// size, and server render time for the same templates.
//
//   node scripts/measure-tesselane-output.mjs --legacy=<checkout with dist>
//   node scripts/measure-tesselane-output.mjs --base=<checkout with dist>
//
// --legacy compares with the pre-aggregation output (one class per utility).
// --base compares the aggregated output with another aggregated build (for
// example the commit before a utility family was added). The checkouts must
// be built (`pnpm run build`). Without either only the current numbers are
// printed, plus a comparison of the utility-family scenarios with
// one-class-per-utility CSS and with Tailwind CSS's own output.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

import { renderToStaticMarkup, renderToString as renderCurrent } from "react-dom/server";
import { renderTesselaneTree, tesselane } from "@tesselane/react/dom";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css-aggregate.js";
import { createUtilityResolver } from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { tailwindCss } from "../tests/helpers/tailwind-reference.mjs";

const legacyRoot = process.argv.find((arg) => arg.startsWith("--legacy="))?.slice(9);
const baseRoot = process.argv.find((arg) => arg.startsWith("--base="))?.slice(7);
const template = (source) => Object.assign([source], { raw: [source] });

const scenarios = {
  example: [
    'Section[demo/spacing:card maxWidth="1280" data-tesselane-dom="example"]',
    "  +[s/c]",
    '    Heading2[demo-heading] "TESSELANE DOM"',
    '    Detail[p-[16px] rounded-lg text-mauve-500/[0.37] bg-[#123456]/50 border-s-mist-500] "通常のTSXと共存するインデント構文"',
  ].join("\n"),
  page: [
    'Section[maxWidth="1280"]',
    "  Layout1[]",
    '    "1 2",',
    "    R1[p-4]",
    "      +[s/c]",
    '        Heading2[p-1 m-1 text-gray-900 rounded-lg] "見出し"',
    '        Detail[p-2 text-gray-700] "本文テキスト"',
    '        Detail[p-2 text-gray-700] "本文テキスト"',
    "    R2[p-4 bg-gray-50]",
    "      -[]",
    '        Media[rounded-xl] src="/a.webp" alt="写真"',
    '        Button[px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white] "送信"',
  ].join("\n"),
  repeated: [
    "+[]",
    ...Array.from({ length: 200 }, () =>
      '  Detail[p-4 mx-2 rounded-lg text-gray-700 bg-white] "Item"'),
  ].join("\n"),
  unique: [
    "+[]",
    ...Array.from({ length: 200 }, (_, index) =>
      `  Detail[p-${index + 1} m-${index % 7} rounded-[${index}px] text-[#${(index * 4093).toString(16).padStart(6, "0").slice(0, 6)}]] "Item"`),
  ].join("\n"),
};

/** Scenarios that use the typography, border, effect, and gap families. */
const familyScenarios = {
  gradientLinear: [
    "+[bg-linear-to-r/oklch from-indigo-500 from-10% via-purple-500 via-40% to-pink-500 to-90%]",
    '  Detail[whitespace-nowrap:normal] "Linear"',
  ].join("\n"),
  gradientRadialConic: [
    "+[bg-radial-[circle_at_25%_25%] from-blue-500 to-white]",
    '  Detail[bg-conic-45/longer from-purple-500 via-pink-500 to-purple-500] "Radial and conic"',
  ].join("\n"),
  gradientsRepeated: [
    "+[]",
    ...Array.from({ length: 200 }, () =>
      '  Detail[bg-linear-to-r from-blue-500 via-indigo-500 to-purple-500] "Repeated"'),
  ].join("\n"),
  gradientsUnique: [
    "+[]",
    ...Array.from({ length: 200 }, (_, i) =>
      `  Detail[bg-linear-${i} from-[#${(i * 4093).toString(16).padStart(6, "0")}] to-sky-500] "Unique"`),
  ].join("\n"),
  backgroundImages: [
    '+[bg-gray-50 bg-[url(/hero_tile.webp),_url(/pattern_tile.webp)] bg-size-[cover,contain] bg-position-[left_top,right_bottom]]',
    '  Media[aspect-video object-cover bg-gray-900 bg-none] src="/a.webp"',
  ].join("\n"),
  positioning: [
    'Section[maxWidth="1280"]',
    "  Layout1[]",
    "    R1[]",
    "      -nav[relative z-10 items-center]",
    '        Media[aspect-square:video object-contain:cover object-left:right] src="/a.webp"',
    '        Detail[absolute inset-e-2:4 inset-bs-[12px] text-start:center z-50] "Caption"',
    '        Detail[absolute inset-[8px_16px_20px_24px] -inset-be-4] "Overlay"',
  ].join("\n"),
  card: [
    'Section[maxWidth="1280"]',
    "  Layout1[gap-x-8]",
    '    "1 2",',
    "    R1[p-4 gap-4]",
    "      +[gap-2]",
    '        Heading2[text-3xl/9 font-bold tracking-tight text-gray-900] "見出し"',
    '        Detail[text-base leading-7 text-gray-700] "本文テキスト"',
    '        Detail[text-sm text-gray-500 md:text-base] "補足"',
    "    R2[p-4 bg-gray-50 border border-gray-200 rounded-xl shadow-md]",
    "      -[gap-3]",
    '        Media[rounded-xl ring-1 ring-black/5] src="/a.webp" alt="写真"',
    '        Button[px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-sm hover:shadow-md focus:ring-2 focus:ring-blue-500/50 opacity-90 hover:opacity-100] "送信"',
  ].join("\n"),
  cardsRepeated: [
    "+[gap-4]",
    ...Array.from({ length: 200 }, () =>
      '  Detail[p-4 rounded-lg border border-gray-200 shadow-md hover:shadow-lg text-sm font-medium tracking-wide] "Item"'),
  ].join("\n"),
  cardsUnique: [
    "+[gap-4]",
    ...Array.from({ length: 200 }, (_, index) =>
      `  Detail[text-[${10 + index % 30}px] font-[${100 + (index * 7) % 800}] border-${index % 9} shadow-[0_${index % 13}px_${index % 17}px_#000] opacity-${index % 100} gap-${index % 11}] "Item"`),
  ].join("\n"),
};

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Median time per run; competing runs are interleaved to share noise. */
function timeAll(runs, iterations = 1500) {
  for (let index = 0; index < 100; index++) for (const run of runs) run();
  const samples = runs.map(() => []);
  for (let index = 0; index < iterations; index++) {
    runs.forEach((run, which) => {
      const start = process.hrtime.bigint();
      run();
      samples[which].push(Number(process.hrtime.bigint() - start) / 1e6);
    });
  }
  return samples.map(median);
}

const size = (text) => Buffer.byteLength(text);
const gzip = (text) => gzipSync(text, { level: 9 }).byteLength;

let legacy;
let base;

if (baseRoot) {
  const load = (path) => import(pathToFileURL(join(baseRoot, path)).href);
  base = {
    compile: (await load("packages/tesselane/dist/core/css-aggregate.js")).compileTesselaneTemplate,
    generateTesselaneCss: (await load("packages/tesselane/dist/core/css.js")).generateTesselaneCss,
    createResolver: (await load("packages/tesselane/dist/core/css/index.js")).createUtilityResolver,
  };
}

/**
 * Compile + CSS generation for one template, with a fresh resolver each run
 * (a build starts without cached tokens).
 */
const generate = (compile, generateCss, createResolver, source) => () => {
  const styles = new Map();
  compile(source, { styles, resolve: createResolver() });
  return generateCss(undefined, [], { dom: true, styleSets: styles.values() });
};

if (legacyRoot) {
  const require = createRequire(join(legacyRoot, "package.json"));
  const load = (path) => import(pathToFileURL(join(legacyRoot, path)).href);
  legacy = {
    renderToString: (await import(pathToFileURL(require.resolve("react-dom/server")).href)).renderToString,
    tesselane: (await load("packages/react/dist/dom/index.js")).tesselane,
    generateTesselaneCss: (await load("packages/tesselane/dist/core/css.js")).generateTesselaneCss,
    parse: (await load("packages/tesselane/dist/dom/index.js")).parseTesselaneDom,
  };
}

const rows = [];

for (const [name, source] of Object.entries(scenarios)) {
  const styles = new Map();
  const { tree } = compileTesselaneTemplate(source, { styles });
  const html = renderCurrent(renderTesselaneTree(tree));
  const css = generateTesselaneCss(undefined, [], { dom: true, styleSets: styles.values() });
  const strings = template(source);
  const row = {
    name,
    html: size(html),
    htmlGzip: gzip(html),
    css: size(css),
    cssGzip: gzip(css),
    styleSets: styles.size,
  };
  const legacyStrings = template(source);
  const runs = [
    () => renderCurrent(renderTesselaneTree(tree)),
    () => renderCurrent(tesselane(strings)),
    ...(legacy ? [() => legacy.renderToString(legacy.tesselane(legacyStrings))] : []),
  ];
  const iterations = name === "repeated" || name === "unique" ? 300 : 1500;
  [row.renderCompiled, row.renderRuntime, row.legacyRender] = timeAll(runs, iterations);

  if (legacy) {
    const legacyHtml = legacy.renderToString(legacy.tesselane(template(source)));
    const classes = [];
    const elements = [...legacy.parse(source).children];
    while (elements.length) {
      const element = elements.pop();
      classes.push(...element.classes);
      elements.push(...element.children);
    }
    const legacyCss = legacy.generateTesselaneCss(undefined, classes);
    Object.assign(row, {
      legacyHtml: size(legacyHtml),
      legacyHtmlGzip: gzip(legacyHtml),
      legacyCss: size(legacyCss),
      legacyCssGzip: gzip(legacyCss),
    });
  }

  rows.push(row);
}

/** Compare identical DSL with each compiler, using the shared React renderer. */
function structureMetrics(compile, source) {
  const styles = new Map();
  const { tree } = compile(source, { styles });
  const element = renderTesselaneTree(tree);
  const ssg = renderToStaticMarkup(element);
  return {
    nodes: (ssg.match(/<[a-z][^>]*>/g) ?? []).length,
    sets: styles.size,
    staticBytes: size(ssg),
    ssrBytes: size(renderCurrent(element)),
  };
}

const baseRows = [];
if (base) {
  for (const [name, source] of Object.entries({ ...scenarios, ...familyScenarios })) {
    const current = generate(compileTesselaneTemplate, generateTesselaneCss, createUtilityResolver, source);
    const previous = generate(base.compile, base.generateTesselaneCss, base.createResolver, source);
    const large = ["repeated", "unique", "cardsRepeated", "cardsUnique", "gradientsRepeated", "gradientsUnique"].includes(name);
    const [time, baseTime] = timeAll([current, previous], large ? 300 : 1500);
    const css = current();
    const baseCss = previous();
    baseRows.push({ name, previous: structureMetrics(base.compile, source), current: structureMetrics(compileTesselaneTemplate, source), css: size(css), cssGzip: gzip(css), baseCss: size(baseCss), baseCssGzip: gzip(baseCss), time, baseTime });
  }
}

/** Every class token of a template (the classes Tailwind would see). */
function classesOf(source) {
  const classes = [];
  for (const line of source.split("\n")) {
    const start = line.indexOf("[");
    if (start < 0 || line.trimStart().startsWith('"')) continue;
    let depth = 0;
    let token = "";
    for (const character of line.slice(start)) {
      if (character === "[") depth++;
      if (character === "]") depth--;
      if (depth === 0) break;
      if (depth === 1 && (character === " " || character === "[") && token !== "") {
        if (!token.includes("=")) classes.push(token);
        token = "";
      } else if (!(depth === 1 && character === "[")) {
        token += character;
      }
    }
    if (token && !token.includes("=")) classes.push(token);
  }
  return classes;
}

const familyRows = [];
for (const [name, source] of Object.entries(familyScenarios)) {
  const styles = new Map();
  compileTesselaneTemplate(source, { styles });
  const aggregated = generateTesselaneCss(undefined, [], { dom: true, styleSets: styles.values() });
  const classes = classesOf(source);
  // One class per utility: the output JSX className gets.
  const perClass = generateTesselaneCss(undefined, classes, { dom: true });
  const tailwind = await tailwindCss(classes);
  const [time] = timeAll([generate(compileTesselaneTemplate, generateTesselaneCss, createUtilityResolver, source)], 300);
  familyRows.push({
    name, styleSets: styles.size, classes: new Set(classes).size,
    css: size(aggregated), cssGzip: gzip(aggregated),
    perClass: size(perClass), perClassGzip: gzip(perClass),
    tailwind: size(tailwind), tailwindGzip: gzip(tailwind), time,
  });
}

const ms = (value) => value === undefined ? "-" : value.toFixed(3) + " ms";
const bytes = (value, gz) => value === undefined ? "-" : `${value} B (gzip ${gz})`;

console.log("| scenario | HTML legacy | HTML new | CSS legacy | CSS new | style sets | render legacy | render new (compiled) | render new (runtime) |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const row of rows) {
  console.log(`| ${row.name} | ${bytes(row.legacyHtml, row.legacyHtmlGzip)} | ${bytes(row.html, row.htmlGzip)} | ` +
    `${bytes(row.legacyCss, row.legacyCssGzip)} | ${bytes(row.css, row.cssGzip)} | ${row.styleSets} | ` +
    `${ms(row.legacyRender)} | ${ms(row.renderCompiled)} | ${ms(row.renderRuntime)} |`);
}

// The new CSS always includes the custom element base rules (shown once).
const baseRules = generateTesselaneCss(undefined, [], { dom: true });
console.log(`\nbase rules included in "CSS new": ${size(baseRules)} B (gzip ${gzip(baseRules)})`);

if (base) {
  console.log("\n| scenario | CSS base | CSS new | compile + CSS base | compile + CSS new |");
  console.log("|---|---|---|---|---|");
  for (const row of baseRows) {
    console.log(`| ${row.name} | ${bytes(row.baseCss, row.baseCssGzip)} | ${bytes(row.css, row.cssGzip)} | ` +
      `${ms(row.baseTime)} | ${ms(row.time)} |`);
  }
  // Time parsing/aggregation separately from emitting a precompiled set.
  const phases = (source, compile, resolver, emit) => {
    const compilePage = () => compile(source, { resolve: resolver(), styles: new Map() });
    const sets = compilePage().styles;
    return [compilePage, () => emit(undefined, [], { dom: true, styleSets: sets.values() })];
  };
  for (const [name, source] of Object.entries({
    page: scenarios.page,
    positioning: familyScenarios.positioning,
    ...Object.fromEntries(Object.entries(familyScenarios).filter(([name]) => name.startsWith("gradient") || name === "backgroundImages")),
  })) {
    const [oldCompile, oldEmit, newCompile, newEmit] = timeAll([
      ...phases(source, base.compile, base.createResolver, base.generateTesselaneCss),
      ...phases(source, compileTesselaneTemplate, createUtilityResolver, generateTesselaneCss),
    ], name.startsWith("gradients") ? 300 : 1500);
    console.log(`${name} compile (base/new): ${ms(oldCompile)} / ${ms(newCompile)}; CSS emit: ${ms(oldEmit)} / ${ms(newEmit)}`);
  }
  console.log("\n| scenario | nodes (base/new) | style sets | static HTML bytes | SSR HTML bytes |");
  console.log("|---|---|---|---|---|");
  for (const { name, previous, current } of baseRows) {
    const values = ["nodes", "sets", "staticBytes", "ssrBytes"].map(key => previous[key] + "/" + current[key]);
    console.log("| " + [name, ...values].join(" | ") + " |");
  }
}

console.log("\n| family scenario | classes | style sets | aggregated CSS | one class per utility | Tailwind CSS (utilities + used theme) | compile + CSS |");
console.log("|---|---|---|---|---|---|---|");
for (const row of familyRows) {
  console.log(`| ${row.name} | ${row.classes} | ${row.styleSets} | ${bytes(row.css, row.cssGzip)} | ` +
    `${bytes(row.perClass, row.perClassGzip)} | ${bytes(row.tailwind, row.tailwindGzip)} | ${ms(row.time)} |`);
}

// SP:PC pairs (`p-2:4`) compared with the same page written with Tailwind's
// viewport breakpoint (`p-2 lg:p-4`), and with the SP values only.
const pairCard = (index) =>
  `  Detail[p-2:4 m-1:2 text-sm:xl font-normal:bold text-gray-700:gray-900 bg-white:gray-50 rounded-sm:lg shadow-sm:md hover:bg-gray-100:white${index === undefined ? "" : ` gap-[${index}px]:[${index + 1}px]`}] "Item"`;
const tailwindCard = (index) =>
  `p-2 lg:p-4 m-1 lg:m-2 text-sm lg:text-xl font-normal lg:font-bold text-gray-700 lg:text-gray-900 bg-white lg:bg-gray-50 rounded-sm lg:rounded-lg shadow-sm lg:shadow-md hover:bg-gray-100 lg:hover:bg-white${index === undefined ? "" : ` gap-[${index}px] lg:gap-[${index + 1}px]`}`;
const spCard = (index) =>
  `  Detail[p-2 m-1 text-sm font-normal text-gray-700 bg-white rounded-sm shadow-sm hover:bg-gray-100${index === undefined ? "" : ` gap-[${index}px]`}] "Item"`;
const responsiveScenarios = {
  pairsRepeated: [pairCard, tailwindCard, spCard, () => undefined],
  pairsUnique: [pairCard, tailwindCard, spCard, (index) => index],
};
const responsiveRows = [];
for (const [name, [pair, tailwind, sp, indexOf]] of Object.entries(responsiveScenarios)) {
  const page = (card) => ["+[gap-2:4]", ...Array.from({ length: 200 }, (_, index) => card(indexOf(index)))].join("\n");
  const measurePage = (source) => {
    const styles = new Map();
    const { tree } = compileTesselaneTemplate(source, { styles, resolve: createUtilityResolver() });
    const html = renderCurrent(renderTesselaneTree(tree));
    const css = generateTesselaneCss(undefined, [], { dom: true, styleSets: styles.values() });
    return { html, css, sets: styles.size };
  };
  const ours = measurePage(page(pair));
  const spOnly = measurePage(page(sp));
  // Tailwind: the same DOM with written classes, CSS for those classes.
  const tailwindClasses = ["gap-2", "lg:gap-4", ...Array.from({ length: 200 }, (_, index) => tailwind(indexOf(index)).split(" ")).flat()];
  let card = 0;
  const tailwindHtml = ours.html.replace(/ data-tsl-style="[^"]+"/g, "").replace(/class="ui ui-detail[^"]*"/g,
    () => `class="ui ui-detail ${tailwind(indexOf(card++))}"`);
  const tailwindCssText = await tailwindCss(tailwindClasses);
  const [time] = timeAll([generate(compileTesselaneTemplate, generateTesselaneCss, createUtilityResolver, page(pair))], 200);
  responsiveRows.push({
    name, sets: ours.sets,
    html: size(ours.html), htmlGzip: gzip(ours.html), css: size(ours.css), cssGzip: gzip(ours.css),
    spCss: size(spOnly.css), spCssGzip: gzip(spOnly.css),
    tailwindHtml: size(tailwindHtml), tailwindHtmlGzip: gzip(tailwindHtml),
    tailwindCss: size(tailwindCssText), tailwindCssGzip: gzip(tailwindCssText), time,
  });
}
console.log("\n| responsive scenario | style sets | HTML (SP:PC) | CSS (SP:PC) | CSS (SP only) | HTML (Tailwind lg:) | CSS (Tailwind lg:) | compile + CSS |");
console.log("|---|---|---|---|---|---|---|---|");
for (const row of responsiveRows) {
  console.log(`| ${row.name} | ${row.sets} | ${bytes(row.html, row.htmlGzip)} | ${bytes(row.css, row.cssGzip)} | ` +
    `${bytes(row.spCss, row.spCssGzip)} | ${bytes(row.tailwindHtml, row.tailwindHtmlGzip)} | ` +
    `${bytes(row.tailwindCss, row.tailwindCssGzip)} | ${ms(row.time)} |`);
}

// Column-based cqi: the same 50 cards in four columns of different max
// widths, compared with the same page without column widths (one legacy
// reference for every column).
const columnPage = (withWidths) => [
  "Section[]",
  "  Layout1[]",
  '    "1",',
  '    "2",',
  '    "3",',
  '    "4",',
  ...[640, 960, 1280, 1408].flatMap((width, index) => [
    `    R${index + 1}[${withWidths ? `maxWidth="${width}"` : ""}]`,
    "      +[gap-4]",
    ...Array.from({ length: 50 }, () => '        Detail[p-4 m-2 text-xl basis-4 flex-1 text-gray-700 rounded-lg] "Item"'),
  ]),
].join("\n");
const columnRows = [];
for (const [name, source] of [["columns (4 widths)", columnPage(true)], ["columns (legacy, no widths)", columnPage(false)]]) {
  const styles = new Map();
  const { diagnostics } = compileTesselaneTemplate(source, { styles, resolve: createUtilityResolver() });
  const css = generateTesselaneCss(undefined, [], { dom: true, styleSets: styles.values() });
  const [time] = timeAll([generate(compileTesselaneTemplate, generateTesselaneCss, createUtilityResolver, source)], 200);
  columnRows.push({ name, sets: styles.size, css: size(css), cssGzip: gzip(css), warnings: diagnostics.length, time });
}
console.log("\n| column scenario | style sets | CSS | warnings | compile + CSS |");
console.log("|---|---|---|---|---|");
for (const row of columnRows) {
  console.log(`| ${row.name} | ${row.sets} | ${bytes(row.css, row.cssGzip)} | ${row.warnings} | ${ms(row.time)} |`);
}
