// Browser check for column-based cqi and the flex utilities: every column
// gives the same px at its own max width and scales below it; a column's
// own utilities, nested columns, legacy (undetermined) columns; flex values
// compared with Tailwind CSS v4.3.5's own CSS; SP:PC flex pairs; SSG, SSR +
// hydration, and development updates. Chromium, Firefox, and WebKit through
// Playwright when available, Chromium through the DevTools protocol
// otherwise (see scripts/lib/browser-drivers.mjs).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "../tests/helpers/project-fixture.mjs";
import { tailwindCss } from "../tests/helpers/tailwind-reference.mjs";
import { drivers, getFreePort, sleep, stop, waitFor } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");
const widths = [640, 960, 1280, 1408];
const flexClasses = ["basis-1/2 order-last", "basis-4 grow shrink-0", "flex-1", "flex-initial order-first", "basis-xs grow-[1.5] -order-2"];

const page = `
import { tesselane } from "@tesselane/react/dom";
export default function Columns() {
  return (
    <main>
      <style>{"html { scrollbar-width: none } body { margin: 0 }" +
        ":is([data-k=align], [data-k=pairAlign]) { min-block-size: 96px }" +
        ":is([data-k=align], [data-k=pairAlign]) > .cmp-ui:first-child > .ui { inline-size: 40px; block-size: 24px; flex: none; margin: 0 }"}</style>
      <div className="wrapper" data-k="outside" />
      {tesselane\`
        Section[]
          Layout1[maxWidth="640" data-k="grid"]
            R1[]
              +article[justify-center items-end data-k="align"]
                Detail[] "one"
            R2[1/4]
              Detail[] "two"
            R3[1/3]
              Detail[] "three"
            R4[2/4]
              -nav[justify-start:end items-center data-k="pairAlign"]
                Detail[] "four"
${widths.map((width) => `        Section[]
          Layout1[]
            "1",
            R1[maxWidth="${width}" data-k="col${width}"]
              +article[p-4 gap-4 data-k="wrap${width}"]
                Detail[m-4 text-xl data-k="text${width}"] "a"
                Detail[] "b"
              +aside[]
                -nav[]
                  Detail[basis-4 data-k="basis${width}"] "c"`).join("\n")}
        Section[]
          Layout1[]
            "1 2",
            R1[maxWidth="600"]
              Detail[p-4 data-k="side600"] "x"
            R2[maxWidth="800"]
              Detail[p-4 data-k="side800"] "y"
        Section[]
          Layout1[]
            "1",
            R1[maxWidth="1280" p-4 data-k="own"]
              Layout2[]
                "1 2",
                R1[maxWidth="400" p-4 data-k="nestedOwn"]
                  Detail[p-4 data-k="nestedChild"] "n"
                R2[]
                  Detail[] "m"
        Section[]
          Detail[p-4 data-k="legacy"] "legacy"
        Section[maxWidth="1280"]
          -[flex-wrap gap-2 data-k="row"]
${flexClasses.map((classes, index) => `            Detail[${classes} data-k="f${index}"] "f${index}"`).join("\n")}
          -[flex-nowrap:wrap data-k="pairRow"]
            Detail[basis-4:8 grow-0:1 order-first:last data-k="pair"] "p"
            Detail[] "q"
      \`}
    </main>
  );
}
`;

