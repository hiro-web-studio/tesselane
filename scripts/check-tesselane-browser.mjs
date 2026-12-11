// Browser check for the TESSELANE DOM structure and aggregated utility CSS:
// computed-style parity with the one-class-per-utility output, cqi
// references, layout, hydration, and development updates.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "../tests/helpers/project-fixture.mjs";

const chromium = process.env.CHROMIUM_PATH ?? "chromium";
const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePromise(port));
    });
  });
}

async function waitFor(check, description, attempts = 100) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(100);
  }
  throw new Error(description + " timed out" + (lastError ? ": " + lastError.message : ""));
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([new Promise((r) => child.once("exit", r)), sleep(1000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function createCdpClient(socketUrl) {
  const socket = new WebSocket(socketUrl);
  const pending = new Map();
  const listeners = new Map();
  let nextId = 1;
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) {
      const handler = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) handler?.reject(new Error(message.error.message));
      else handler?.resolve(message.result);
      return;
    }
    for (const listener of listeners.get(message.method) ?? []) listener(message.params);
  });
  return {
    opened: new Promise((resolvePromise, reject) => {
      socket.addEventListener("open", resolvePromise, { once: true });
      socket.addEventListener("error", reject, { once: true });
    }),
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolvePromise, reject) => {
        pending.set(id, { resolve: resolvePromise, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, listener) {
      listeners.set(method, [...(listeners.get(method) ?? []), listener]);
    },
    close() {
      socket.close();
    },
  };
}

let client;

async function evaluate(expression) {
  const result = await client.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  }
  return result.result.value;
}

async function open(url) {
  await client.send("Page.navigate", { url });
  await waitFor(async () => evaluate(
    "document.readyState === 'complete' && Object.keys(document.querySelector('#root') ?? {})" +
      ".some((key) => key.startsWith('__reactContainer'))"
  ), "load " + url);
}

async function viewport(width, { scheme = "light" } = {}) {
  await client.send("Emulation.setDeviceMetricsOverride", {
    width, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await client.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: scheme }],
  });
  await waitFor(() => evaluate(
    `innerWidth === ${width} && matchMedia("(prefers-color-scheme: ${scheme})").matches`
  ), `viewport ${width} ${scheme}`);
}

const homePage = `
import { tesselane } from "@tesselane/react/dom";

const pairs = [
  "p-4 mx-2 rounded-lg bg-blue-500 text-white",
  "p-1 m-1 rounded-tl-xl text-red-500 border-l-red-500",
  "ps-1 mis-4 rounded-ss-sm bg-black/50",
  "bg-black md:bg-gray-900 hover:bg-blue-600 text-white dark:text-blue-500 dark:hover:text-blue-400 border-transparent focus:border-red-500",
];

export default function Home() {
  return (
    <main>
      <style>{"body { margin: 0 } main { inline-size: 100% }"}</style>
      {tesselane\`
        Section[data-case="dsl"]
          Layout1[]
            "1",
            R1[]
              +[]
                +[p-4 mx-2 rounded-lg bg-blue-500 text-white data-pair="wrapper"]
                  Heading2[p-1 m-1 rounded-tl-xl text-red-500 border-l-red-500 data-pair="heading"] "見出し"
                  Detail[ps-1 mis-4 rounded-ss-sm bg-black/50 data-pair="logical"] "論理方向"
                  Button[bg-black md:bg-gray-900 hover:bg-blue-600 text-white dark:text-blue-500 dark:hover:text-blue-400 border-transparent focus:border-red-500 id="dsl-button" data-pair="button"] "Variants"
              -[data-row="inline"]
                Detail[data-item="a"] "A"
                Detail[data-item="b"] "B"
              -[data-row="wrapped"]
                +[]
                  Detail[data-item="c"] "C"
                  Detail[data-item="d"] "D"
                +[]
                  Detail[data-item="e"] "E"
      \`}
      <div data-case="jsx" style={{ containerType: "inline-size" }}>
        <div className={pairs[0]} data-pair="wrapper" style={{ display: "flex", flexDirection: "column" }}>
          <h2 className="p-1 m-1 rounded-tl-xl text-red-500 border-l-red-500" data-pair="heading">見出し</h2>
          <p className="ps-1 mis-4 rounded-ss-sm bg-black/50" data-pair="logical">論理方向</p>
          {/* A DSL Button has the default Button CSS (padding: 0); match it so only the utilities are compared. */}
          <button id="jsx-button" style={{ padding: 0 }} className="bg-black md:bg-gray-900 hover:bg-blue-600 text-white dark:text-blue-500 dark:hover:text-blue-400 border-transparent focus:border-red-500" data-pair="button">Variants</button>
        </div>
      </div>
    </main>
  );
}
`;

