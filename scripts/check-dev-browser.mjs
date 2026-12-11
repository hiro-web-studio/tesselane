import assert from "node:assert/strict";
import {
  spawn,
  spawnSync,
} from "node:child_process";
import {
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

import {
  createTesselaneProject,
  removeTesselaneProject,
  repositoryRoot,
} from "../tests/helpers/project-fixture.mjs";

const chromium = process.env.CHROMIUM_PATH ?? "chromium";

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Cannot allocate a free port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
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

    await new Promise((resolvePromise) =>
      setTimeout(resolvePromise, 100)
    );
  }

  throw new Error(
    `${description} timed out${
      lastError instanceof Error
        ? `: ${lastError.message}`
        : ""
    }`
  );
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

      if (message.error) {
        handler?.reject(new Error(message.error.message));
      } else {
        handler?.resolve(message.result);
      }

      return;
    }

    for (const listener of listeners.get(message.method) ?? []) {
      listener(message.params);
    }
  });

  const opened = new Promise((resolvePromise, reject) => {
    socket.addEventListener("open", resolvePromise, {
      once: true,
    });
    socket.addEventListener("error", reject, {
      once: true,
    });
  });

  return {
    opened,

    send(method, params = {}) {
      const id = nextId++;

      return new Promise((resolvePromise, reject) => {
        pending.set(id, {
          resolve: resolvePromise,
          reject,
        });

        socket.send(JSON.stringify({
          id,
          method,
          params,
        }));
      });
    },

    on(method, listener) {
      const methodListeners = listeners.get(method) ?? [];
      methodListeners.push(listener);
      listeners.set(method, methodListeners);
    },

    close() {
      socket.close();
    },
  };
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;

  child.kill("SIGTERM");

  await Promise.race([
    new Promise((resolvePromise) =>
      child.once("exit", resolvePromise)
    ),
    new Promise((resolvePromise) =>
      setTimeout(resolvePromise, 1000)
    ),
  ]);

  if (child.exitCode === null) {
    child.kill("SIGKILL");
  }
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });

  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text
    );
  }

  return result.result.value;
}

async function waitForState(client, check, description) {
  return waitFor(async () => {
    const state = JSON.parse(
      await evaluate(
        client,
        `JSON.stringify({` +
          `href: location.href,` +
          `pathname: location.pathname,` +
          `search: location.search,` +
          `hash: location.hash,` +
          `heading: document.querySelector("h1")?.textContent,` +
          `count: document.querySelector("[data-count]")?.textContent,` +
          `loaderMessage: document.querySelector("[data-loader-message]")?.textContent,` +
          `domText: document.querySelector("[data-tesselane-dom=dev] p")?.textContent,` +
          `headingSize: document.querySelector("h1") && getComputedStyle(document.querySelector("h1")).fontSize,` +
          `headingMargin: document.querySelector("h1") && getComputedStyle(document.querySelector("h1")).marginTop,` +
          `headingColor: document.querySelector("h1") && getComputedStyle(document.querySelector("h1")).color,` +
          `domPadding: document.querySelector("[data-tesselane-dom=dev]") && getComputedStyle(document.querySelector("[data-tesselane-dom=dev]")).padding,` +
          `title: document.title,` +
          `serverMarker: document.querySelector("#root")?.hasAttribute("data-tsl-ssr"),` +
          `reactAttached: Object.keys(document.querySelector("#root") ?? {}).some((key) => key.startsWith("__reactContainer"))` +
        `})`
      )
    );

    return check(state) ? state : undefined;
  }, description);
}

async function click(client, selector) {
  await waitFor(async () => {
    const result = await evaluate(
      client,
      `(() => {` +
        `const element = document.querySelector(${JSON.stringify(selector)});` +
        `if (!element) return "missing";` +
        `element.dispatchEvent(new MouseEvent("click", {` +
          `bubbles: true, cancelable: true, button: 0` +
        `}));` +
        `return "clicked";` +
      `})()`
    );

    return result === "clicked";
  }, `browser control ${selector}`);
}

