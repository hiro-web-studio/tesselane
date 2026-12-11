// Browser check for the STEP 2 utility families (typography, borders,
// shadows and rings, opacity, gap): TESSELANE DSL elements are compared with
// elements styled by the real Tailwind CSS v4.3.5 output, by computed style,
// at the 1280px reference width (and with md, dark, hover, and focus), in
// SSG, SSR + hydration, and the development server (config HMR).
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
import { tailwindCss, tailwindVersion } from "../tests/helpers/tailwind-reference.mjs";

const chromium = process.env.CHROMIUM_PATH ?? "chromium";
const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

const typography = ["fontSize", "lineHeight", "fontWeight", "letterSpacing"];
const borders = ["Top", "Right", "Bottom", "Left"].flatMap((side) =>
  ["Width", "Style", "Color"].map((part) => `border${side}${part}`));
const effects = ["boxShadow", "opacity", "color", "backgroundColor"];
const radius = ["borderTopLeftRadius", "borderBottomRightRadius"];
const spacing = ["rowGap", "columnGap", "paddingTop", "paddingLeft", "marginTop", "marginLeft", "display"];
/** Values that scale with the column below the reference width (cqi). */
const scaled = [...typography, ...spacing.slice(0, -1)];

/** [UI name, classes, compared properties]. */
const cases = [
  ["Detail", "text-xl font-bold tracking-wide", typography],
  ["Detail", "text-sm leading-6 tracking-tighter font-light", typography],
  ["Detail", "text-2xl/7 font-black", typography],
  ["Detail", "leading-none text-4xl", typography],
  ["Detail", "text-[22px] font-[550] -tracking-wide leading-[1.2]", typography],
  ["Detail", "text-9xl text-red-500", [...typography, "color"]],
  ["Detail", "text-xs md:text-xl md:leading-8 dark:font-bold", typography],
  ["Detail", "text-xl md:leading-6", typography],
  ["Detail", "border", borders],
  ["Detail", "border-2 border-dashed border-red-500", borders],
  ["Detail", "border-x-4 border-y-2 border-dotted border-blue-500 rounded-lg", [...borders, ...radius]],
  ["Detail", "border-s-2 border-e-8 border-double border-t border-t-green-500", borders],
  ["Detail", "border md:border-4 md:border-dashed dark:border-red-500", borders],
  ["Detail", "border-2 border-none", borders],
  ["Detail", "shadow-md inset-shadow-sm ring-2 ring-red-500 inset-ring-2 inset-ring-blue-500", effects],
  ["Detail", "shadow-xl/20", effects],
  ["Detail", "shadow-lg shadow-red-500/50", effects],
  ["Detail", "ring ring-inset ring-blue-500/50", effects],
  ["Detail", "shadow-[0_0_2px_red] inset-shadow-xs inset-shadow-red-500", effects],
  ["Detail", "shadow-2xl shadow-none ring-4", effects],
  ["Detail", "shadow-sm md:shadow-lg dark:ring-2 dark:ring-red-500", effects],
  ["Detail", "opacity-50 bg-black/50 text-white", effects],
  ["Detail", "opacity-[.67] text-blue-500/25", effects],
  ["Button", "shadow-sm hover:shadow-lg hover:ring-2 hover:ring-blue-500 opacity-75 hover:opacity-100 text-base hover:text-lg border-0", [...effects, ...typography, ...borders]],
  ["Button", "border-0 focus:border-2 focus:border-solid focus:border-red-500 focus:ring-4 focus:ring-red-500/50 focus:font-bold", [...effects, ...borders, "fontWeight"]],
  ["Wrapper", "gap-4 p-4 m-2", spacing],
  ["Wrapper", "gap-x-2 gap-y-[3px] ps-1 md:gap-8", spacing],
  ["Wrapper", "gap-px m-px p-0.5 shadow-sm text-lg", [...spacing, "boxShadow", "fontSize"]],
  // Arbitrary values keep their units: equal to Tailwind at every width.
  ["Wrapper", "p-[16px] m-[1rem] gap-[2rem] gap-x-[length:1.5rem]", spacing, { fixed: true }],
  ["Detail", "text-[20px] leading-[28px] p-[percentage:2%] -mx-[length:4px]", [...typography, "paddingTop", "marginLeft", "marginRight"], { fixed: true }],
  ["Detail", "text-[1.25rem] p-[min(2cqi,16px)] m-[calc(1rem_+_2px)]", ["fontSize", "paddingTop", "marginTop"], { fixed: true }],
];