// JSX keeps the one-class-per-utility output, so the classes above must be
// static for the scanner; spell the wrapper classes out once more.
const homeSource = homePage.replace("className={pairs[0]}", 'className="p-4 mx-2 rounded-lg bg-blue-500 text-white"');

const cqPage = `
import { tesselane } from "@tesselane/react/dom";
export default function Cq() {
  return (
    <main>
      <style>{"body { margin: 0 }"}</style>
      {tesselane\`
        Section[data-case="full"]
          Detail[p-1 data-cq="p1"] "p-1"
          Detail[p-4 ps-1 data-cq="p4"] "p-4"
        Section[data-case="nested"]
          Layout1[]
            "1 2",
            R1[p-4 data-col="outer1"]
              Detail[p-4 data-cq="d1"] "1"
            R2[data-col="outer2"]
              Layout2[]
                "1",
                R1[p-4 data-col="inner"]
                  Detail[p-4 rounded-card data-cq="d2"] "2"
      \`}
    </main>
  );
}
`;

const config = (port, utilities = "") => `
import { defineTesselaneConfig } from "tesselane/config";
import react from "@tesselane/react";
export default defineTesselaneConfig({
  integrations: [react()],
  css: { utilities: { ${utilities} } },
  server: { port: ${port}, strictPort: true },
});
`;

const pairState = `JSON.stringify(Object.fromEntries(["dsl", "jsx"].map((name) => [name,
  [...document.querySelectorAll('[data-case="' + name + '"] [data-pair]')].map((element) => {
    const s = getComputedStyle(element);
    return [element.dataset.pair, [
      s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft,
      s.marginTop, s.marginRight, s.marginBottom, s.marginLeft,
      s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius,
      s.color, s.backgroundColor, s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor,
    ]];
  })])))`;

async function compareWithLegacy(label) {
  const state = JSON.parse(await evaluate(pairState));
  assert.equal(state.dsl.length, 4, label);
  assert.deepEqual(state.dsl, state.jsx, `${label}: aggregated vs one class per utility`);
}

