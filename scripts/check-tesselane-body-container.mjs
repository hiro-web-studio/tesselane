// Body container foundation check: the CSS TESSELANE emits for the SP:PC
// container (`:where(body) { container-type: inline-size; container-name:
// body }`) is applied to probe pages in Chromium, Firefox, and WebKit and
// compared with the same page without it.
//
//   CHROMIUM_PATH=... PLAYWRIGHT_BROWSERS_PATH=... node scripts/check-tesselane-body-container.mjs
//
// Optional engines that cannot launch are reported as NOT VERIFIED.
// An explicitly configured Chromium is required.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch (error) {
  if (process.env.CHROMIUM_PATH) throw error;
  console.log("TESSELANE body container: NOT VERIFIED (Playwright is not available)");
  process.exit(0);
}

const containerCss = generateTesselaneCss({ responsive: { bodyContainer: "always" } }, []);
assert.match(containerCss, /^:where\(body\) \{\n {2}container-type: inline-size;\n {2}container-name: body;\n\}\n$/);

const probeCss = `
#q { color: rgb(0, 0, 0); }
@container body (inline-size >= 64rem) { #q { color: rgb(0, 128, 0); } }
#fixed { position: fixed; top: 0; left: 0; width: 4px; height: 4px; }
#sticky { position: sticky; top: 0; height: 4px; }
tsl-column { display: block; container-type: inline-size; }
#column-own { padding: 10cqi; }
#column-child { padding: 10cqi; }
#outside { padding: 10cqi; }
`;

const page = ({ container, body = "", html = "", tall = false, extra = "" }) => `<!doctype html>
<html style="${html}"><head><style>${container ? containerCss : ""}${probeCss}body { ${body} }${extra}</style></head>
<body><div id="fixed"></div><div id="sticky"></div><p id="q">q</p><div id="outside">o</div>
<tsl-column id="column-own" style="inline-size: 50%"><p id="column-child">c</p></tsl-column>
<div id="named" style="container: card / inline-size; inline-size: 300px"><p id="nested-q">n</p></div>
<div style="block-size: ${tall ? 3000 : 10}px"></div></body></html>`;

async function pixel(tab, x, y) {
  const png = await tab.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return tab.evaluate(async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).join(",");
  }, png.toString("base64"));
}

async function measure(tab, container) {
  const result = {};
  // setContent rewrites the same document: reset its scroll position too.
  const set = async (options) => {
    await tab.setContent(page({ container, ...options }));
    await tab.evaluate(() => scrollTo(0, 0));
  };
  const color = (selector) => tab.evaluate((s) => getComputedStyle(document.querySelector(s)).color, selector);

  // Body box, scrollbar, cqi references (margin 0 so body = viewport).
  await set({ body: "margin: 0" });
  result.layout = await tab.evaluate(() => {
    const box = document.body.getBoundingClientRect();
    const pad = (s) => Number.parseFloat(getComputedStyle(document.querySelector(s)).paddingTop).toFixed(2);
    return {
      body: [box.width, Math.round(box.height)].join("x"),
      scrollbar: innerWidth - document.documentElement.clientWidth,
      outside: pad("#outside"), columnOwn: pad("#column-own"), columnChild: pad("#column-child"),
    };
  });

  // The PC condition follows the body's inline size, also with nested
  // named and unnamed containers, and rem follows the root font size.
  for (const width of [390, 768, 1023, 1024, 1440]) {
    await tab.setViewportSize({ width, height: 600 });
    await set({ body: "margin: 0" });
    result[`q${width}`] = await color("#q");
    result[`nested${width}`] = await tab.evaluate(() => getComputedStyle(document.querySelector("#nested-q")).color);
  }
  await tab.setViewportSize({ width: 1279, height: 600 });
  await set({ body: "margin: 0", html: "font-size: 20px" });
  result.rem20at1279 = await color("#q");
  await tab.setViewportSize({ width: 1280, height: 600 });
  await set({ body: "margin: 0", html: "font-size: 20px" });
  result.rem20at1280 = await color("#q");
  // The default 8px body margin makes the body 16px narrower than the viewport.
  await tab.setViewportSize({ width: 1039, height: 600 });
  await set({});
  result.margin8at1039 = await color("#q");
  await tab.setViewportSize({ width: 1040, height: 600 });
  await set({});
  result.margin8at1040 = await color("#q");
  await tab.setViewportSize({ width: 1280, height: 600 });

  // A project that names its body itself.
  await set({ body: "margin: 0; container-name: app" });
  result.renamed = await color("#q");
  await set({ body: "margin: 0; container-name: app body" });
  result.renamedWithBody = await color("#q");

  // fixed / sticky / heights / grid / flex.
  await set({ body: "margin: 0", tall: true });
  await tab.evaluate(() => scrollTo(0, 800));
  result.positions = await tab.evaluate(() => [
    document.querySelector("#fixed").getBoundingClientRect().top,
    document.querySelector("#sticky").getBoundingClientRect().top,
  ].join(","));
  for (const [name, body] of [["minHeight100vh", "margin: 0; min-height: 100vh"], ["minHeight100dvh", "margin: 0; min-height: 100dvh"]]) {
    await set({ body });
    result[name] = await tab.evaluate(() => Math.round(document.body.getBoundingClientRect().height));
  }
  await set({ body: "margin: 0; display: grid; grid-template-columns: 1fr 1fr; min-height: 100dvh" });
  result.grid = await tab.evaluate(() => [Math.round(document.body.getBoundingClientRect().height), document.querySelector("#q").getBoundingClientRect().width].join(","));
  await set({ body: "margin: 0; display: flex; flex-wrap: wrap" });
  result.flex = await tab.evaluate(() => Math.round(document.querySelector("#q").getBoundingClientRect().width));

  // Background and overflow propagation from <body> to the viewport.
  await set({ body: "background: rgb(10, 20, 30); height: 100px" });
  result.bodyBackgroundBelow = await pixel(tab, 600, 500);
  await set({ body: "background: rgb(10, 20, 30); height: 100px", html: "background: rgb(10, 20, 30)" });
  result.htmlBackgroundBelow = await pixel(tab, 600, 500);
  await set({ body: "overflow: hidden", tall: true });
  await tab.mouse.move(600, 300);
  await tab.mouse.wheel(0, 800);
  await tab.waitForTimeout(300);
  result.bodyOverflowHiddenScroll = await tab.evaluate(() => scrollY);
  await set({ html: "overflow: hidden", tall: true });
  await tab.mouse.wheel(0, 800);
  await tab.waitForTimeout(300);
  result.htmlOverflowHiddenScroll = await tab.evaluate(() => scrollY);
  return result;
}

