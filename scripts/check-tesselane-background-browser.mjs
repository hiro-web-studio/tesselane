import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const page = `import { tesselane } from "@tesselane/react/dom";
export default function Backgrounds() {
  return <main>
    <style>{\`
      html { scrollbar-width: none }
      body { margin: 0 }
      .wrapper.box { inline-size: 120px; block-size: 60px }
      .wrapper.text-box { inline-size: 200px }
      .ui.oversize { inline-size: 220px; block-size: 200px; flex: none; margin: 0 }
      .ui.fixture-sticky { flex: none; margin: 0; block-size: 20px; background: white }
      .rtl { direction: rtl }
      .vertical { writing-mode: vertical-rl }
    \`}</style>
    {tesselane\`
      Section[maxWidth="400"]
        +[box bg-linear-to-r/srgb:to-b/oklab from-red-500:blue-500 from-10%:20% via-yellow-500:none via-50% to-blue-500:red-500 to-90% data-k="linear"]
        +[box bg-radial-[circle_at_25%_25%] from-red-500 to-white data-k="radial"]
        +[box bg-conic-[from_30deg,red,blue] data-k="conic"]
        +[bg-linear-to-r from-red-500 via-yellow-500 to-blue-500]
          +[box bg-linear-to-r from-white to-black data-k="nested"]
        +[box bg-linear-to-r from-green-500 to-black data-k="sibling"]
        +[box bg-red-500 bg-[url("/a_tile.svg"),_url('/b_tile.svg')] bg-size-[cover,contain] bg-position-[left_top,right_bottom] data-k="images"]
        +[box bg-red-500 bg-none data-k="none"]
        +[box]
          Media[bg-[url("/a_tile.svg")] bg-cover bg-center object-contain data-k="image"] src="/b_tile.svg"
        +[text-box]
          Detail[whitespace-nowrap:pre-wrap data-k="white"] "A   B\\\\nC"
        +[box overflow-hidden data-k="hidden"]
          Detail[oversize] "large"
        +[box overflow-clip data-k="clip"]
          Detail[oversize] "large"
        +[box overflow-x-hidden overflow-y-auto data-k="scroll"]
          Detail[sticky inset-bs-0 fixture-sticky data-k="sticky"] "sticky"
          Detail[oversize] "large"
        +[box overflow-x-hidden overflow-y-auto rtl data-k="rtl"]
          Detail[oversize] "large"
        +[box vertical overflow-x-hidden overflow-y-auto data-k="vertical"]
          Detail[oversize] "large"
    \`}
  </main>;
}
`;

const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="${color}"/></svg>`;
const keys = (html) => [...html.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
const keyExpr = '[...document.querySelectorAll("[data-tsl-style]")].map(e => e.dataset.tslStyle)';
const hydration = 'Object.keys(document.querySelector("#root") ?? {}).some(key => key.startsWith("__reactContainer"))';
const selector = (key) => `[data-k="${key}"]`;
const css = (driver, key, property) => driver.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector(key))})).getPropertyValue(${JSON.stringify(property)})`);