const read = (driver) => driver.evaluate(`(() => {
  const get = (key) => document.querySelector('[data-k="' + key + '"]');
  const s = (key) => getComputedStyle(get(key));
  const content = (key) => { const e = get(key); const c = getComputedStyle(e);
    return e.getBoundingClientRect().width - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight); };
  const out = { body: document.body.getBoundingClientRect().width };
  for (const width of ${JSON.stringify(widths)}) {
    out["col" + width] = content("col" + width);
    out["pad" + width] = parseFloat(s("wrap" + width).paddingTop);
    out["gap" + width] = parseFloat(s("wrap" + width).rowGap);
    out["margin" + width] = parseFloat(s("text" + width).marginTop);
    out["font" + width] = parseFloat(s("text" + width).fontSize);
    out["basis" + width] = parseFloat(s("basis" + width).flexBasis);
    out["box" + width] = s("col" + width).boxSizing;
  }
  for (const key of ["side600", "side800", "nestedChild", "legacy"]) out[key] = parseFloat(s(key).paddingTop);
  out.side600Column = get("side600").closest("tsl-column").getBoundingClientRect().width;
  out.side800Column = get("side800").closest("tsl-column").getBoundingClientRect().width;
  out.nestedColumn = content("nestedOwn");
  out.legacyColumn = get("legacy").closest("tsl-column").getBoundingClientRect().width;
  out.own = parseFloat(s("own").paddingTop);
  out.ownColumn = content("own");
  out.nestedOwn = parseFloat(s("nestedOwn").paddingTop);
  const flex = (key) => { const c = s(key); return [c.flexBasis, c.flexGrow, c.flexShrink, c.order].join(" "); };
  out.flex = ${JSON.stringify(flexClasses)}.map((_, index) => flex("f" + index));
  out.rowWrap = s("row").flexWrap;
  // The Cmp-UI (display: contents) keeps the index; its UI element is the flex item.
  out.domOrder = [...get("row").querySelectorAll(".cmp-ui > .ui")].map((e) => e.dataset.k + ":" + e.parentElement.dataset.tslIdx);
  out.visual = [...get("row").querySelectorAll(".cmp-ui > .ui")].sort((a, b) => {
    const left = a.getBoundingClientRect(); const right = b.getBoundingClientRect();
    return left.top - right.top || left.left - right.left; }).map((e) => e.dataset.k);
  out.pair = [s("pair").flexBasis, s("pair").flexGrow, s("pair").order, s("pairRow").flexWrap].join(" ");
  out.pairBasis = parseFloat(s("pair").flexBasis);
  const grid = get("grid");
  out.tracks = getComputedStyle(grid).gridTemplateColumns.split(" ").map(parseFloat);
  out.placements = [...grid.children].map(e => {
    const box = e.getBoundingClientRect();
    return [box.left, box.width, box.top, box.bottom];
  });
  const alignment = get("align");
  alignment.style.setProperty("--color", "rgb(12, 34, 56)");
  alignment.style.setProperty("--bg-color", "rgba(1, 2, 3, 0.5)");
  // The first child is a Cmp-UI (display: contents); its UI element is the flex item.
  const item = (wrapper) => wrapper.firstElementChild.firstElementChild;
  out.defaults = [getComputedStyle(item(alignment)).color,
    s("align").backgroundColor, getComputedStyle(item(alignment)).backgroundColor, s("outside").display];
  const offsets = (key) => {
    const wrapper = get(key);
    const box = wrapper.getBoundingClientRect();
    const child = item(wrapper).getBoundingClientRect();
    return { left: child.left - box.left, right: box.right - child.right,
      top: child.top - box.top, bottom: box.bottom - child.bottom };
  };
  out.alignment = offsets("align");
  out.pairAlignment = offsets("pairAlign");
  out.wrapperTree = get("basis1280").matches("tsl-column > tsl-row > article.wrapper + aside.wrapper > nav.wrapper > .cmp-ui > .ui");
  out.flows = [get("wrap1280").parentElement, get("wrap1280"), get("basis1280").closest(".wrapper")].map(e => getComputedStyle(e).flexDirection);
  out.firstRowColumn = content("col1280");
  return out;
})()`);

const close = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 0.06, `${label}: ${actual} vs ${expected}`);

