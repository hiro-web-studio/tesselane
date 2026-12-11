import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { islandFiles, publicLabel } from "../tests/helpers/islands-fixture.mjs";
import { createTesselaneProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { cdpDriver, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const devPort = await getFreePort();
const prodPort = 4173;
const devOrigin = `http://localhost:${devPort}`;
const prodOrigin = `http://localhost:${prodPort}`;
const config = (baseStep) => `import react from "@tesselane/react";
  export default { integrations: [react()], server: { port: ${devPort}, strictPort: true },
    css: { utilities: { spacing: { baseStep: ${baseStep} } } } };`;
const root = await createTesselaneProject(islandFiles, { config: config(4) });
const measure = process.env.TESSELANE_ISLAND_MEASURE === "1";
const dist = join(root, "dist");
const children = [];
let output = "";
let driver;

function build(cwd = root) {
  const start = performance.now();
  execFileSync(process.execPath, [cli, "build"], { cwd });
  return Math.round(performance.now() - start);
}

async function serve(command, origin) {
  const child = spawn(process.execPath, [cli, command], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(prodPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { output += String(chunk); });
  await waitFor(async () => {
    const response = await fetch(origin, { headers: { accept: "text/html" } });
    await response.text();
    return response.ok;
  }, command + " server");
}

const ready = count => `document.querySelectorAll("button[data-ready]").length === ${count}`;
const pageHydrated = "window.pageHydrated === true";
const textAt = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
async function button(driver, index) {
  await driver.evaluate(`document.querySelectorAll("button")[${index}].click(); true`);
}
async function clickLink(driver, name) {
  await driver.evaluate(`[...document.querySelectorAll("a")].find(a => a.textContent === ${JSON.stringify(name)}).click(); true`);
}
async function pathReady(driver, path, condition) {
  await waitFor(() => driver.evaluate(`location.pathname === ${JSON.stringify(path)} && (${condition})`), path + " ready");
}

const bytes = data => ({ raw: data.length, gzip: gzipSync(data).length, brotli: brotliCompressSync(data).length });
async function assets(paths) {
  const result = { raw: 0, gzip: 0, brotli: 0 };
  for (const path of paths) {
    const size = bytes(await readFile(join(dist, path)));
    for (const name of Object.keys(result)) result[name] += size[name];
  }
  return result;
}

async function sample(path, expected, roots) {
  const browser = await cdpDriver({ measure: true });
  try {
    await browser.goto(prodOrigin + path);
    if (expected) await pathReady(browser, path, ready(expected));
    assert.equal(await browser.evaluate(pageHydrated), path === "/full");
    assert.deepEqual(browser.errors, []);
    const scripts = browser.requests.filter(item => item.type === "Script" || /\.m?js(\?|$)/.test(item.url));
    const css = browser.requests.filter(item => item.type === "Stylesheet" || /\.css(\?|$)/.test(item.url));
    const paths = list => [...new Set(list.map(item => new URL(item.url).pathname))];
    const jsPaths = paths(scripts);
    const hydrated = roots ? '[data-tsl-island] *' : path === "/full" ? '#root *' : 'noscript[data-absent]';
    if (expected) {
      assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('button')).color"), "rgb(14, 54, 94)");
      const counts = await browser.evaluate(`[...document.querySelectorAll("button")].map(button => button.textContent)`);
      assert.deepEqual(counts, ["Count 2", "Copy snippet", "Count 2"]);
    }
    return {
      html: bytes(await readFile(join(dist, path, "index.html"))),
      css: await assets(paths(css)),
      js: await assets(jsPaths),
      requests: scripts.length,
      jsPaths,
      scriptMs: (await browser.scriptDuration()) * 1000,
      readyMs: await browser.evaluate('Math.max(0, ...[...document.querySelectorAll("button[data-ready]")].map(node => Number(node.dataset.ready)))'),
      dom: await browser.evaluate('document.querySelectorAll("*").length'),
      hydratedDom: await browser.evaluate(`document.querySelectorAll(${JSON.stringify(hydrated)}).length`),
    };
  } finally {
    await browser.close();
  }
}

async function compareBuilds() {
  const common = Object.fromEntries(Object.entries(islandFiles).filter(([file]) =>
    !file.startsWith("src/routes/") || file.startsWith("src/routes/__")));
  const results = { full: [], islands: [] };
  for (const [mode, page] of [["full", "full"], ["islands", "both"]]) {
    const files = { ...common, "src/routes/index.tsx": islandFiles[`src/routes/${page}.tsx`] };
    if (mode === "islands") files["src/routes/index.server.ts"] = islandFiles["src/routes/both.server.ts"];
    const fixture = await createTesselaneProject(files);
    try {
      for (let iteration = 0; iteration < 3; iteration++) results[mode].push(build(fixture));
    } finally {
      await removeTesselaneProject(fixture);
    }
  }
  return results;
}

try {
  const mixedBuildMs = build();
  await serve("preview", prodOrigin);
  const full = [];
  const islands = [];
  for (let iteration = 0; iteration < (measure ? 3 : 1); iteration++) {
    full.push(await sample("/full", 3, false));
    islands.push(await sample("/both", 3, true));
  }
  const zero = await sample("/plain", 0, false);
  assert.equal(zero.requests, 0);
  assert.equal(islands[0].hydratedDom, 3);
  assert.ok(islands[0].jsPaths.some(path => full[0].jsPaths.includes(path)), "Full and Islands share React chunks");
  assert.ok(!islands[0].jsPaths.some(path => /\/(?:routes|full)-/.test(path)), "Islands skip Full page and router");
  if (measure) console.log("ISLAND_METRICS " + JSON.stringify({ full, islands, zero, mixedBuildMs, buildMs: await compareBuilds() }));

  driver = await cdpDriver({ measure: true });
  await driver.goto(prodOrigin + "/full");
  await waitFor(() => driver.evaluate(pageHydrated), "Full");
  await driver.evaluate("window.navigationProbe = 1");
  await clickLink(driver, "Home");
  await pathReady(driver, "/", "window.navigationProbe === 1");
  await clickLink(driver, "Both");
  await pathReady(driver, "/both", ready(3));
  assert.equal(await driver.evaluate("window.navigationProbe"), undefined);
  assert.equal(await driver.evaluate(pageHydrated), false);
  const buttonIds = await driver.evaluate('[...document.querySelectorAll("button")].map(node => node.id)');
  assert.equal(new Set(buttonIds).size, 3);
  assert.equal(await driver.evaluate('document.querySelector("button").title'), publicLabel);
  await driver.evaluate('document.querySelector("button").focus()');
  await button(driver, 0);
  await waitFor(() => driver.evaluate(textAt("Count 3")), "counter click");
  assert.equal(await driver.evaluate('document.activeElement === document.querySelector("button")'), true);
  assert.match(await driver.evaluate('document.querySelectorAll("button")[2].textContent'), /Count 2/);
  await driver.allowClipboard(prodOrigin);
  const copyPoint = await driver.evaluate(`(() => {
    const button = document.querySelectorAll("button")[1];
    button.scrollIntoView({ block: "center" });
    const rect = button.getBoundingClientRect();
    return [rect.x + rect.width / 2, rect.y + rect.height / 2];
  })()`);
  await driver.click(...copyPoint);
  await waitFor(() => driver.evaluate(textAt("Copied")), "copy");
  assert.equal(await driver.evaluate("navigator.clipboard.readText()"), "Shared snippet");
  await clickLink(driver, "Counter page");
  await pathReady(driver, "/counter", ready(1));
  assert.equal(await driver.evaluate("location.search + location.hash"), "?q=one#body");
  assert.equal(await driver.evaluate("document.title"), "Interactive document");
  await driver.evaluate("history.back(); true");
  await pathReady(driver, "/both", ready(3));
  await driver.evaluate("history.forward(); true");
  await pathReady(driver, "/counter", ready(1));
  await driver.evaluate('location.reload(); true');
  await pathReady(driver, "/counter", ready(1));
  await clickLink(driver, "Plain");
  await pathReady(driver, "/plain", '!document.querySelector("script")');
  await clickLink(driver, "Copy page");
  await pathReady(driver, "/copy", ready(1));
  await clickLink(driver, "Full");
  await pathReady(driver, "/full", pageHydrated);
  const missing = await fetch(prodOrigin + "/missing", { headers: { accept: "text/html" } });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Missing island fixture/);

  await serve("dev", devOrigin);
  await driver.goto(devOrigin + "/counter");
  await pathReady(driver, "/counter", ready(1));
  // Vite can reload the first dev document after optimizing react-dom/client.
  await waitFor(() => driver.evaluate(`(() => {
    const counter = document.querySelector("button[data-ready]");
    if (counter?.textContent === "Count 2" && !counter.dataset.testClicked) {
      counter.dataset.testClicked = "true";
      counter.click();
    }
    return counter?.textContent === "Count 3";
  })()`), "dev counter click");
  await writeFile(join(root, "src/islands/Counter.tsx"), islandFiles["src/islands/Counter.tsx"].replace("Count {number}", "Total {number}"));
  await waitFor(() => driver.evaluate(`${textAt("Total 2")} && ${ready(1)}`), "island source HMR");
  await writeFile(join(root, "src/Body.tsx"), islandFiles["src/Body.tsx"].replace("Shared body", "Updated body"));
  await waitFor(() => driver.evaluate(`${textAt("Updated body")} && ${ready(1)}`), "static body HMR");
  await writeFile(join(root, "src/islands/Counter.module.css"), ".counter { color: rgb(21, 40, 50); }");
  await waitFor(() => driver.evaluate(`getComputedStyle(document.querySelector('button')).color === 'rgb(21, 40, 50)' && ${ready(1)}`), "island CSS HMR");
  const spacing = "getComputedStyle(document.querySelector('.util-spacing')).padding";
  const old = await driver.evaluate(spacing);
  await writeFile(join(root, "tesselane.config.ts"), config(8));
  await waitFor(async () => (await driver.evaluate(spacing)) !== old, "config HMR");
  // Adding routes reloads open dev documents. Open the new route in a fresh
  // browser so its navigation cannot race a reload of the previous route.
  await driver.close();
  driver = undefined;
  await writeFile(join(root, "src/islands/Extra.tsx"), islandFiles["src/islands/Copy.tsx"]);
  await writeFile(join(root, "src/routes/new.server.ts"), 'export const hydration = "islands";');
  await writeFile(join(root, "src/routes/new.tsx"), islandFiles["src/routes/copy.tsx"].replaceAll("islands/Copy", "islands/Extra"));
  const newUrl = devOrigin + "/new";
  await waitFor(async () => {
    const response = await fetch(newUrl, { headers: { accept: "text/html" } });
    return response.ok && (await response.text()).includes("data-tsl-island");
  }, "new island route available");
  driver = await cdpDriver({ measure: true });
  await driver.goto(newUrl);
  await pathReady(driver, "/new", ready(1));
  await writeFile(join(root, "src/routes/new.tsx"), islandFiles["src/routes/empty.tsx"]);
  await waitFor(() => driver.evaluate('!document.querySelector("[data-tsl-island]")'), "island removal");
  await rm(join(root, "src/islands/Extra.tsx"));
  await rm(join(root, "src/routes/new.tsx"));
  await rm(join(root, "src/routes/new.server.ts"));
  await waitFor(() => driver.evaluate(textAt("Missing island fixture")), "route removal");
  assert.deepEqual(driver.errors, []);
} catch (error) {
  console.error(output);
  if (driver) {
    console.error("Browser errors:", driver.errors);
    console.error("Current document:", await driver.evaluate(
      "({ url: location.href, heading: document.querySelector('h1')?.textContent })"
    ).catch(() => undefined));
  }
  throw error;
} finally {
  try {
    await driver?.close();
  } finally {
    try {
      await Promise.all(children.map(stop));
    } finally {
      await removeTesselaneProject(root);
    }
  }
}
console.log("Chromium islands: isolated roots, props, CSS, clipboard, navigation, zero JS, and dev updates passed");