async function check(driver) {
  assert.equal(await driver.evaluate('CSS.supports("overflow-inline", "clip") && CSS.supports("overflow-block", "auto")'), true);
  assert.equal(await driver.evaluate('typeof CSS.registerProperty'), "function");

  await driver.viewport(800);
  const linear = await css(driver, "linear", "background-image");
  assert.match(linear, /^linear-gradient\(/);
  assert.match(linear, /10%/);
  assert.match(linear, /50%/);
  assert.match(linear, /90%/);
  assert.equal(await css(driver, "linear", "--tsl-gradient-direction"), "to right in srgb");
  assert.match(await css(driver, "radial", "background-image"), /^radial-gradient\(circle at 25% 25%/);
  assert.match(await css(driver, "conic", "background-image"), /^conic-gradient\(/);
  assert.equal(await css(driver, "nested", "--tsl-gradient-via-stops"), "");
  assert.equal(await css(driver, "sibling", "--tsl-gradient-via-stops"), "");
  for (const key of ["linear", "radial", "conic"]) {
    const target = selector(key);
    const cssImage = await css(driver, key, "background-image");
    const rendered = await driver.screenshot(target);
    await driver.evaluate(`document.querySelector(${JSON.stringify(target)}).style.backgroundImage = ${JSON.stringify(cssImage)}`);
    assert.equal(await driver.screenshot(target), rendered, `${key} matches the same native CSS image`);
    await driver.evaluate(`document.querySelector(${JSON.stringify(target)}).style.backgroundImage = "none"`);
    assert.notEqual(await driver.screenshot(target), rendered, `${key} actually paints pixels`);
    await driver.evaluate(`document.querySelector(${JSON.stringify(target)}).style.removeProperty("background-image")`);
  }
  assert.equal(await css(driver, "white", "white-space"), "nowrap");
  await driver.viewport(1600);
  assert.equal(await css(driver, "linear", "--tsl-gradient-direction"), "to bottom in oklab");
  const desktopGradient = await css(driver, "linear", "background-image");
  assert.match(desktopGradient, /20%/);
  assert.doesNotMatch(desktopGradient, /50%/);
  assert.equal(await css(driver, "linear", "--tsl-gradient-via-stops"), "");
  assert.equal(await css(driver, "white", "white-space"), "pre-wrap");
  const text = await driver.evaluate(`(() => {
    const span = document.querySelector('[data-k=white]');
    const range = document.createRange();
    range.selectNodeContents(span);
    return [span.textContent, getComputedStyle(span).whiteSpace, new Set([...range.getClientRects()].map(rect => rect.top)).size];
  })()`);
  assert.deepEqual(text, ["A   B\nC", "pre-wrap", 2]);

  assert.match(await css(driver, "images", "background-image"), /a_tile\.svg.*b_tile\.svg/);
  assert.equal(await css(driver, "images", "background-size"), "cover, contain");
  assert.match(await css(driver, "images", "background-position"), /^0(?:px|%) 0(?:px|%), 100% 100%$/);
  assert.equal(await css(driver, "images", "background-color"), await css(driver, "none", "background-color"));
  assert.notEqual(await css(driver, "none", "background-color"), "rgba(0, 0, 0, 0)");
  assert.equal(await css(driver, "none", "background-image"), "none");
  assert.equal(await css(driver, "image", "object-fit"), "contain");
  // Every Media utility, the background included, is on the image itself.
  assert.match(await css(driver, "image", "background-image"), /a_tile\.svg/);
  assert.equal(await driver.evaluate('getComputedStyle(document.querySelector("[data-k=image]").parentElement).display'), "contents");

  const overflow = await driver.evaluate(`(() => {
    const get = key => document.querySelector('[data-k="' + key + '"]');
    const read = key => { const style = getComputedStyle(get(key)); return [style.overflowX, style.overflowY] };
    const hidden = get("hidden");
    const clip = get("clip");
    const scroll = get("scroll");
    hidden.scrollTop = clip.scrollTop = scroll.scrollTop = 35;
    return { hidden: hidden.scrollTop, clip: clip.scrollTop, scroll: scroll.scrollTop,
      offset: get("sticky").getBoundingClientRect().top - scroll.getBoundingClientRect().top,
      ltr: read("scroll"), rtl: read("rtl"), vertical: read("vertical"), rtlDirection: getComputedStyle(get("rtl")).direction };
  })()`);
  assert.deepEqual(overflow, {
    hidden: 35, clip: 0, scroll: 35, offset: 0, ltr: ["hidden", "auto"], rtl: ["hidden", "auto"],
    vertical: ["auto", "hidden"], rtlDirection: "rtl",
  });
}

const devPort = await getFreePort();
const startPort = await getFreePort();
const root = await createTesselaneProject({
  "src/routes/index.tsx": page, "src/routes/ssr.tsx": page,
  "src/routes/ssr.server.ts": 'export const render = "server";\n',
  "public/a_tile.svg": svg("red"), "public/b_tile.svg": svg("blue"),
}, { config: `import react from "@tesselane/react";
export default { integrations: [react()], server: { port: ${devPort}, strictPort: true } };` });
let server;
let dev;
const output = [];
try {
  await inProject(root, buildStaticSite);
  server = spawn(process.execPath, [join(repositoryRoot, "packages/tesselane/dist/cli/index.js"), "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(startPort) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => output.push(String(chunk)));
  const origin = `http://127.0.0.1:${startPort}`;
  const html = await waitFor(async () => {
    const response = await fetch(origin + "/ssr");
    return response.ok && response.text();
  }, "production SSR");
  const expected = keys(html);
  assert.ok(expected.length > 0);
  assert.deepEqual(expected, keys(await readFile(join(root, "dist/index.html"), "utf8")));
  let verified = 0;
  for (const [name, launch] of drivers()) {
    let driver;
    try { driver = await launch?.(); }
    catch (error) {
      console.log(`TESSELANE backgrounds (${name}) NOT VERIFIED: ${error.message.split("\n")[0]}`);
      continue;
    }
    if (!driver) {
      console.log(`TESSELANE backgrounds (${name}) NOT VERIFIED: driver unavailable`);
      continue;
    }
    try {
      for (const path of ["/", "/ssr"]) {
        await driver.goto(origin + path);
        await waitFor(() => driver.evaluate(hydration), "React hydration");
        assert.deepEqual(await driver.evaluate(keyExpr), expected);
        await check(driver);
      }
      assert.deepEqual(driver.errors, []);
      verified++;
      console.log(`TESSELANE backgrounds (${name}): gradient pixels, isolated stops, images, logical overflow, sticky, whitespace and SSG/SSR hydration OK`);
    } finally { await driver.close(); }
  }
  assert.ok(verified, "at least one browser verified");
  dev = await inProject(root, startDevServer);
  const driver = await drivers()[0][1]();
  try {
    await driver.viewport(800);
    await driver.goto(`http://localhost:${devPort}/`);
    await waitFor(async () => (await css(driver, "linear", "--tsl-gradient-direction")) === "to right in srgb", "initial dev gradient");
    await writeFile(join(root, "src/routes/index.tsx"), page.replace("bg-linear-to-r/srgb", "bg-linear-to-l/oklch"));
    await waitFor(async () => (await css(driver, "linear", "--tsl-gradient-direction")) === "to left in oklch", "gradient HMR");
    console.log(`TESSELANE backgrounds (${driver.name}): gradient HMR OK`);
  } finally { await driver.close(); }
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await dev?.close();
  await stop(server);
  await removeTesselaneProject(root);
}