async function check(driver, label, tailwindFlex) {
  for (const viewport of [1600, 704]) {
    await driver.viewport(viewport);
    const r = await read(driver);
    const at = `${label} ${driver.name} viewport ${viewport}`;
    const gutter = (r.body - 640) / 2;
    assert.deepEqual(r.tracks, [gutter, 640, gutter], at);
    const expected = [[gutter, 640], [0, r.body], [0, 640 + gutter], [gutter, 640 + gutter]];
    r.placements.forEach(([left, width, top], i) => {
      close(left, expected[i][0], at);
      close(width, expected[i][1], at);
      if (i) assert.ok(top >= r.placements[i - 1][3], at);
    });
    assert.deepEqual(r.defaults, ["rgb(12, 34, 56)", "rgba(1, 2, 3, 0.5)", "rgba(0, 0, 0, 0)", "block"], at);
    // Both fixtures have spare room, so centering and start/end alignment
    // can be distinguished by position without relying on CSSOM keywords.
    assert.ok(r.alignment.left > 0 && r.alignment.top > 0, `${at}: alignment fixture has room`);
    close(r.alignment.right, 0, `${at}: column child at the right edge`);
    close(r.alignment.top, r.alignment.bottom, `${at}: column child vertically centered`);
    const pc = viewport >= 1024;
    assert.ok((pc ? r.pairAlignment.left : r.pairAlignment.right) > 0 && r.pairAlignment.top > 0,
      `${at}: paired alignment fixture has room`);
    close(pc ? r.pairAlignment.right : r.pairAlignment.left, 0, `${at}: row child at the ${pc ? "right" : "left"} edge`);
    close(r.pairAlignment.top, r.pairAlignment.bottom, `${at}: row child vertically centered`);
    assert.ok(r.wrapperTree, at);
    assert.deepEqual(r.flows, ["column", "column", "row"], at);
    for (const width of widths) {
      const column = r[`col${width}`];
      assert.ok(column <= width + 0.01, `${at}: column ${width} is at most its max (${column})`);
      if (viewport >= width) close(column, width, `${at}: column ${width} reaches its max`);
      assert.equal(r[`box${width}`], "content-box", `${at}: content box`);
      // The same px at the column's max width, scaled by the actual width.
      const scale = column / width;
      close(r[`pad${width}`], 16 * scale, `${at} p-4 in ${width}`);
      close(r[`gap${width}`], 16 * scale, `${at} gap-4 in ${width}`);
      close(r[`margin${width}`], 16 * scale, `${at} m-4 in ${width}`);
      close(r[`font${width}`], 20 * scale, `${at} text-xl in ${width}`);
      close(r[`basis${width}`], 16 * scale, `${at} basis-4 in ${width}`);
    }
    // Side by side with different max widths.
    close(r.side600, 16 * r.side600Column / 600, `${at} p-4 in the 600px column`);
    close(r.side800, 16 * r.side800Column / 800, `${at} p-4 in the 800px column`);
    if (viewport === 1600) {
      close(r.side600, 16, `${at}: 600px column at its max`);
      close(r.side800, 16, `${at}: 800px column at its max`);
    }
    // A column's own utilities: min(cqi of the page, 16px).
    close(r.own, Math.min(16, 16 * r.body / 1280), `${at} column's own p-4`);
    // A nested column's own utilities refer to the outer column; its
    // children to the nested column.
    close(r.nestedOwn, 16 * r.ownColumn / 1280, `${at} nested column's own p-4`);
    close(r.nestedChild, 16 * r.nestedColumn / 400, `${at} p-4 in the nested column`);
    // Undetermined columns keep the legacy reference (1280px).
    close(r.legacy, 16 * r.legacyColumn / 1280, `${at} legacy column`);

    // Flex: Tailwind's values; basis-4 is 16px at the 1280px column's max.
    if (viewport === 1600) {
      assert.deepEqual(r.flex, tailwindFlex, `${at}: flex values equal Tailwind's`);
      assert.equal(r.rowWrap, "wrap", `${at}: flex-wrap on a row`);
    }
    // order changes the visual order only.
    assert.deepEqual(r.domOrder, ["f0:1", "f1:2", "f2:3", "f3:4", "f4:5"], `${at}: DOM order and data-tsl-idx`);
    assert.deepEqual(r.visual.slice(0, 2), ["f3", "f4"], `${at}: order-first (-9999), then -order-2, come first visually`);
    assert.equal(r.visual.at(-1), "f0", `${at}: order-last comes last visually`);
  }

  // SP:PC flex pairs (body container 64rem).
  for (const [viewport, pc] of [[800, false], [1600, true]]) {
    await driver.viewport(viewport);
    const r = await read(driver);
    const column = r.firstRowColumn;
    close(r.pairBasis, (pc ? 32 : 16) * Math.min(column, 1280) / 1280, `${label} ${driver.name} basis-4:8 at ${viewport}`);
    assert.equal(r.pair.split(" ").slice(1).join(" "), pc ? "1 9999 wrap" : "0 -9999 nowrap", `${label} ${driver.name} pairs at ${viewport}`);
  }
}

const output = [];
const roots = [];
let server;
let dev;