const firstHome =
  `import { useState } from "react";\n` +
  `import { Link } from "@tesselane/react";\n\n` +
  `export default function Home() {\n` +
  `  const [count, setCount] = useState(0);\n` +
  `  return (\n` +
  `    <section>\n` +
  `      <h1 className="demo-heading m-[2px] text-[#226688]">Fast Refresh v1</h1>\n` +
  `      <button id="color-variants" className="bg-black md:bg-gray-900 hover:bg-blue-600 text-white dark:text-blue-500 dark:hover:text-blue-400 border-transparent focus:border-red-500" style={{ borderStyle: "solid" }}>Color variants</button>\n` +
  `      <section className="section" data-spacing-fixture style={{ display: "grid", gridTemplateColumns: "1fr minmax(0, 1280px) 1fr", width: "100vw" }}>\n` +
  `        <div className="column column-2/3" style={{ gridColumn: "2 / 3", containerType: "inline-size" }}>\n` +
  `          <div className="row row-s/c">\n` +
  `            <h2 className="ui ui-heading p-1 m-1 rounded-lg">Title</h2>\n` +
  `            <p className="ui ui-detail p-4 m-4">Text</p>\n` +
  `            <span data-logical className="ps-1 mis-4 rounded-ss-sm">Logical</span>\n` +
  `          </div>\n` +
  `        </div>\n` +
  `      </section>\n` +
  `      <p data-count>{count}</p>\n` +
  `      <button id="increment" onClick={() => setCount((value) => value + 1)}>Increment</button>\n` +
  `      <Link id="query-link" to="/?mode=test#section">Query and hash</Link>\n` +
  `      <Link id="ssr-link" to="/live">Live SSR</Link>\n` +
  `      <Link id="generated-link" to="/generated">Generated route</Link>\n` +
  `      <Link id="error-link" to="/broken">Broken route</Link>\n` +
  `    </section>\n` +
  `  );\n` +
  `}\n`;

const secondHome = firstHome.replace(
  "Fast Refresh v1",
  "Fast Refresh v2"
).replace("m-[2px]", "m-[3px]").replace("text-[#226688]", "text-[#663399]");

const root = await createTesselaneProject({
  "src/routes/index.tsx": firstHome,
  "src/routes/__not-found.tsx":
    `export default function NotFound() {\n` +
    `  return <h1>Browser 404</h1>;\n` +
    `}\n`,
  "src/routes/__error.tsx":
    `import { Link } from "@tesselane/react";\n` +
    `export default function ErrorPage({ error }: { error: Error }) {\n` +
    `  return (\n` +
    `    <section role="alert">\n` +
    `      <h1>Boundary caught: {error.message}</h1>\n` +
    `      <Link id="recover-link" to="/broken?recover=1">Recover</Link>\n` +
    `    </section>\n` +
    `  );\n` +
    `}\n`,
  "src/routes/broken.tsx":
    `export default function Broken() {\n` +
    `  if (new URLSearchParams(location.search).get("recover") !== "1") {\n` +
    `    throw new Error("intentional route error");\n` +
    `  }\n` +
    `  return <h1>Boundary recovered</h1>;\n` +
    `}\n`,
  "src/routes/live.tsx":
    `import { tesselane } from "@tesselane/react/dom";\n` +
    `import { Link, useLoaderData } from "@tesselane/react";\n` +
    `import type { load } from "./live.server";\n` +
    `export const metadata = { title: "Development SSR v1" };\n` +
    `export default function Live() {\n` +
    `  const data = useLoaderData<typeof load>();\n` +
    `  return (\n` +
    `    <section>\n` +
    `      <h1>Development SSR v1</h1>\n` +
    '      {tesselane`Section[demo/spacing:card data-tesselane-dom="dev"]\n  Detail[] "DOM Hydration"`}\n' +
    `      <p data-loader-message>{data.message}</p>\n` +
    `      <Link id="home-from-ssr" to="/">Home</Link>\n` +
    `    </section>\n` +
    `  );\n` +
    `}\n`,
  "src/routes/live.server.ts":
    `import { defineLoader } from "tesselane/server";\n` +
    `export const render = "server";\n` +
    `const privateValue = "DEV_BROWSER_SERVER_ONLY";\n` +
    `export const load = defineLoader(async ({ response, url }) => {\n` +
    `  if (url.searchParams.has("secret")) throw new Error(privateValue);\n` +
    `  response.headers.set("x-development-loader", "active");\n` +
    `  return { message: "Development Loader v1" };\n` +
    `});\n`,
}, {
  config:
    `import { defineTesselaneConfig } from "tesselane/config";\n` +
    `import react from "@tesselane/react";\n` +
    `export default defineTesselaneConfig({\n` +
    `  integrations: [react()],\n` +
    `  css: { rules: { "demo-heading": { fontSize: "24px" }, "demo/spacing:card": { padding: "8px" } } },\n` +
    `  server: { port: __PORT__, strictPort: true },\n` +
    `});\n`,
});