const dsl = cases.map(([name, classes], index) => {
  const attributes = `${classes} data-case="${index}"${name === "Button" ? ` id="dsl-${index}"` : ""}`;
  return name === "Wrapper"
    ? `          +[${attributes}]\n            Detail[] "Case ${index}"\n            Detail[] "Case ${index}"`
    // Case 14 holds an inline text: effect variables must not reach it.
    : `          ${name}[${attributes}] "Case ${index === 14 ? "{[font-normal]14}" : index}"`;
}).join("\n");

const page = `
import { tesselane } from "@tesselane/react/dom";
export default function Utilities() {
  return (
    <main>
      <style>{"html { scrollbar-width: none } body { margin: 0 }"}</style>
      {tesselane\`
        Section[data-side="dsl"]
${dsl}
        Section[data-side="grid"]
          Layout1[gap-x-8]
            "1 2",
            R1[]
              Detail[data-grid="a"] "A"
            R2[]
              Detail[data-grid="b"] "B"
      \`}
    </main>
  );
}
`;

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
    if (!message.id) {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      return;
    }
    const handler = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) handler?.reject(new Error(message.error.message));
    else handler?.resolve(message.result);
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
  const result = await client.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  }
  return result.result.value;
}

async function viewport(width, scheme = "light") {
  await client.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  await waitFor(() => evaluate(`innerWidth === ${width} && matchMedia("(prefers-color-scheme: ${scheme})").matches`),
    `viewport ${width} ${scheme}`);
}

/** Computed values of a case; empty box-shadow layers are dropped. */
const read = (side, index, properties) => evaluate(`JSON.stringify((() => {
  const element = document.querySelector('[data-side="${side}"] [data-case="${index}"]');
  const s = getComputedStyle(element);
  const layers = (value) => {
    const out = [];
    let depth = 0, start = 0;
    for (let i = 0; i < value.length; i++) {
      if (value[i] === "(") depth++;
      else if (value[i] === ")") depth--;
      else if (value[i] === "," && depth === 0) { out.push(value.slice(start, i).trim()); start = i + 1; }
    }
    out.push(value.slice(start).trim());
    return out.filter((layer) => !/^rgba\\(0, 0, 0, 0\\) 0px 0px( 0px)?( 0px)?$/.test(layer) && layer !== "none").join(", ") || "none";
  };
  // cqi lengths carry float noise (28.0001px); compare at 0.01px.
  const round = (value) => value.replace(/-?\\d+\\.\\d+px/g, (length) => Number(parseFloat(length).toFixed(2)) + "px");
  return Object.fromEntries(${JSON.stringify(properties)}.map((property) =>
    [property, round(property === "boxShadow" ? layers(s.boxShadow) : s[property])]));
})())`).then(JSON.parse);

async function compareAll(label, { scale = 1 } = {}) {
  for (const [index, [, classes, properties, options]] of cases.entries()) {
    const compared = scale === 1 || options?.fixed ? properties : properties.filter((property) => !scaled.includes(property));
    const [ours, tailwind] = await Promise.all([read("dsl", index, compared), read("tw", index, compared)]);
    assert.deepEqual(ours, tailwind, `${label}: ${classes}`);
  }
}

