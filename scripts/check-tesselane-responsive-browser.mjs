// Browser check for SP:PC responsive pairs (`p-2:4`): the PC side follows the
// body container's inline size (64rem), cqi values follow the nearest
// column, in SSG, SSR + hydration, and development (HMR).
//
// Engines: Chromium, Firefox, and WebKit through Playwright when it can be
// resolved (NODE_PATH / PLAYWRIGHT_BROWSERS_PATH); otherwise Chromium through
// the DevTools protocol (CHROMIUM_PATH), as in the other browser checks.
// Engines that cannot run are printed as NOT VERIFIED.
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
import { drivers, getFreePort, sleep, stop, waitFor } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");

// --- the page --------------------------------------------------------------

const page = `
import { tesselane } from "@tesselane/react/dom";
export default function Responsive() {
  return (
    <main>
      <style>{[
        "html { scrollbar-width: none } body { margin: 0 }",
        "[data-k=var] { --sp: 3px; --pc: 7px }",
      ].join("\\n")}</style>
      {tesselane\`
        Section[data-case="full"]
          Detail[p-2:4 data-k="p"] "p"
          Detail[m-2:8 data-k="m"] "m"
          +[gap-2:6 data-k="gap"]
            Detail[] "a"
            Detail[] "b"
          Detail[text-sm:xl font-normal:bold text-red-500:blue-500 rounded-sm:lg shadow-sm:xl border-1:2 border-solid:dashed opacity-50:100 data-k="mix"] "mix"
          Detail[p-[8px]:[16px] text-[16px]:[24px] data-k="arb"] "arb"
          Detail[p-(--sp):(--pc) data-k="var"] "var"
          Detail[md:text-red-500 text-gray-500:blue-500 data-k="md"] "md"
          Detail[text-sm:xl leading-6 data-k="lead"] "lead"
          Detail[ps-2:4 data-k="logical"] "logical"
          Button[bg-white:black hover:bg-red-500:blue-500 focus:ring-2:4 dark:text-white:gray-300 data-k="state" id="state"] "state"
        Section[data-case="cols"]
          Layout1[]
            "1 2",
            R1[]
              Detail[p-2:4 data-k="col"] "col"
            R2[]
              Layout2[]
                "1 2",
                R1[]
                  Detail[p-2:4 data-k="nested"] "nested"
                R2[]
                  Detail[] "x"
      \`}
      <div data-case="named" style={{ container: "card / inline-size", inlineSize: "300px" }}>
        {tesselane\`
          Section[]
            Detail[p-2:4 data-k="named"] "named"
        \`}
      </div>
    </main>
  );
}
`;

// --- checks ----------------------------------------------------------------

const read = (driver) => driver.evaluate(`(() => {
  const get = (key) => document.querySelector('[data-k="' + key + '"]');
  const s = (key) => getComputedStyle(get(key));
  const width = (element) => element.getBoundingClientRect().width;
  const column = (key) => width(get(key).closest("tsl-column"));
  const mix = s("mix");
  // Engines print color channels with different precision (25.331 / 25.330999).
  const color = (value) => value.replace(/\\d+\\.\\d+/g, (n) => String(Number(Number(n).toFixed(3))));
  return {
    body: width(document.body),
    container: [getComputedStyle(document.body).containerType, getComputedStyle(document.body).containerName].join(" "),
    full: column("p"), col: column("col"), nested: column("nested"), named: column("named"),
    p: parseFloat(s("p").paddingTop), m: parseFloat(s("m").marginTop), gap: parseFloat(s("gap").rowGap),
    col_p: parseFloat(s("col").paddingTop), nested_p: parseFloat(s("nested").paddingTop), named_p: parseFloat(s("named").paddingTop),
    fontSize: parseFloat(mix.fontSize), fontWeight: mix.fontWeight, color: color(mix.color),
    radius: mix.borderTopLeftRadius, shadow: mix.boxShadow, borderWidth: mix.borderTopWidth,
    borderStyle: mix.borderTopStyle, opacity: mix.opacity,
    arb: [s("arb").paddingTop, s("arb").fontSize].join(" "), variable: s("var").paddingTop,
    md: color(s("md").color), lead: [parseFloat(s("lead").fontSize), s("lead").lineHeight].join(" "),
    logical: [s("logical").paddingLeft, s("logical").paddingRight].join(" "),
    stateBg: color(s("state").backgroundColor), stateColor: color(s("state").color), stateShadow: s("state").boxShadow,
  };
})()`);

const red = "oklch(0.637 0.237 25.331)";
const blue = "oklch(0.623 0.214 259.815)";
const gray500 = "oklch(0.551 0.027 264.364)";
const close = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 0.05, `${label}: ${actual} vs ${expected}`);