const devPort = await getFreePort();
const debugPort = await getFreePort();
const profile = join(root, ".chromium-profile");
const processOutput = [];
const configFile = join(root, "tesselane.config.ts");

await writeFile(
  configFile,
  (await readFile(configFile, "utf8"))
    .replace("__PORT__", String(devPort)),
  "utf8"
);

const tesselaneCli = join(
  repositoryRoot,
  "packages",
  "tesselane",
  "dist",
  "cli",
  "index.js"
);

const generation = spawnSync(
  process.execPath,
  [
    tesselaneCli,
    "generate",
    "routes",
    "generated",
  ],
  {
    cwd: root,
    encoding: "utf8",
  }
);

assert.equal(generation.error, undefined);
assert.equal(
  generation.status,
  0,
  generation.stderr
);

const devServer = spawn(
  process.execPath,
  [tesselaneCli, "dev"],
  {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  }
);

devServer.stdout.on("data", (chunk) =>
  processOutput.push(String(chunk))
);
devServer.stderr.on("data", (chunk) =>
  processOutput.push(String(chunk))
);

let browser;
let client;

try {
  await waitFor(async () => {
    const response = await fetch(
      `http://localhost:${devPort}/`,
      { headers: { accept: "text/html" } }
    );

    return response.ok;
  }, "TESSELANE dev server");

  browser = spawn(
    chromium,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-extensions",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    {
      stdio: ["ignore", "ignore", "pipe"],
      shell: false,
    }
  );

  browser.stderr.on("data", (chunk) =>
    processOutput.push(String(chunk))
  );

  const page = await waitFor(async () => {
    const response = await fetch(
      `http://127.0.0.1:${debugPort}/json/list`
    );
    const pages = await response.json();
    return pages.find((item) => item.type === "page");
  }, "Chromium DevTools endpoint");

  client = createCdpClient(page.webSocketDebuggerUrl);
  await client.opened;

  const browserErrors = [];
  let loadEvents = 0;
  let viteConnections = 0;

  client.on("Page.loadEventFired", () => {
    loadEvents++;
  });
  client.on("Runtime.exceptionThrown", (params) => {
    browserErrors.push(
      params.exceptionDetails?.exception?.description ??
        params.exceptionDetails?.text ??
        "Browser exception"
    );
  });
  client.on("Runtime.consoleAPICalled", (params) => {
    if (params.type === "debug" && params.args[0]?.value === "[vite] connected.") {
      viteConnections++;
    }
    if (params.type === "error") {
      browserErrors.push(
        params.args
          .map((argument) =>
            argument.value ?? argument.description
          )
          .join(" ")
      );
    }
  });

  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Page.navigate", {
    url: `http://localhost:${devPort}/`,
  });

  await waitForState(
    client,
    (state) => state.heading === "Fast Refresh v1" && state.headingSize === "24px",
    "initial React render"
  );

  for (const [width, small, large] of [[1280, "4px", "16px"], [640, "2px", "8px"]]) {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width, height: 800, deviceScaleFactor: 1, mobile: width === 640,
    });
    for (const direction of ["ltr", "rtl"]) {
      const sizes = await waitFor(() => evaluate(client, `(() => {
        const section = document.querySelector("[data-spacing-fixture]");
        if (!section) return;
        section.dir = ${JSON.stringify(direction)};
        const column = section.querySelector(".column");
        if (column.getBoundingClientRect().width !== ${width}) return;
        const heading = getComputedStyle(column.querySelector("h2"));
        const detail = getComputedStyle(column.querySelector("p"));
        const logical = getComputedStyle(column.querySelector("[data-logical]"));
        return JSON.stringify([column.getBoundingClientRect().width, heading.paddingTop,
          heading.marginTop, detail.paddingTop, detail.marginTop,
          heading.borderTopLeftRadius, logical.paddingLeft, logical.paddingRight,
          logical.marginLeft, logical.marginRight,
          logical.borderTopLeftRadius, logical.borderTopRightRadius]);
      })()`), "spacing fixture at " + width + "px " + direction);
      const rtl = direction === "rtl";
      assert.deepEqual(JSON.parse(sizes), [
        width, small, small, large, large, "8px",
        rtl ? "0px" : small, rtl ? small : "0px",
        rtl ? "0px" : large, rtl ? large : "0px",
        rtl ? "0px" : "4px", rtl ? "4px" : "0px",
      ]);
      console.log("TESSELANE spacing computed", width, direction, sizes);
    }
  }
  await client.send("Emulation.clearDeviceMetricsOverride");

  async function readVariantColors(width, scheme) {
    return JSON.parse(await waitFor(() => evaluate(client, `(() => {
      const button = document.querySelector("#color-variants");
      if (!button || innerWidth !== ${width} || !matchMedia("(prefers-color-scheme: ${scheme})").matches) return;
      const style = getComputedStyle(button);
      return JSON.stringify([style.backgroundColor, style.color, style.borderTopColor]);
    })()`), "color variants at " + width + " " + scheme));
  }
  async function variantColors(width, scheme) {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width, height: 800, deviceScaleFactor: 1, mobile: false,
    });
    await client.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    return readVariantColors(width, scheme);
  }
  assert.deepEqual(await variantColors(1024, "light"),
    ["oklch(0.21 0.034 264.665)", "rgb(255, 255, 255)", "rgba(0, 0, 0, 0)"]);
  assert.deepEqual(await variantColors(640, "dark"),
    ["rgb(0, 0, 0)", "oklch(0.623 0.214 259.815)", "rgba(0, 0, 0, 0)"]);
  const [x, y] = JSON.parse(await evaluate(client, `JSON.stringify((() => {
    const button = document.querySelector("#color-variants");
    button.focus();
    const box = button.getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  })())`));
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  assert.equal(await evaluate(client, 'matchMedia("(hover: hover)").matches'), true);
  assert.deepEqual(await readVariantColors(640, "dark"),
    ["oklch(0.546 0.245 262.881)", "oklch(0.707 0.165 254.624)", "oklch(0.637 0.237 25.331)"]);
  console.log("TESSELANE dev browser: hover/focus/md/dark color computed styles OK");
  await client.send("Emulation.setEmulatedMedia", { features: [] });
  await client.send("Emulation.clearDeviceMetricsOverride");
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });

  await click(client, "#increment");
  await waitForState(
    client,
    (state) => state.count === "1",
    "state update"
  );

  const loadsBeforeRefresh = loadEvents;

  await writeFile(
    configFile,
    (await readFile(configFile, "utf8")).replace("24px", "28px"),
    "utf8"
  );
  await waitForState(
    client,
    (state) => state.headingSize === "28px" && state.count === "1",
    "generated stylesheet HMR with React state preserved"
  );
  assert.equal(loadEvents, loadsBeforeRefresh, "CSS HMR must keep the current document");

  const validConfig = await readFile(configFile, "utf8");
  await writeFile(configFile, validConfig.replace('"28px"', "false"), "utf8");
  await waitFor(
    () => evaluate(client, 'document.querySelector("vite-error-overlay")?.shadowRoot?.textContent?.includes("fontSize")'),
    "invalid CSS config diagnostic"
  );
  await writeFile(configFile, validConfig, "utf8");
  await waitFor(
    () => evaluate(client, '!document.querySelector("vite-error-overlay")'),
    "CSS config recovery"
  );
  assert.equal(loadEvents, loadsBeforeRefresh, "CSS config recovery must keep the current document");

  await writeFile(
    join(root, "src", "routes", "index.tsx"),
    secondHome,
    "utf8"
  );

  const refreshed = await waitForState(
    client,
    (state) =>
      state.heading === "Fast Refresh v2" &&
      state.headingMargin === "3px" &&
      state.headingColor === "rgb(102, 51, 153)" &&
      state.count === "1",
    "React Fast Refresh"
  );

  assert.equal(refreshed.count, "1");
  assert.equal(
    loadEvents,
    loadsBeforeRefresh,
    "Fast Refresh must not reload the document"
  );

  await click(client, "#query-link");

  const queryState = await waitForState(
    client,
    (state) =>
      state.search === "?mode=test" &&
      state.hash === "#section",
    "query and hash navigation"
  );

  assert.equal(queryState.pathname, "/");

  await evaluate(client, "history.back()");
  await waitForState(
    client,
    (state) => !state.search && !state.hash,
    "browser back"
  );

  await evaluate(client, "history.forward()");
  await waitForState(
    client,
    (state) =>
      state.search === "?mode=test" &&
      state.hash === "#section",
    "browser forward"
  );

  await evaluate(client, "history.back()");
  await waitForState(
    client,
    (state) => !state.search && !state.hash,
    "return to home"
  );

  const loadsBeforeSsr = loadEvents;
  const connectionsBeforeSsr = viteConnections;

  await click(client, "#ssr-link");

  await waitForState(
    client,
    (state) =>
      state.pathname === "/live" &&
      state.heading === "Development SSR v1" &&
      state.loaderMessage === "Development Loader v1" &&
      state.domText === "DOM Hydration" &&
      state.domPadding === "8px" &&
      state.title === "Development SSR v1" &&
      state.serverMarker === true &&
      state.reactAttached === true &&
      viteConnections > connectionsBeforeSsr,
    "development SSR hydration and Vite connection"
  );

  assert.ok(
    loadEvents > loadsBeforeSsr,
    "SSR navigation must request a new document"
  );

  const liveFile = join(
    root,
    "src",
    "routes",
    "live.tsx"
  );

  // The metadata edit reloads this document. Wait for its new Vite socket
  // so the following server-only edit can deliver its reload notification.
  const connectionsBeforeSsrEdit = viteConnections;
  await writeFile(
    liveFile,
    (await readFile(liveFile, "utf8"))
      .replaceAll(
        "Development SSR v1",
        "Development SSR v2"
      ),
    "utf8"
  );

  await waitForState(
    client,
    (state) =>
      state.heading === "Development SSR v2" &&
      state.title === "Development SSR v2" &&
      viteConnections > connectionsBeforeSsrEdit,
    "development SSR Fast Refresh and Vite reconnection"
  );

  const liveServerFile = join(
    root,
    "src",
    "routes",
    "live.server.ts"
  );

  await writeFile(
    liveServerFile,
    (await readFile(liveServerFile, "utf8"))
      .replace(
        "Development Loader v1",
        "Development Loader v2"
      ),
    "utf8"
  );

  await waitForState(
    client,
    (state) =>
      state.heading === "Development SSR v2" &&
      state.loaderMessage === "Development Loader v2" &&
      state.reactAttached === true,
    "development Loader update"
  );

  const refreshedSsr = await waitFor(async () => {
    const response = await fetch(
      `http://localhost:${devPort}/live`,
      { headers: { accept: "text/html" } }
    );
    const html = await response.text();

    if (
      response.headers.get("x-development-loader") !==
      "active"
    ) {
      return;
    }

    return html.includes("Development SSR v2") &&
      html.includes("Development Loader v2")
      ? html
      : undefined;
  }, "updated SSR request HTML");

  assert.match(
    refreshedSsr,
    /<title[^>]*>Development SSR v2<\/title>/
  );
  assert.doesNotMatch(
    refreshedSsr,
    /DEV_BROWSER_SERVER_ONLY/
  );

  const loadsBeforeSsgReturn = loadEvents;

  await click(client, "#home-from-ssr");
  await waitForState(
    client,
    (state) =>
      state.pathname === "/" &&
      state.heading === "Fast Refresh v2",
    "SPA return from SSR to SSG"
  );

  assert.equal(
    loadEvents,
    loadsBeforeSsgReturn,
    "Generated SSG routes should retain SPA navigation"
  );

  const loadsBeforeGeneratedRoute = loadEvents;

  await click(client, "#generated-link");
  await waitForState(
    client,
    (state) =>
      state.pathname === "/generated" &&
      state.heading === "Generated",
    "generated route SPA navigation"
  );

  assert.equal(
    loadEvents,
    loadsBeforeGeneratedRoute,
    "Generated route SPA navigation must not reload the document"
  );

  await evaluate(client, "history.back()");
  await waitForState(
    client,
    (state) =>
      state.pathname === "/" &&
      state.heading === "Fast Refresh v2",
    "return from generated route"
  );

  await click(client, "#error-link");
  await waitForState(
    client,
    (state) =>
      state.heading ===
        "Boundary caught: intentional route error",
    "Error Boundary fallback"
  );

  await click(client, "#recover-link");
  await waitForState(
    client,
    (state) =>
      state.heading === "Boundary recovered" &&
      state.search === "?recover=1",
    "Error Boundary reset"
  );

  await client.send("Page.navigate", {
    url: `http://localhost:${devPort}/`,
  });
  await waitForState(
    client,
    (state) => state.heading === "Fast Refresh v2",
    "home before route creation"
  );

  const loadsBeforeCreate = loadEvents;
  const addedFile = join(
    root,
    "src",
    "routes",
    "added.tsx"
  );

  await writeFile(
    addedFile,
    `export default function Added() {\n` +
      `  return <h1>Added route</h1>;\n` +
      `}\n`,
    "utf8"
  );

  await waitFor(
    () => loadEvents > loadsBeforeCreate,
    "full reload after route creation"
  );

  await client.send("Page.navigate", {
    url: `http://localhost:${devPort}/added`,
  });
  await waitForState(
    client,
    (state) => state.heading === "Added route",
    "created route"
  );

  const renamedFile = join(
    root,
    "src",
    "routes",
    "renamed.tsx"
  );
  const loadsBeforeRename = loadEvents;

  await rename(addedFile, renamedFile);
  await waitFor(
    () => loadEvents > loadsBeforeRename,
    "full reload after route rename"
  );
  await waitForState(
    client,
    (state) => state.heading === "Browser 404",
    "removed source URL after route rename"
  );

  await client.send("Page.navigate", {
    url: `http://localhost:${devPort}/renamed`,
  });
  await waitForState(
    client,
    (state) => state.heading === "Added route",
    "renamed route"
  );

  const loadsBeforeDelete = loadEvents;

  await rm(renamedFile);
  await waitFor(
    () => loadEvents > loadsBeforeDelete,
    "full reload after route deletion"
  );
  await waitForState(
    client,
    (state) => state.heading === "Browser 404",
    "deleted route"
  );

  const unexpectedErrors = browserErrors.filter(
    (message) =>
      !message.includes("intentional route error") &&
      !message.includes("TESSELANE rendering error") &&
      !message.includes("The above error occurred")
  );

  assert.ok(
    browserErrors.some((message) =>
      message.includes("intentional route error")
    ),
    "The intentional route error was not observed"
  );
  assert.deepEqual(unexpectedErrors, []);

  console.log("TESSELANE dev browser: Fast Refresh preserved state");
  console.log("TESSELANE dev browser: generated stylesheet updated without reloading");
  console.log("TESSELANE dev browser: request-time SSR and hydration OK");
  console.log("TESSELANE dev browser: Loader data reused and updated OK");
  console.log("TESSELANE dev browser: SSR edits and metadata refresh OK");
  console.log("TESSELANE dev browser: query/hash and history OK");
  console.log("TESSELANE dev browser: Error Boundary recovery OK");
  console.log("TESSELANE dev browser: generated route SPA navigation OK");
  console.log("TESSELANE dev browser: route create/rename/delete OK");
} catch (error) {
  console.error(processOutput.join(""));
  throw error;
} finally {
  client?.close();
  await stop(browser);
  await stop(devServer);
  await removeTesselaneProject(root);
}