/** Adds the Tailwind-styled reference elements to the open page. */
async function injectTailwind() {
  // The same tags and classes styled by Tailwind's own CSS, injected at
  // runtime so the TESSELANE scanner never sees them.
  const css = await tailwindCss(cases.flatMap(([, classes]) => classes.split(" ")));
  await evaluate(`(() => {
    const style = document.createElement("style");
    // TESSELANE's default Button CSS sets background: transparent; zero specificity so utilities still win.
    style.textContent = ":where([data-side=tw] button){background-color:transparent}" + ${JSON.stringify(css)};
    document.head.append(style);
    const host = document.createElement("div");
    host.dataset.side = "tw";
    for (const [index, [name, classes]] of ${JSON.stringify(cases)}.entries()) {
      const element = document.createElement(name === "Button" ? "button" : name === "Wrapper" ? "div" : "p");
      element.className = classes;
      element.dataset.case = index;
      element.textContent = "Case " + index;
      // TESSELANE's base CSS makes an explicit Wrapper a flex column.
      if (name === "Wrapper") element.style.cssText = "display: flex; flex-direction: column";
      host.append(element);
    }
    document.body.append(host);
  })()`);
}

async function open(url) {
  await client.send("Page.navigate", { url });
  await waitFor(() => evaluate(
    "document.readyState === 'complete' && !!document.querySelector('[data-side=dsl] [data-case]') && " +
    "Object.keys(document.querySelector('#root') ?? {}).some((key) => key.startsWith('__reactContainer'))"
  ), "load " + url);
}

async function hoverState(side, index) {
  const selector = JSON.stringify(`[data-side="${side}"] [data-case="${index}"]`);
  const [x, y] = JSON.parse(await evaluate(`JSON.stringify((() => {
    const element = document.querySelector(${selector});
    element.scrollIntoView({ block: "center" });
    const box = element.getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  })())`));
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await waitFor(() => evaluate(`document.querySelector(${selector}).matches(":hover")`), `hover ${side}`);
  const state = await read(side, index, cases[index][2]);
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  return state;
}

async function checkPage(label) {
  await injectTailwind();

  // TESSELANE needs no Preflight: a bare border is visible.
  await viewport(1280);
  assert.deepEqual(await read("dsl", 8, ["borderTopStyle", "borderTopWidth"]), { borderTopStyle: "solid", borderTopWidth: "1px" });

  for (const scheme of ["light", "dark"]) {
    await viewport(1280, scheme);
    await compareAll(`${label} 1280 ${scheme}`);
    await viewport(640, scheme);
    // Below the reference width TESSELANE scales sizes with the column.
    await compareAll(`${label} 640 ${scheme}`, { scale: 0.5 });
  }
  await viewport(640);
  const [small, reference] = await Promise.all([read("dsl", 0, ["fontSize"]), read("tw", 0, ["fontSize"])]);
  assert.equal(Number.parseFloat(small.fontSize), Number.parseFloat(reference.fontSize) / 2, "text-xl at 640px");
  const gap = await Promise.all([read("dsl", 25, ["rowGap"]), read("tw", 25, ["rowGap"])]);
  assert.equal(Number.parseFloat(gap[0].rowGap), Number.parseFloat(gap[1].rowGap) / 2, "gap-4 at 640px");

  // Hover and focus.
  await viewport(1280);
  const hover = cases.findIndex(([, classes]) => classes.includes("hover:"));
  const hovered = [await hoverState("dsl", hover), await hoverState("tw", hover)];
  assert.deepEqual(hovered[0], hovered[1], `${label} hover`);
  assert.notEqual(hovered[0].opacity, "0.75", "hover applied");
  const focus = cases.findIndex(([, classes]) => classes.includes("focus:"));
  const focused = [];
  for (const side of ["dsl", "tw"]) {
    await evaluate(`document.querySelector('[data-side="${side}"] [data-case="${focus}"]').focus()`);
    focused.push(await read(side, focus, cases[focus][2]));
  }
  assert.deepEqual(focused[0], focused[1], `${label} focus`);
  assert.equal(focused[0].borderTopWidth, "2px", "focus applied");
  await evaluate("document.activeElement?.blur()");

  // Effect variables stay on the element.
  const inherited = JSON.parse(await evaluate(`JSON.stringify((() => {
    const element = document.querySelector('[data-side="dsl"] [data-case="14"]');
    const s = getComputedStyle(element.querySelector(".ui-inline"));
    return [s.boxShadow, s.getPropertyValue("--tsl-ring-color"), s.getPropertyValue("--tsl-shadow").trim(),
      getComputedStyle(element).getPropertyValue("--tsl-ring-color").trim(),
      getComputedStyle(element.parentElement).getPropertyValue("--tsl-ring-color").trim()];
  })())`));
  assert.equal(inherited[0], "none", "box-shadow does not inherit");
  assert.equal(inherited[1], "", "--tsl-ring-color does not inherit");
  assert.equal(inherited[2], "0 0 #0000", "--tsl-shadow falls back to its initial value");
  assert.notEqual(inherited[3], "", "the element itself has the ring color");
  assert.equal(inherited[4], "", "the Cmp-UI carries no utility variables");

  // Grid gap: the layout stays a grid and the columns are 2.5cqi apart.
  const grid = JSON.parse(await evaluate(`JSON.stringify((() => {
    const dom = document.querySelector('[data-side="grid"] tesselane-dom');
    const [a, b] = dom.querySelectorAll("tsl-column");
    return [getComputedStyle(dom).display, b.getBoundingClientRect().left - a.getBoundingClientRect().right];
  })())`));
  assert.equal(grid[0], "grid");
  assert.ok(Math.abs(grid[1] - 32) < 0.05, `grid column gap ${grid[1]}`);
}

