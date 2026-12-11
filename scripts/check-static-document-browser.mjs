import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { createTesselaneProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { staticDocumentFiles } from "../tests/helpers/static-document-fixture.mjs";
import { cdpDriver, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const measure = process.env.TESSELANE_STATIC_MEASURE === "1";
const devPort = await getFreePort();
const prodPort = await getFreePort();
const devOrigin = `http://localhost:${devPort}`;
const prodOrigin = `http://127.0.0.1:${prodPort}`;
const config = (baseStep) => `import react from "@tesselane/react";
  export default {
    integrations: [react()],
    site: { url: "https://example.com" },
    server: { port: ${devPort}, strictPort: true },
    css: { utilities: { spacing: { baseStep: ${baseStep} } } }
  };`;
const root = await createTesselaneProject(staticDocumentFiles, { config: config(4) });
const sidecar = join(root, "src/routes/document.server.ts");
const dist = join(root, "dist");
const children = [];
const browsers = [];
const failures = [];
let output = "";

function build() {
  const start = performance.now();
  execFileSync(process.execPath, [cli, "build"], { cwd: root });
  return Math.round(performance.now() - start);
}

async function serve(command, origin) {
  const child = spawn(process.execPath, [cli, command], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(prodPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", chunk => { output += String(chunk); });
  }
  await waitFor(async () => {
    const response = await fetch(origin, { headers: { accept: "text/html" } });
    await response.text();
    return response.ok;
  }, command + " server");
}

async function browser(options) {
  const driver = await cdpDriver(options);
  browsers.push(driver);
  return driver;
}

async function heading(driver, path, text) {
  await waitFor(() => driver.evaluate(
    `location.pathname === ${JSON.stringify(path)} &&
      document.querySelector("h1")?.textContent === ${JSON.stringify(text)}`
  ), `${path} containing ${text}`);
}

async function click(driver, text) {
  await driver.evaluate(`[...document.querySelectorAll("a")].find(a => a.textContent === ${JSON.stringify(text)}).click(); true`);
}

const isHydrated = "window.documentFixtureHydrated === true";
const noRuntime = `!window.documentFixtureHydrated &&
  !Object.keys(document.querySelector("#root")).some(key => key.startsWith("__reactContainer"))`;
const style = `(() => {
  const item = document.querySelector(".util-spacing");
  const css = getComputedStyle(item);
  const { x, y, width, height } = item.getBoundingClientRect();
  return { x, y, width, height, padding: css.padding, radius: css.borderRadius,
    background: getComputedStyle(document.querySelector("main")).backgroundColor };
})()`;

const bytes = (data) => ({
  raw: data.length,
  gzip: gzipSync(data).length,
  brotli: brotliCompressSync(data).length,
});
async function assetSizes(urls) {
  const paths = [...new Set(urls.map(url => new URL(url).pathname))];
  const sizes = await Promise.all(paths.map(path => readFile(join(dist, path)).then(bytes)));
  return sizes.reduce((sum, item) => ({
    raw: sum.raw + item.raw,
    gzip: sum.gzip + item.gzip,
    brotli: sum.brotli + item.brotli,
  }), { raw: 0, gzip: 0, brotli: 0 });
}

async function inspect(driver, path, hydrate) {
  await driver.goto(prodOrigin + path);
  if (hydrate) await waitFor(() => driver.evaluate(isHydrated), "React hydration");
  else assert.equal(await driver.evaluate(noRuntime), true);
  const scriptMs = (await driver.scriptDuration()) * 1000;
  const script = driver.requests.filter(item => item.type === "Script" || /\.m?js(\?|$)/.test(item.url));
  const css = driver.requests.filter(item => item.type === "Stylesheet");
  assert.ok(css.length);
  assert.ok(driver.requests.some(item => item.type === "Image" && new URL(item.url).pathname === "/mark.svg"));
  const data = {
    html: bytes(await readFile(join(dist, path, "index.html"))),
    css: await assetSizes(css.map(item => item.url)),
    js: await assetSizes(script.map(item => item.url)),
    requests: script.length,
    scriptMs,
    documentNodes: await driver.evaluate("document.querySelectorAll('*').length"),
    contentNodes: await driver.evaluate("document.querySelectorAll('#root *').length"),
  };
  const desktop = await driver.evaluate(style);
  assert.ok(Number.parseFloat(desktop.padding) > 0 && Number.parseFloat(desktop.radius) > 0);
  await driver.viewport(390);
  const mobile = await driver.evaluate(style);
  assert.notEqual(mobile.padding, desktop.padding);
  await driver.viewport(1280);
  const markup = await driver.evaluate("document.querySelector('#root').innerHTML");
  return { data, desktop, mobile, markup };
}

try {
  const buildTimes = { hydrated: [], document: [] };
  if (measure) {
    for (let trial = 0; trial < 3; trial++) {
      await writeFile(sidecar, 'export const hydration = "full";');
      buildTimes.hydrated.push(build());
      await writeFile(sidecar, 'export const hydration = "none";');
      buildTimes.document.push(build());
    }
  } else {
    build();
  }
  await serve("start", prodOrigin);
  const normal = await browser({ measure: true });
  const page = await browser({ measure: true });
  const hydrated = await inspect(normal, "/", true);
  const document = await inspect(page, "/document", false);
  assert.ok(hydrated.data.requests > 0);
  assert.equal(document.data.requests, 0);
  assert.ok(!page.requests.some(item => item.url.includes("/@vite/")));
  assert.deepEqual(document.desktop, hydrated.desktop);
  assert.equal(document.desktop.background, "rgb(240, 242, 244)");
  assert.deepEqual(document.mobile, hydrated.mobile);
  assert.equal(document.markup, hydrated.markup);
  if (measure) console.log("STATIC_DOCUMENT_METRICS " + JSON.stringify({
    hydrated: hydrated.data, document: document.data, buildTimes,
    viewport: { desktop: document.desktop, mobile: document.mobile },
  }));

  await normal.evaluate("window.navigationMarker = 1");
  await click(normal, "Interactive");
  await waitFor(() => normal.evaluate("document.querySelector('button')?.textContent === 'Count 0'"), "interactive route");
  await normal.evaluate("document.querySelector('button').click()");
  await waitFor(() => normal.evaluate("document.querySelector('button').textContent === 'Count 1'"), "button event");
  assert.equal(await normal.evaluate("window.navigationMarker"), 1);

  await click(normal, "Document");
  await heading(normal, "/document/", "Same content");
  assert.equal(await normal.evaluate("location.search + location.hash"), "?kept=1#content");
  assert.equal(await normal.evaluate(noRuntime), true);
  await normal.evaluate("history.back(); true");
  await waitFor(() => normal.evaluate("location.pathname === '/interactive' && window.documentFixtureHydrated"), "history back");
  await normal.evaluate("history.forward(); true");
  await heading(normal, "/document/", "Same content");
  assert.equal(await normal.evaluate(noRuntime), true);
  await normal.evaluate("location.reload(); true");
  await heading(normal, "/document/", "Same content");
  await normal.evaluate("location.hash = ''; true");
  await click(normal, "Jump");
  await waitFor(() => normal.evaluate("location.hash === '#content'"), "native anchor");
  await click(normal, "Note");
  await heading(normal, "/notes/blue", "blue /notes/blue / false");
  assert.equal(await normal.evaluate("document.title"), "Note blue");
  assert.equal(await normal.evaluate("getComputedStyle(document.querySelector('h1')).color"), "rgb(20, 40, 60)");
  assert.equal(await normal.evaluate(noRuntime), true);
  await click(normal, "Home");
  await waitFor(() => normal.evaluate("location.pathname === '/' && window.documentFixtureHydrated"), "hydrate after leaving document");

  await normal.goto(prodOrigin + "/live");
  await heading(normal, "/live", "Live SSR");
  await waitFor(() => normal.evaluate(isHydrated), "SSR hydration");
  await click(normal, "Document");
  await heading(normal, "/document/", "Same content");
  assert.equal(await normal.evaluate(noRuntime), true);

  const missing = await fetch(prodOrigin + "/missing", { headers: { accept: "text/html" } });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Missing document fixture/);
  const head = await fetch(prodOrigin + "/document", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");

  await serve("dev", devOrigin);
  await page.goto(devOrigin + "/");
  await waitFor(() => page.evaluate(isHydrated), "dev hydration");
  await click(page, "Document");
  await heading(page, "/document/", "Same content");
  assert.equal(await page.evaluate(noRuntime), true);
  await page.goto(devOrigin + "/notes/blue?ignored=1");
  await heading(page, "/notes/blue", "blue /notes/blue / false");
  assert.equal(await page.evaluate("document.title"), "Note blue");
  assert.equal(await page.evaluate("getComputedStyle(document.querySelector('h1')).color"), "rgb(20, 40, 60)");
  await page.goto(devOrigin + "/document");
  await heading(page, "/document", "Same content");
  const before = await page.evaluate(style);
  const documentFile = join(root, "src/document.tsx");
  await writeFile(documentFile, staticDocumentFiles["src/document.tsx"].replace("Same content", "Updated content"));
  await heading(page, "/document", "Updated content");
  await writeFile(join(root, "tesselane.config.ts"), config(8));
  await waitFor(async () => (await page.evaluate(style)).padding !== before.padding, "CSS config hot update");
  const added = join(root, "src/routes/added");
  await writeFile(added + ".server.ts", 'export const hydration = "none";');
  await writeFile(added + ".tsx", "export default () => <h1>Added document</h1>;");
  const addedUrl = devOrigin + "/added";
  await waitFor(async () => {
    const response = await fetch(addedUrl, { headers: { accept: "text/html" } });
    return response.ok && (await response.text()).includes("<h1>Added document</h1>");
  }, "new static document route available");
  // Route creation can reload the open document while it is navigating away.
  const addedPage = await browser();
  await addedPage.goto(addedUrl);
  await heading(addedPage, "/added", "Added document");
  assert.equal(await addedPage.evaluate(noRuntime), true);
  await rm(added + ".tsx");
  await heading(addedPage, "/added", "Missing document fixture");
  assert.deepEqual(normal.errors, []);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(addedPage.errors, []);
} catch (error) {
  console.error(output);
  failures.push(error);
}
const cleanup = await Promise.allSettled([
  ...browsers.map(driver => driver.close()),
  ...children.map(stop),
]);
for (const result of cleanup) if (result.status === "rejected") failures.push(result.reason);
try {
  await removeTesselaneProject(root);
} catch (error) {
  failures.push(error);
}
if (failures.length === 1) throw failures[0];
if (failures.length > 1) throw new AggregateError(failures, "Static document browser check failed");
console.log("Chromium static documents: network, rendering, navigation and dev updates passed");