async function checkParity() {
  for (const [width, scheme] of [[1280, "light"], [640, "light"], [1024, "dark"], [640, "dark"]]) {
    await viewport(width, { scheme });
    for (const direction of ["ltr", "rtl"]) {
      await evaluate(`document.documentElement.dir = ${JSON.stringify(direction)}`);
      await compareWithLegacy(`${width} ${scheme} ${direction}`);
    }
  }
  await evaluate("document.documentElement.dir = 'ltr'");

  // Hover and focus.
  await viewport(640, { scheme: "dark" });
  for (const id of ["dsl-button", "jsx-button"]) {
    const [x, y] = JSON.parse(await evaluate(`JSON.stringify((() => {
      const box = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })())`));
    await evaluate(`document.getElementById(${JSON.stringify(id)}).focus()`);
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    const colors = await waitFor(() => evaluate(`(() => {
      const element = document.getElementById(${JSON.stringify(id)});
      if (!element.matches(":hover")) return;
      const s = getComputedStyle(element);
      return [s.backgroundColor, s.color, s.borderTopColor].join(" | ");
    })()`), id + " hover state").catch(async (error) => {
      throw new Error(error.message + " " + await evaluate(`JSON.stringify([matchMedia("(hover: hover)").matches,
        document.elementFromPoint(${x}, ${y})?.outerHTML.slice(0, 120), ${x}, ${y}, innerHeight, scrollY])`));
    });
    if (colors !== "oklch(0.546 0.245 262.881) | oklch(0.707 0.165 254.624) | oklch(0.637 0.237 25.331)") {
      throw new Error(id + " hover + focus: " + colors + " " + await evaluate(`JSON.stringify((() => {
        const element = document.getElementById(${JSON.stringify(id)});
        const rules = [];
        const walk = (list, media) => { for (const rule of list) {
          if (rule.cssRules && rule.media) walk(rule.cssRules, media + " " + rule.media.mediaText);
          else if (rule.selectorText && /hover/.test(rule.selectorText + media)) rules.push([media, rule.selectorText, element.matches(rule.selectorText), rule.style.cssText]);
        } };
        for (const sheet of document.styleSheets) walk(sheet.cssRules, "");
        return [matchMedia("(hover: hover)").matches, element.className, element.dataset.tslStyle, rules];
      })())`));
    }
  }
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  await viewport(1280);

  // Color variables do not inherit into descendants.
  const variables = JSON.parse(await evaluate(`JSON.stringify([
    getComputedStyle(document.querySelector('[data-case="dsl"] [data-pair="wrapper"]')).getPropertyValue("--tsl-bg-color"),
    getComputedStyle(document.querySelector('[data-case="dsl"] [data-pair="heading"]')).getPropertyValue("--tsl-bg-color"),
    getComputedStyle(document.querySelector('[data-case="dsl"] [data-pair="heading"]').parentElement).getPropertyValue("--tsl-bg-color"),
  ])`));
  // Registered properties compute to the color itself.
  assert.match(variables[0].trim(), /^oklch\(62\.3% 0?\.214 259\.815\)$/);
  assert.deepEqual(variables.slice(1), ["", ""], "descendants do not inherit --tsl-* colors");
}

async function checkLayout() {
  const boxes = JSON.parse(await evaluate(`JSON.stringify(Object.fromEntries(
    [...document.querySelectorAll("[data-item]")].map((element) => {
      const box = element.getBoundingClientRect();
      return [element.dataset.item, [Math.round(box.left), Math.round(box.top)]];
    })))`));
  // The signed wrapper arranges its direct UI children.
  assert.equal(boxes.a[1], boxes.b[1], "inline wrapper arranges direct UI horizontally");
  assert.ok(boxes.a[0] < boxes.b[0]);
  // Explicit wrappers are placement units: side by side, stacking inside.
  assert.ok(boxes.d[1] > boxes.c[1], "a Wrapper stacks its UI");
  assert.equal(boxes.c[1], boxes.e[1], "nested wrappers in an inline wrapper sit side by side");
  assert.ok(boxes.c[0] < boxes.e[0]);
}

async function checkCq(origin, path, referenceWidth) {
  await open(origin + path);
  const measure = () => evaluate(`JSON.stringify((() => {
    const width = (selector) => {
      const element = document.querySelector(selector);
      const s = getComputedStyle(element);
      return element.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
        - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
    };
    const pad = (selector, side = "Top") => parseFloat(getComputedStyle(document.querySelector(selector))["padding" + side]);
    return {
      viewport: innerWidth,
      full: width('[data-case="full"] tsl-column'),
      p1: pad('[data-cq="p1"]'), p4: pad('[data-cq="p4"]'),
      p4Left: pad('[data-cq="p4"]', "Left"), p4Right: pad('[data-cq="p4"]', "Right"),
      outer1: width('[data-col="outer1"]'), outer1Pad: pad('[data-col="outer1"]'), d1: pad('[data-cq="d1"]'),
      outer2: width('[data-col="outer2"]'), inner: width('[data-col="inner"]'),
      innerPad: pad('[data-col="inner"]'), d2: pad('[data-cq="d2"]'),
      d2Radius: getComputedStyle(document.querySelector('[data-cq="d2"]')).borderTopLeftRadius,
    };
  })())`);
  const close = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) < 0.05, `${label}: ${actual} vs ${expected}`);
  const step = 4 * 100 / referenceWidth / 100;
  const results = [];

  for (const width of [referenceWidth, referenceWidth / 2]) {
    await viewport(width);
    for (const direction of ["ltr", "rtl"]) {
      await evaluate(`document.documentElement.dir = ${JSON.stringify(direction)}`);
      const m = JSON.parse(await measure());
      assert.equal(m.full, width, "a full-width column");
      // Spacing numbers are px at the reference width and scale with the column.
      close(m.p1, 4 * width / referenceWidth, "p-1");
      close(m.p4, 16 * width / referenceWidth, "p-4");
      // ps-1 is the inline start: left in LTR, right in RTL.
      close(direction === "ltr" ? m.p4Left : m.p4Right, 4 * width / referenceWidth, "ps-1");
      close(direction === "ltr" ? m.p4Right : m.p4Left, 16 * width / referenceWidth, "p-4 end side");
      // A column's own utilities refer to the nearest ancestor container (here
      // none, so the viewport); its descendants refer to the column.
      close(m.outer1Pad, 4 * step * width, "column's own p-4");
      close(m.d1, 4 * step * m.outer1, "descendant of the column");
      // A nested column is a nested container: its own p-4 uses the outer
      // column, its descendants use the nested column.
      close(m.innerPad, 4 * step * m.outer2, "nested column's own p-4");
      close(m.d2, 4 * step * m.inner, "descendant of the nested column");
      results.push(`${width}px ${direction}: p-1 ${m.p1.toFixed(3)}px, p-4 ${m.p4.toFixed(3)}px`);
    }
  }
  await evaluate("document.documentElement.dir = 'ltr'");
  return results;
}