const output = [];
let browser;
let server;
let dev;
let root;
let profile;

try {
  const port = await getFreePort();
  const devPort = await getFreePort();
  const debugPort = await getFreePort();
  // `tesselane start` serves SSG pages next to an SSR route.
  root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/ssr.tsx": page,
    "src/routes/ssr.server.ts": 'export const render = "server";\n',
  }, {
    config: [
      'import { defineTesselaneConfig } from "tesselane/config";',
      'import react from "@tesselane/react";',
      "export default defineTesselaneConfig({",
      "  integrations: [react()],",
      "  css: { utilities: { fontWeight: { bold: 700 } } },",
      `  server: { port: ${devPort}, strictPort: true },`,
      "});",
    ].join("\n"),
  });
  await inProject(root, buildStaticSite);
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => output.push(String(chunk)));
  server.stderr.on("data", (chunk) => output.push(String(chunk)));
  const origin = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await fetch(origin + "/ssr")).ok, "production server");

  profile = await mkdtemp(join(tmpdir(), "tesselane-chromium-"));
  browser = spawn(chromium, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    // A hover-capable fine pointer, so (hover: hover) variants are testable.
    "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
    "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const target = await waitFor(async () =>
    (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((item) => item.type === "page"), "DevTools");
  client = createCdpClient(target.webSocketDebuggerUrl);
  await client.opened;
  const consoleErrors = [];
  client.on("Runtime.exceptionThrown", (params) => consoleErrors.push(params.exceptionDetails?.text));
  client.on("Runtime.consoleAPICalled", (params) => {
    if (params.type === "error") consoleErrors.push(params.args.map((arg) => arg.value ?? arg.description).join(" "));
  });
  await client.send("Page.enable");
  await client.send("Runtime.enable");

  // --- SSG ---------------------------------------------------------
  await open(origin + "/");
  await checkPage("SSG");
  console.log(`TESSELANE utilities browser: SSG — ${cases.length} cases match Tailwind CSS ${tailwindVersion} ` +
    "(1280 light/dark incl. md, 640, hover, focus); no Preflight needed; effect variables do not inherit; grid gap OK");

  // --- SSR + hydration ---------------------------------------------
  const serverHtml = await (await fetch(origin + "/ssr")).text();
  await open(origin + "/ssr");
  const serverIds = [...serverHtml.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
  const liveIds = JSON.parse(await evaluate(
    'JSON.stringify([...document.querySelectorAll("[data-tsl-style]")].map((element) => element.dataset.tslStyle))'
  ));
  assert.ok(serverIds.length >= cases.length);
  assert.deepEqual(liveIds, serverIds, "hydration keeps the server identifiers");
  const ssgIds = [...(await readFile(join(root, "dist/index.html"), "utf8")).matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(serverIds, ssgIds, "SSG and SSR identifiers match");
  const serverDom = /<section data-side="dsl"[\s\S]*?<\/section>/.exec(serverHtml)[0];
  assert.equal(await evaluate('document.querySelector(\'section[data-side="dsl"]\').outerHTML'), serverDom);
  await checkPage("SSR");
  assert.deepEqual(consoleErrors, [], "no hydration or runtime errors");
  console.log("TESSELANE utilities browser: SSR HTML equals the hydrated DOM; SSG/SSR ids match; parity holds after hydration");

  // --- development: config HMR -------------------------------------
  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  // Vite reloads once while optimizing dependencies on a cold start.
  await open(devOrigin + "/");
  await sleep(1500);
  await open(devOrigin + "/");
  await viewport(1280);
  await evaluate("window.__marker = 1");
  const style = (index, property) => evaluate(
    `getComputedStyle(document.querySelector('[data-side="dsl"] [data-case="${index}"]')).${property}`);
  const id = (index) => evaluate(`document.querySelector('[data-side="dsl"] [data-case="${index}"]').dataset.tslStyle`);
  assert.equal(await style(0, "fontSize"), "20px");
  assert.equal(await style(0, "fontWeight"), "700");
  const before = await id(0);

  // Changing token values updates the CSS only.
  const configFile = join(root, "tesselane.config.ts");
  await writeFile(configFile, (await readFile(configFile, "utf8")).replace(
    "fontWeight: { bold: 700 }",
    'spacing: { referenceWidth: 640 }, fontWeight: { bold: 800 }, fontSize: { referenceWidth: 1280, xl: 24 }, ' +
      'letterSpacing: { wide: "0.1em" }, shadow: { md: "0 0 0 3px red" }'
  ));
  await waitFor(async () => (await style(0, "fontSize")) === "24px", "fontSize config HMR");
  assert.equal(await style(0, "fontWeight"), "800");
  assert.equal(await style(0, "letterSpacing"), "2.4px");
  assert.equal(await style(14, "boxShadow").then((value) => value.includes("rgb(255, 0, 0) 0px 0px 0px 3px")), true);
  assert.equal(await id(0), before, "identifiers do not change");
  // The spacing scale doubled (640px reference): standard values follow it,
  // arbitrary values keep their units.
  const gapCase = cases.findIndex(([, classes]) => classes === "gap-4 p-4 m-2");
  assert.equal(await style(gapCase, "paddingTop"), "32px");
  const arbitrary = cases.findIndex(([, classes]) => classes.startsWith("text-[20px]"));
  assert.equal(await style(arbitrary, "fontSize"), "20px");
  assert.equal(await style(arbitrary - 1, "paddingTop"), "16px");
  assert.equal(await style(arbitrary - 1, "rowGap"), "32px");
  assert.equal(await evaluate("window.__marker"), 1, "a value change keeps the document");

  // A new token name turns a kept class into a utility.
  const pageFile = join(root, "src/routes/index.tsx");
  await writeFile(pageFile, (await readFile(pageFile, "utf8")).replace("text-xl font-bold tracking-wide", "text-xl font-bold tracking-wide shadow-card"));
  await waitFor(async () => evaluate('document.querySelector(\'[data-side="dsl"] [data-case="0"]\').classList.contains("shadow-card")'), "unknown class kept");
  await writeFile(configFile, (await readFile(configFile, "utf8")).replace('shadow: { md:', 'shadow: { card: "0 0 0 5px blue", md:'));
  await waitFor(async () => evaluate(
    '!document.querySelector(\'[data-side="dsl"] [data-case="0"]\').classList.contains("shadow-card") && ' +
    'getComputedStyle(document.querySelector(\'[data-side="dsl"] [data-case="0"]\')).boxShadow.includes("5px")'
  ), "classification change reload");
  console.log("TESSELANE utilities dev browser: token value HMR (CSS only, ids kept) and new-token reclassification OK");
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  client?.close();
  await stop(browser);
  await dev?.close();
  await stop(server);
  if (profile) await rm(profile, { recursive: true, force: true });
  if (root) await removeTesselaneProject(root);
}