try {
  const port = await getFreePort();
  const devPort = await getFreePort();
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/ssr.tsx": page,
    "src/routes/ssr.server.ts": 'export const render = "server";\n',
  }, {
    config: [
      'import { defineTesselaneConfig } from "tesselane/config";',
      'import react from "@tesselane/react";',
      "export default defineTesselaneConfig({",
      "  integrations: [react()],",
      "  css: { layout: {} },",
      `  server: { port: ${devPort}, strictPort: true },`,
      "});",
    ].join("\n"),
  });
  roots.push(root);
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(" ")); warn(...args); };
  await inProject(root, buildStaticSite);
  console.warn = warn;

  const ssg = await readFile(join(root, "dist/index.html"), "utf8");
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => output.push(String(chunk)));
  server.stderr.on("data", (chunk) => output.push(String(chunk)));
  const origin = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await fetch(origin + "/ssr")).ok, "production server");
  const ssr = await (await fetch(origin + "/ssr")).text();
  const ids = (html) => [...html.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids(ssr), ids(ssg), "SSG and SSR identifiers");
  assert.match(ssg, /max-inline-size:1408px;box-sizing:content-box/);
  console.log(`TESSELANE column cqi: SSG and SSR ids match (${ids(ssg).length}); column max widths in the layout`);

  // Tailwind's flex values: its own CSS on equivalent elements.
  const twCss = await tailwindCss(flexClasses.flatMap((classes) => classes.split(" ")));
  const tailwindFlex = async (driver) => driver.evaluate(`(() => {
    const style = document.createElement("style"); style.textContent = ${JSON.stringify(twCss)}; document.head.append(style);
    const host = document.createElement("div"); host.style.cssText = "display: flex; flex-wrap: wrap; inline-size: 1280px";
    const items = ${JSON.stringify(flexClasses)}.map((classes) => { const e = document.createElement("p"); e.className = classes; host.append(e); return e; });
    document.body.append(host);
    const out = items.map((e) => { const c = getComputedStyle(e); return [c.flexBasis, c.flexGrow, c.flexShrink, c.order].join(" "); });
    host.remove(); style.remove();
    return out;
  })()`);

  const verified = [];
  const unverified = [];
  for (const [name, create] of drivers()) {
    if (!create) {
      unverified.push(`${name} (Playwright not available)`);
      continue;
    }
    let driver;
    try {
      driver = await create();
    } catch (error) {
      unverified.push(`${name} (${error.message.split("\n")[0]})`);
      continue;
    }
    try {
      const hydrated = () => driver.evaluate("Object.keys(document.querySelector('#root') ?? {}).some((k) => k.startsWith('__reactContainer'))");
      await driver.viewport(1600);
      await driver.goto(origin + "/");
      await waitFor(hydrated, "hydration");
      const reference = await tailwindFlex(driver);
      await check(driver, "SSG", reference);
      await driver.viewport(1600);
      await driver.goto(origin + "/ssr");
      await waitFor(hydrated, "hydration");
      assert.deepEqual(await driver.evaluate('[...document.querySelectorAll("[data-tsl-style]")].map((e) => e.dataset.tslStyle)'), ids(ssr),
        `${driver.name}: hydration keeps the server identifiers`);
      await check(driver, "SSR", reference);
      assert.deepEqual(driver.errors, [], `${driver.name}: no hydration or runtime errors`);
      verified.push(driver.name);
      console.log(`TESSELANE column cqi (${driver.name}): SSG + SSR/hydration OK — columns 640/960/1280/1408 give 16px (p-4, m-4, gap-4, basis-4) ` +
        "and 20px (text-xl) at their max and scale below; side-by-side, own, nested, legacy columns; flex values equal Tailwind's; order keeps the DOM; flex SP:PC pairs");
    } finally {
      await driver.close();
    }
  }
  if (unverified.length) console.log(`TESSELANE column cqi: NOT VERIFIED in ${unverified.join("; ")}`);
  assert.ok(verified.length > 0, "at least one engine ran");

  // --- development: column width updates (Chromium) -----------------------
  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  const driver = await (drivers()[0][1])();
  try {
    await driver.viewport(1600);
    await driver.goto(devOrigin + "/");
    await sleep(1500);
    await driver.goto(devOrigin + "/");
    await waitFor(() => driver.evaluate("!!document.querySelector('[data-k=wrap1408]')"), "dev page");
    const pad = (key) => driver.evaluate(`parseFloat(getComputedStyle(document.querySelector('[data-k=${key}]')).paddingTop)`);
    close(await pad("wrap1408"), 16, "dev 1408 column");
    // Editing a column's maxWidth updates layout and values.
    const pageFile = join(root, "src/routes/index.tsx");
    await writeFile(pageFile, (await readFile(pageFile, "utf8")).replace("justify-center items-end", "justify-between items-end").replace('R1[maxWidth="1408" data-k="col1408"]', 'R1[maxWidth="800" data-k="col1408"]').replace('+article[p-4 gap-4 data-k="wrap1408"', '+aside[p-4 gap-4 data-k="wrap1408"'));
    await waitFor(async () => Math.abs(await pad("wrap1408") - 16) < 0.06 &&
      await driver.evaluate("document.querySelector('[data-k=col1408]').getBoundingClientRect().width") <= 800.01, "maxWidth HMR");
    assert.equal(await driver.evaluate('document.querySelector("[data-k=wrap1408]").localName'), "aside");
    await waitFor(() => driver.evaluate('getComputedStyle(document.querySelector("[data-k=align]")).justifyContent === "space-between"'), "alignment HMR");
    // A default column width for undetermined columns (layout + cqi).
    close(await pad("legacy"), 16 * 1600 / 1280, "dev legacy column before the default");
    const configFile = join(root, "tesselane.config.ts");
    await writeFile(configFile, (await readFile(configFile, "utf8")).replace("layout: {}", "layout: { columnMaxWidth: 960 }"));
    await waitFor(async () => Math.abs(await pad("legacy") - 16) < 0.06, "columnMaxWidth config update");
    console.log(`TESSELANE column cqi dev (${driver.name}): maxWidth template HMR and css.layout.columnMaxWidth update OK`);
  } finally {
    await driver.close();
  }
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await dev?.close();
  await stop(server);
  for (const root of roots) await removeTesselaneProject(root);
}