const engines = [
  ["chromium", playwright.chromium, { executablePath: process.env.CHROMIUM_PATH }],
  ["firefox", playwright.firefox, {}],
  ["webkit", playwright.webkit, {}],
];
const green = "rgb(0, 128, 0)";
const black = "rgb(0, 0, 0)";
const unverified = [];

for (const [name, engine, options] of engines) {
  let browser;
  try {
    browser = await engine.launch(options.executablePath ? options : {});
  } catch (error) {
    if (name === "chromium" && process.env.CHROMIUM_PATH) throw error;
    unverified.push(name);
    console.log(`TESSELANE body container (${name}): NOT VERIFIED — ${error.message.split("\n")[0]}`);
    continue;
  }
  try {
    const tab = await browser.newPage({ viewport: { width: 1280, height: 600 } });
    const plain = await measure(tab, false);
    const contained = await measure(tab, true);

    // The PC condition: body inline size >= 64rem, nested containers skipped.
    assert.deepEqual([390, 768, 1023, 1024, 1440].map((width) => contained[`q${width}`]),
      [black, black, black, green, green], `${name}: 64rem boundary on the body`);
    assert.deepEqual([390, 1023, 1024, 1440].map((width) => contained[`nested${width}`]),
      [undefined, undefined, undefined, undefined].map(() => black), `${name}: #nested-q has no PC rule`);
    assert.equal(contained.rem20at1279, black, `${name}: 64rem with a 20px root`);
    assert.equal(contained.rem20at1280, green, `${name}: 64rem with a 20px root`);
    assert.equal(contained.margin8at1039, black, `${name}: default body margin`);
    assert.equal(contained.margin8at1040, green, `${name}: default body margin`);
    assert.equal(contained.renamed, black, `${name}: a project-renamed body is not the body container`);
    assert.equal(contained.renamedWithBody, green, `${name}: container-name: app body keeps the body name`);
    // Without the container rule nothing matches.
    assert.equal(plain.q1440, black, `${name}: no container without the rule`);

    // Unchanged by the container.
    for (const key of ["positions", "minHeight100vh", "minHeight100dvh", "grid", "flex", "htmlBackgroundBelow", "htmlOverflowHiddenScroll"]) {
      assert.equal(contained[key], plain[key], `${name}: ${key}`);
    }
    assert.equal(contained.layout.body, plain.layout.body, `${name}: body box`);
    assert.equal(contained.layout.scrollbar, plain.layout.scrollbar, `${name}: scrollbar`);
    assert.equal(contained.layout.columnChild, plain.layout.columnChild, `${name}: cqi inside a column`);
    assert.equal(contained.htmlBackgroundBelow, "10,20,30", `${name}: html background paints the canvas`);
    assert.equal(contained.htmlOverflowHiddenScroll, 0, `${name}: html overflow: hidden locks scrolling`);

    // Known effects of the containment (documented): body background and
    // overflow no longer propagate to the viewport.
    console.log(`TESSELANE body container (${name}): 390/768/1023 SP, 1024/1440 PC; 64rem follows a 20px root; ` +
      "nested containers skipped; fixed/sticky/min-height/grid/flex/scrollbar unchanged");
    console.log(`TESSELANE body container (${name}): body background below the body ${plain.bodyBackgroundBelow} -> ${contained.bodyBackgroundBelow}; ` +
      `body overflow:hidden scroll ${plain.bodyOverflowHiddenScroll} -> ${contained.bodyOverflowHiddenScroll}; ` +
      `cqi outside columns ${plain.layout.outside}px -> ${contained.layout.outside}px, column's own ${plain.layout.columnOwn}px -> ${contained.layout.columnOwn}px`);
  } finally {
    await browser.close();
  }
}

if (unverified.length) console.log(`TESSELANE body container: NOT VERIFIED in ${unverified.join(", ")}`);