async function checkWidths(driver, label) {
  const results = [];
  for (const width of [390, 768, 1023, 1024, 1280, 1408, 1440]) {
    await driver.viewport(width);
    const r = await read(driver);
    const pc = r.body >= 1024;
    const at = `${label} ${driver.name} body ${width}`;
    assert.equal(r.body, width, at);
    assert.equal(r.container, "inline-size body", at);
    // Values are cqi of the nearest column; the switch follows the body.
    const step = (n, columnWidth) => n * 4 * columnWidth / 1280;
    close(r.p, step(pc ? 4 : 2, r.full), `${at} p-2:4`);
    close(r.m, step(pc ? 8 : 2, r.full), `${at} m-2:8`);
    close(r.gap, step(pc ? 6 : 2, r.full), `${at} gap-2:6`);
    close(r.col_p, step(pc ? 4 : 2, r.col), `${at} p-2:4 in a column`);
    close(r.nested_p, step(pc ? 4 : 2, r.nested), `${at} p-2:4 in a nested column`);
    close(r.named_p, step(pc ? 4 : 2, r.named), `${at} p-2:4 inside a named container`);
    assert.ok(r.col < r.body && r.nested < r.col, `${at}: columns differ from the body`);
    close(r.fontSize, (pc ? 20 : 14) * r.full / 1280, `${at} text-sm:xl`);
    assert.equal(r.fontWeight, pc ? "700" : "400", `${at} font-normal:bold`);
    assert.equal(r.color, pc ? blue : red, `${at} text-red-500:blue-500`);
    assert.equal(r.radius, pc ? "8px" : "4px", `${at} rounded-sm:lg`);
    assert.ok(r.shadow.includes(pc ? "0px 20px 25px -5px" : "0px 1px 3px 0px"), `${at} shadow-sm:xl ${r.shadow}`);
    assert.equal(r.borderWidth, pc ? "2px" : "1px", `${at} border-1:2`);
    assert.equal(r.borderStyle, pc ? "dashed" : "solid", `${at} border-solid:dashed`);
    assert.equal(r.opacity, pc ? "1" : "0.5", `${at} opacity-50:100`);
    assert.equal(r.arb, pc ? "16px 24px" : "8px 16px", `${at} arbitrary`);
    assert.equal(r.variable, pc ? "7px" : "3px", `${at} variables`);
    // md: (viewport >= 48rem) comes before the PC side.
    assert.equal(r.md, pc ? blue : width >= 768 ? red : gray500, `${at} md: with a pair`);
    // leading-6 wins over both sizes.
    assert.equal(r.lead.split(" ")[1], "24px", `${at} leading-6 with text-sm:xl`);
    assert.equal(r.stateBg, pc ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)", `${at} bg-white:black`);
    results.push(`${width}:${pc ? "PC" : "SP"} p=${r.p.toFixed(2)}`);
  }

  // RTL: logical sides follow the direction.
  await driver.viewport(1280);
  for (const direction of ["ltr", "rtl"]) {
    await driver.evaluate(`document.documentElement.dir = ${JSON.stringify(direction)}`);
    const [left, right] = (await read(driver)).logical.split(" ");
    assert.equal(direction === "ltr" ? left : right, "16px", `${label} ${driver.name} ps-2:4 ${direction}`);
  }
  await driver.evaluate("document.documentElement.dir = 'ltr'");

  // States: hover (red / blue), focus ring (2px / 4px), dark (white / gray-300).
  for (const width of [800, 1280]) {
    await driver.viewport(width);
    const pc = width >= 1024;
    await driver.hover('[data-k="state"]');
    await waitFor(() => driver.evaluate("document.querySelector('[data-k=state]').matches(':hover')"), "hover");
    assert.equal((await read(driver)).stateBg, pc ? blue : red, `${label} ${driver.name} hover ${width}`);
    await driver.unhover();
    await driver.evaluate("document.querySelector('[data-k=state]').focus()");
    assert.ok((await read(driver)).stateShadow.includes(pc ? "0px 0px 0px 4px" : "0px 0px 0px 2px"), `${label} ${driver.name} focus ${width}`);
    await driver.evaluate("document.activeElement.blur()");
    await driver.scheme("dark");
    assert.equal((await read(driver)).stateColor, pc ? "oklch(0.872 0.01 258.338)" : "rgb(255, 255, 255)", `${label} ${driver.name} dark ${width}`);
    await driver.scheme("light");
  }

  // 64rem follows the root font size (20px: 1280px).
  await driver.evaluate("document.documentElement.style.fontSize = '20px'");
  for (const [width, pc] of [[1279, false], [1280, true]]) {
    await driver.viewport(width);
    assert.equal((await read(driver)).fontWeight, pc ? "700" : "400", `${label} ${driver.name} 20px root at ${width}`);
  }
  await driver.evaluate("document.documentElement.style.fontSize = ''");
  return results;
}