const output = [];
const consoleErrors = [];
let browser;
let production;
let dev;
const roots = [];
let profile;

try {
  const productionPort = await getFreePort();
  const devPort = await getFreePort();
  const widePort = await getFreePort();
  const debugPort = await getFreePort();
  const files = {
    "src/routes/index.tsx": homeSource,
    "src/routes/ssr.tsx": homeSource,
    "src/routes/ssr.server.ts": 'export const render = "server";\n',
    "src/routes/cq.tsx": cqPage,
  };
  const root = await createTesselaneProject(files, { config: config(devPort, 'radius: { card: "9px" }') });
  const wideRoot = await createTesselaneProject(files, {
    config: config(widePort, "spacing: { referenceWidth: 1408 }"),
  });
  roots.push(root, wideRoot);

  await inProject(root, buildStaticSite);
  await inProject(wideRoot, buildStaticSite);

  const startServer = (directory, port) => {
    const child = spawn(process.execPath, [cli, "start"], {
      cwd: directory,
      env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => output.push(String(chunk)));
    child.stderr.on("data", (chunk) => output.push(String(chunk)));
    return child;
  };
  production = startServer(root, productionPort);
  const wide = startServer(wideRoot, widePort);
  const origin = `http://127.0.0.1:${productionPort}`;
  const wideOrigin = `http://127.0.0.1:${widePort}`;
  await waitFor(async () => (await fetch(origin + "/ssr")).ok, "production server");
  await waitFor(async () => (await fetch(wideOrigin + "/ssr")).ok, "1408 server");

  profile = await mkdtemp(join(tmpdir(), "tesselane-chromium-"));
  browser = spawn(chromium, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    // A hover-capable fine pointer, so (hover: hover) variants are testable.
    "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
    "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const page = await waitFor(async () =>
    (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json())
      .find((item) => item.type === "page"), "DevTools");
  client = createCdpClient(page.webSocketDebuggerUrl);
  await client.opened;
  client.on("Runtime.exceptionThrown", (params) => consoleErrors.push(params.exceptionDetails?.text));
  client.on("Runtime.consoleAPICalled", (params) => {
    if (params.type === "error") consoleErrors.push(params.args.map((arg) => arg.value ?? arg.description).join(" "));
  });
  await client.send("Page.enable");
  await client.send("Runtime.enable");

  // --- production SSG ------------------------------------------------
  await open(origin + "/");
  await viewport(1280);
  await checkParity();
  await checkLayout();
  console.log("TESSELANE browser: SSG computed styles match the one-class output (LTR/RTL, md, dark, hover, focus)");
  console.log("TESSELANE browser: implicit and explicit wrapper layout OK; color variables do not inherit");

  // --- production SSR + hydration -----------------------------------
  const serverHtml = await (await fetch(origin + "/ssr")).text();
  await open(origin + "/ssr");
  const serverIds = [...serverHtml.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
  const liveIds = JSON.parse(await evaluate(
    'JSON.stringify([...document.querySelectorAll("[data-tsl-style]")].map((element) => element.dataset.tslStyle))'
  ));
  assert.ok(serverIds.length >= 4);
  assert.deepEqual(liveIds, serverIds, "hydration keeps the server identifiers");
  const serverDom = /<section data-case="dsl"[\s\S]*?<\/section>/.exec(serverHtml)[0];
  assert.equal(await evaluate('document.querySelector(\'section[data-case="dsl"]\').outerHTML'), serverDom);
  await checkParity();
  console.log("TESSELANE browser: SSR HTML equals the hydrated DOM; parity holds after hydration");

  // --- cqi references ----------------------------------------------
  for (const line of await checkCq(origin, "/cq", 1280)) console.log("TESSELANE cqi 1280:", line);
  assert.equal(await evaluate(
    'getComputedStyle(document.querySelector(\'[data-cq="d2"]\')).borderTopLeftRadius'
  ), "9px", "configured radius token");
  for (const line of await checkCq(wideOrigin, "/cq", 1408)) console.log("TESSELANE cqi 1408:", line);
  await stop(wide);

  assert.deepEqual(consoleErrors, [], "no hydration or runtime errors");

  // --- development: HMR -------------------------------------------
  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  // Vite reloads once while optimizing dependencies on a cold start.
  await open(devOrigin + "/cq");
  await sleep(1500);
  await open(devOrigin + "/cq");
  await viewport(1280);
  await evaluate("window.__marker = 1");
  const devPad = () => evaluate('getComputedStyle(document.querySelector(\'[data-cq="p1"]\')).paddingTop');
  const devId = () => evaluate('document.querySelector(\'[data-cq="p1"]\').dataset.tslStyle');
  assert.equal(await devPad(), "4px");
  const idBefore = await devId();

  // Editing a template class recompiles the module and the stylesheet.
  const cqFile = join(root, "src/routes/cq.tsx");
  await writeFile(cqFile, (await readFile(cqFile, "utf8")).replace('Detail[p-1 data-cq="p1"]', 'Detail[p-2 data-cq="p1"]'));
  await waitFor(async () => (await devPad()) === "8px", "template class HMR");
  assert.equal(await evaluate("window.__marker"), 1, "template edits do not reload the document");

  // Changing a configured value updates only the CSS: identifiers stay.
  const configFile = join(root, "tesselane.config.ts");
  const idAfterEdit = await devId();
  assert.notEqual(idAfterEdit, idBefore);
  await writeFile(configFile, (await readFile(configFile, "utf8")).replace("radius:", "spacing: { referenceWidth: 640 }, radius:"));
  await waitFor(async () => (await devPad()) === "16px", "config value HMR");
  assert.equal(await devId(), idAfterEdit);
  assert.equal(await evaluate("window.__marker"), 1, "a value change keeps the document");

  // A change that turns a class into a utility recompiles the templates.
  await writeFile(cqFile, (await readFile(cqFile, "utf8")).replace("rounded-card", "rounded-pill"));
  await waitFor(async () => evaluate('document.querySelector(\'[data-cq="d2"]\').classList.contains("rounded-pill")'), "unknown class kept");
  await writeFile(configFile, (await readFile(configFile, "utf8")).replace('card: "9px"', 'card: "9px", pill: "999px"'));
  await waitFor(async () => evaluate(
    '!document.querySelector(\'[data-cq="d2"]\').classList.contains("rounded-pill") && ' +
    'getComputedStyle(document.querySelector(\'[data-cq="d2"]\')).borderTopLeftRadius === "999px"'
  ), "classification change reload");
  console.log("TESSELANE dev browser: template HMR, CSS-only config update, and reclassification reload OK");
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  client?.close();
  await stop(browser);
  await dev?.close();
  await stop(production);
  if (profile) await rm(profile, { recursive: true, force: true });
  for (const root of roots) await removeTesselaneProject(root);
}