// --- run -------------------------------------------------------------------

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
      '  css: { responsive: { pc: "64rem" } },',
      `  server: { port: ${devPort}, strictPort: true },`,
      "});",
    ].join("\n"),
  });
  roots.push(root);
  await inProject(root, buildStaticSite);

  // SSG and SSR produce the same markup and identifiers.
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
  assert.equal(ids(ssg).length, 13);
  assert.doesNotMatch(ssg, /class="[^"]*(?:p-2:4|text-sm:xl)/, "recognized pairs are not left as classes");
  const asset = /href="(\/assets\/[^"]+\.css)"/.exec(ssg)[1];
  const css = await readFile(join(root, "dist", asset), "utf8");
  // The minifier may write the longhands as `container: body / inline-size`.
  assert.equal(css.match(/:where\(body\)\{/g)?.length, 1, `one body container rule: ${css.slice(0, 300)}`);
  assert.match(css, /:where\(body\)\{(?:container:body\/inline-size|container-type:inline-size;container-name:body)\}/);
  assert.match(css, /@container body \(inline-size>=64rem\)/);
  console.log(`TESSELANE responsive: SSG and SSR ids match (${ids(ssg).length}); one body rule; @container body (inline-size >= 64rem)`);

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
      await driver.goto(origin + "/");
      await waitFor(() => driver.evaluate("Object.keys(document.querySelector('#root') ?? {}).some((k) => k.startsWith('__reactContainer'))"), "hydration");
      const widths = await checkWidths(driver, "SSG");
      await driver.viewport(1280);
      await driver.goto(origin + "/ssr");
      await waitFor(() => driver.evaluate("Object.keys(document.querySelector('#root') ?? {}).some((k) => k.startsWith('__reactContainer'))"), "hydration");
      const live = await driver.evaluate('[...document.querySelectorAll("[data-tsl-style]")].map((e) => e.dataset.tslStyle)');
      assert.deepEqual(live, ids(ssr), `${driver.name}: hydration keeps the server identifiers`);
      await checkWidths(driver, "SSR");
      assert.deepEqual(driver.errors, [], `${driver.name}: no hydration or runtime errors`);
      verified.push(driver.name);
      console.log(`TESSELANE responsive (${driver.name}): SSG + SSR/hydration OK — ${widths.join(", ")}; ` +
        "columns/nested/named containers, all families, arbitrary, variables, md, leading, RTL, hover/focus/dark, 20px root");
    } finally {
      await driver.close();
    }
  }
  if (unverified.length) console.log(`TESSELANE responsive: NOT VERIFIED in ${unverified.join("; ")}`);
  assert.ok(verified.length > 0, "at least one engine ran");

  // --- development: class and breakpoint updates (Chromium) --------------
  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  const driver = await (drivers()[0][1])();
  try {
    await driver.goto(devOrigin + "/");
    await sleep(1500);
    await driver.goto(devOrigin + "/");
    await driver.viewport(1100);
    await waitFor(() => driver.evaluate("!!document.querySelector('[data-k=p]')"), "dev page");
    await driver.evaluate("window.__marker = 1");
    const pad = () => driver.evaluate("parseFloat(getComputedStyle(document.querySelector('[data-k=p]')).paddingTop)");
    const id = () => driver.evaluate("document.querySelector('[data-k=p]').dataset.tslStyle");
    close(await pad(), 4 * 4 * 1100 / 1280, "dev PC at 1100");
    const before = await id();
    // The breakpoint is a CSS-only change: 1100px becomes SP, ids stay.
    const configFile = join(root, "tesselane.config.ts");
    await writeFile(configFile, (await readFile(configFile, "utf8")).replace('pc: "64rem"', 'pc: "1200px"'));
    await waitFor(async () => Math.abs(await pad() - 2 * 4 * 1100 / 1280) < 0.05, "breakpoint HMR");
    assert.equal(await id(), before, "breakpoint changes keep identifiers");
    assert.equal(await driver.evaluate("window.__marker"), 1, "breakpoint changes keep the document");
    // Editing a pair in a template updates the page.
    const pageFile = join(root, "src/routes/index.tsx");
    await writeFile(pageFile, (await readFile(pageFile, "utf8")).replace('Detail[p-2:4 data-k="p"]', 'Detail[p-3:4 data-k="p"]'));
    await waitFor(async () => Math.abs(await pad() - 3 * 4 * 1100 / 1280) < 0.05, "template pair HMR");
    console.log(`TESSELANE responsive dev (${driver.name}): breakpoint config HMR (CSS only, ids kept) and template pair HMR OK`);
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
