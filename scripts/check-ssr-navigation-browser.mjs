// Browser check for SSR-to-SSR SPA navigation. The same scenario runs
// against `tesselane dev` and the production Node server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  startDevServer,
} from "../packages/tesselane/dist/core/vite.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "../tests/helpers/project-fixture.mjs";
import { apiFiles } from "../tests/helpers/ssr-api-fixture.mjs";
import {
  functionFiles,
  functionPages,
  functionSecret,
} from "../tests/helpers/ssr-functions-fixture.mjs";
import {
  navigationConfig,
  navigationFiles,
  navigationSecret,
} from "../tests/helpers/ssr-navigation-fixture.mjs";

const chromium = process.env.CHROMIUM_PATH ?? "chromium";
const cli = join(
  repositoryRoot,
  "packages",
  "tesselane",
  "dist",
  "cli",
  "index.js"
);

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Cannot allocate a port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
    });
  });
}

const sleep = (ms) =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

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

  throw new Error(
    description + " timed out" +
      (lastError instanceof Error
        ? ": " + lastError.message
        : "")
  );
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;

  child.kill("SIGTERM");

  await Promise.race([
    new Promise((resolvePromise) =>
      child.once("exit", resolvePromise)
    ),
    sleep(1000),
  ]);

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

  return {
    opened: new Promise((resolvePromise, reject) => {
      socket.addEventListener("open", resolvePromise, {
        once: true,
      });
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
      const methodListeners = listeners.get(method) ?? [];
      methodListeners.push(listener);
      listeners.set(method, methodListeners);
    },
    close() {
      socket.close();
    },
  };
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

const output = [];
const uncaught = [];
let browser;
let client;
let production;
let dev;
let root;
let profile;

function ignoreGoneRequest(error) {
  if (!/Invalid InterceptionId/.test(String(error))) throw error;
}

const requests = [];
const canceled = [];
let forceProtocolError = false;

function documentRequests() {
  return requests.filter((request) => request.type === "Document");
}

function dataRequests() {
  return requests.filter(
    (request) => request.headers["x-tesselane-data"] === "1"
  );
}

async function readState() {
  return JSON.parse(
    await evaluate(
      client,
      `JSON.stringify({` +
        `path: location.pathname + location.search + location.hash,` +
        `h1: document.querySelector("h1")?.textContent ?? null,` +
        `id: document.querySelector("[data-id]")?.textContent ?? null,` +
        `q: document.querySelector("[data-q]")?.textContent ?? null,` +
        `run: document.querySelector("[data-run]")?.textContent ?? null,` +
        `cookie: document.querySelector("[data-cookie]")?.textContent ?? null,` +
        `slow: document.querySelector("[data-slow]")?.textContent ?? null,` +
        `error: document.querySelector("[data-error-message]")?.textContent ?? null,` +
        `title: document.title,` +
        `description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? null,` +
        `ssr: document.querySelector("#root")?.hasAttribute("data-tsl-ssr") ?? false,` +
        `marker: window.__marker ?? null,` +
        `attached: Object.keys(document.querySelector("#root") ?? {}).some((key) => key.startsWith("__reactContainer"))` +
      `})`
    )
  );
}

async function waitForState(check, description) {
  let last;

  try {
    return await waitFor(async () => {
      last = await readState();
      return check(last) ? last : undefined;
    }, description);
  } catch (error) {
    throw new Error(
      `${error.message}; last state: ${JSON.stringify(last)}`
    );
  }
}

async function click(href) {
  const result = await evaluate(
    client,
    `(() => {` +
      `const link = document.querySelector('a[href="${href}"]');` +
      `if (!link) return "missing";` +
      `link.dispatchEvent(new MouseEvent("click", {` +
      `bubbles: true, cancelable: true, button: 0` +
      `}));` +
      `return "clicked";` +
    `})()`
  );

  assert.equal(result, "clicked", `link ${href}`);
}

async function open(origin, path) {
  await client.send("Page.navigate", { url: origin + path });
  await waitForState(
    (state) => state.attached && state.h1 !== null,
    `load ${path}`
  );
  await evaluate(client, "window.__marker = 1");
}

async function historyGo(delta) {
  await evaluate(client, `history.go(${delta})`);
}

async function scenario(name, origin) {
  const label = (text) => `${name}: ${text}`;

  // --- direct access: SSR HTML, hydration without a Loader refetch
  requests.length = 0;
  await open(origin, "/nav/1");

  let state = await readState();

  assert.equal(state.ssr, true, label("direct URL is SSR HTML"));
  assert.equal(state.h1, "Item 1", label("direct URL h1"));
  assert.equal(state.id, "1");
  assert.equal(state.title, "Item 1");
  assert.equal(
    documentRequests().length,
    1,
    label(`documents: ${JSON.stringify(documentRequests())}`)
  );

  await sleep(600);
  assert.equal(
    dataRequests().length,
    0,
    label("hydration must not run the Loader again")
  );

  let run = Number(state.run);
  const assertLoaded = async (expected, description) => {
    run++;
    if (process.env.NAV_DEBUG) console.log("expect", description, run, JSON.stringify(dataRequests().map((r) => r.path)));
    const next = await waitForState(
      (value) =>
        value.id === expected.id &&
        value.q === expected.q &&
        value.run === String(run) &&
        value.path === expected.path,
      label(description)
    );

    assert.equal(next.marker, 1, label(`${description}: no reload`));
    assert.equal(next.title, `Item ${expected.id}`);
    assert.equal(
      next.description,
      `Item ${expected.id} description`
    );

    return next;
  };

  // --- link navigation: params + query, no document reload
  requests.length = 0;
  await click("/nav/2?q=x");
  await assertLoaded(
    { id: "2", q: "x", path: "/nav/2?q=x" },
    "SSR to SSR navigation"
  );
  assert.equal(documentRequests().length, 0);
  assert.equal(dataRequests().length, 1);

  await click("/nav/2?q=y");
  await assertLoaded(
    { id: "2", q: "y", path: "/nav/2?q=y" },
    "query change reruns the Loader"
  );

  // --- hash-only navigation does not refetch
  requests.length = 0;
  await click("/nav/2?q=y#frag");
  await waitForState(
    (value) => value.path === "/nav/2?q=y#frag",
    label("hash navigation")
  );
  await sleep(300);
  assert.equal(dataRequests().length, 0, label("hash refetch"));
  assert.equal((await readState()).run, String(run));

  // --- history back / forward re-run the Loader for each entry
  await historyGo(-1);
  await waitForState(
    (value) => value.path === "/nav/2?q=y",
    label("back over hash")
  );
  assert.equal((await readState()).run, String(run));

  await historyGo(-1);
  await assertLoaded(
    { id: "2", q: "x", path: "/nav/2?q=x" },
    "back"
  );
  await historyGo(-1);
  await assertLoaded(
    { id: "1", q: "", path: "/nav/1" },
    "back to the first page"
  );
  await historyGo(1);
  await assertLoaded(
    { id: "2", q: "x", path: "/nav/2?q=x" },
    "forward"
  );

  // --- redirect keeps cookies and replaces the history entry
  const beforeRedirect = (await readState()).path;

  await click("/go?to=/nav/9");
  state = await waitForState(
    (value) => value.id === "9" && value.path === "/nav/9",
    label("redirect")
  );
  run++;
  assert.equal(state.marker, 1, label("redirect: no reload"));
  assert.equal(
    state.cookie,
    "true",
    label("Set-Cookie from the redirect reached the next Loader")
  );

  await historyGo(-1);
  await assertLoaded(
    { id: "2", q: "x", path: beforeRedirect },
    "back after a redirect lands before the redirecting link"
  );

  // --- redirect loops stop at a limit and show the Error Boundary
  await click("/loop?x=0");
  state = await waitForState(
    (value) => value.error?.includes("Too many Loader redirects"),
    label("redirect loop")
  );
  assert.equal(state.h1, "Route error");
  assert.equal(state.marker, 1);

  // --- Loader exceptions: generic error, no secret, recoverable
  await click("/boom");
  state = await waitForState(
    (value) =>
      value.error ===
        "TESSELANE: The server failed to load this route." &&
      value.path === "/boom",
    label("Loader exception")
  );
  assert.equal(
    state.error,
    "TESSELANE: The server failed to load this route."
  );
  assert.doesNotMatch(JSON.stringify(state), new RegExp(navigationSecret));
  assert.equal(state.marker, 1);

  await click("/nav/3");
  await assertLoaded(
    { id: "3", q: "", path: "/nav/3" },
    "recovers from a Loader exception"
  );

  // --- network error: Error Boundary, then recovery
  await client.send("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await click("/nav/4");
  state = await waitForState(
    (value) =>
      value.error === "TESSELANE: Could not reach the server." &&
      value.path === "/nav/4",
    label("network error")
  );
  assert.equal(state.error, "TESSELANE: Could not reach the server.");
  assert.equal(state.marker, 1);
  await client.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await click("/nav/3");
  state = await waitForState(
    (value) => value.id === "3" && value.error === null,
    label("recovers from a network error")
  );
  run = Number(state.run);

  // --- stale request: the last navigation wins
  canceled.length = 0;
  await click("/slow/700");
  await sleep(150);
  await click("/nav/4");
  run++;
  await waitForState(
    (value) => value.id === "4" && value.path === "/nav/4",
    label("last navigation wins")
  );
  await sleep(1000);
  state = await readState();
  assert.equal(state.path, "/nav/4", label("stale response ignored"));
  assert.equal(state.id, "4");
  assert.equal(state.slow, null);
  assert.ok(
    canceled.some((url) => url.endsWith("/slow/700")),
    label("the stale request was aborted")
  );
  run = Number(state.run);

  // --- SSR page to an SSG page stays an SPA navigation
  requests.length = 0;
  await click("/about");
  state = await waitForState(
    (value) => value.h1 === "Static About",
    label("SSR to SSG")
  );
  assert.equal(state.title, "About static");
  assert.equal(state.marker, 1);
  assert.equal(requests.length, 0, label("SSG navigation needs no request"));

  await historyGo(-1);
  state = await waitForState(
    (value) => value.id === "4" && value.path === "/nav/4",
    label("back from SSG to SSR")
  );
  assert.equal(state.marker, 1);

  // --- protocol mismatch falls back to a document load
  forceProtocolError = true;
  requests.length = 0;
  await click("/nav/3");
  state = await waitForState(
    (value) => value.id === "3" && value.marker === null,
    label("protocol fallback")
  );
  forceProtocolError = false;
  assert.equal(state.ssr, true);
  assert.ok(documentRequests().length >= 1);

  // --- an SSG document keeps loading SSR routes as documents
  await open(origin, "/about");
  assert.equal((await readState()).ssr, false);
  requests.length = 0;
  await click("/nav/1");
  state = await waitForState(
    (value) => value.id === "1" && value.ssr,
    label("SSG to SSR")
  );
  assert.equal(state.marker, null, label("SSG to SSR is a document load"));
  assert.ok(documentRequests().length >= 1);
}

// Real-browser view of the API Origin protection: same-origin writes work,
// cross-origin writes never reach the route, and preflights are refused.
async function checkApiOrigins(name, origin, otherOrigin) {
  await open(origin, "/nav/1");

  const readCount = async (base) =>
    (await (await fetch(base + "/api/count")).json()).count;
  const before = await readCount(origin);
  const otherBefore = await readCount(otherOrigin);

  const same = JSON.parse(
    await evaluate(
      client,
      `fetch("/api/count", { method: "POST" })` +
        `.then(async (r) => JSON.stringify({ status: r.status, body: await r.json() }))`
    )
  );

  assert.equal(same.status, 200, `${name}: same-origin POST`);
  assert.equal(same.body.count, before + 1);

  // A "simple" cross-origin POST is sent without a preflight, so the
  // server's Origin check is the only protection.
  await evaluate(
    client,
    `fetch(${JSON.stringify(otherOrigin)} + "/api/count", ` +
      `{ method: "POST", mode: "no-cors" }).then(() => "sent")`
  );
  await sleep(300);
  assert.equal(
    await readCount(otherOrigin),
    otherBefore,
    `${name}: cross-origin POST must not run the route`
  );

  // A JSON POST needs a preflight, which gets no CORS approval.
  const blocked = await evaluate(
    client,
    `fetch(${JSON.stringify(otherOrigin)} + "/api/items", {` +
      `method: "POST",` +
      `headers: { "content-type": "application/json" },` +
      `body: JSON.stringify({ name: "x" })` +
    `}).then(() => "allowed", (error) => error.name)`
  );

  assert.equal(
    blocked,
    "TypeError",
    `${name}: cross-origin JSON POST is blocked by CORS`
  );
}

// Real-browser view of Server Functions: stubs from an SSG page and an SSR
// page, a cookie round trip, redirects, and cross-origin rejection.
async function checkServerFunctions(name, origin, otherOrigin) {
  const label = (text) => `${name}: ${text}`;
  const outText = async () =>
    await evaluate(
      client,
      `document.querySelector("[data-out]")?.textContent ?? null`
    );
  const act = async (action, expected, description) => {
    await evaluate(
      client,
      `document.querySelector('[data-action="${action}"]').click()`
    );
    await waitFor(
      async () => {
        const text = await outText();
        return typeof expected === "string"
          ? text === expected
          : expected.test(text ?? "");
      },
      label(description)
    );

    return outText();
  };

  // An SSG document calls functions through generated stubs.
  await open(origin, "/fn");
  assert.equal((await readState()).ssr, false, label("SSG document"));

  assert.match(
    await act("add", /^add:ok:\{"sum":5,"digest":"[0-9a-f]{8}"\}$/, "add"),
    /sum":5/
  );
  await act(
    "bad",
    "bad:error:http:400:Invalid input.",
    "validator rejects bad input"
  );
  await act(
    "conflict",
    "conflict:error:http:409:Slot taken",
    "typed error message"
  );

  const boom = await act(
    "boom",
    "boom:error:http:500:Internal Server Error",
    "generic 500"
  );
  assert.ok(!boom.includes(functionSecret));
  await act("echo", 'echo:ok:{"text":"hi"}', "echo");

  // Cookie round trip: set by one call, read by the next. It is HttpOnly,
  // so page script cannot see it, and it is never part of the data.
  await act("login", 'login:ok:{"ok":true}', "login");
  await act("whoami", 'whoami:ok:{"name":"alice"}', "cookie reaches the function");

  const visible = await evaluate(client, "document.cookie");
  assert.ok(!visible.includes("session="), label("HttpOnly cookie"));
  assert.ok(visible.includes("theme=dark"));

  // A redirect from an SSG document is a document navigation. The SSR
  // page's Loader then runs a function with the same request cookie.
  await evaluate(client, 'document.querySelector(\'[data-action="go-ssr"]\').click()');
  await waitForState(
    (value) =>
      value.path === "/fnssr" &&
      value.h1 === "Fn SSR" &&
      value.marker === null &&
      value.attached,
    label("redirect to an SSR page")
  );
  assert.equal(
    await evaluate(
      client,
      `document.querySelector("[data-loader-name]").textContent`
    ),
    "alice",
    label("Loader called a function with the request context")
  );

  // From an SSR document the same redirect is SPA navigation.
  await evaluate(client, "window.__marker = 1");
  assert.equal(
    await act("whoami", '{"name":"alice"}', "SSR page call"),
    '{"name":"alice"}'
  );
  await evaluate(
    client,
    'document.querySelector(\'[data-action="go-fn"]\').click()'
  );
  await waitForState(
    (value) =>
      value.path === "/fn" &&
      value.h1 === "Fn page" &&
      value.marker === 1,
    label("redirect navigates without a reload from an SSR document")
  );

  // Cross-origin calls never reach the function.
  const call = async (base, fn) =>
    (
      await (
        await fetch(
          `${base}/_tesselane/fn/${encodeURIComponent(fn)}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-tesselane-fn": "1",
            },
            body: "{}",
          }
        )
      ).json()
    ).data?.count;
  const before = await call(otherOrigin, "functions/counter#read");

  await evaluate(
    client,
    `fetch(${JSON.stringify(otherOrigin)} + "/_tesselane/fn/" + ` +
      `encodeURIComponent("functions/counter#bump"), ` +
      `{ method: "POST", mode: "no-cors", body: "{}" }).then(() => "sent")`
  );
  await sleep(300);
  assert.equal(
    await call(otherOrigin, "functions/counter#read"),
    before,
    label("a simple cross-origin POST must not run the function")
  );

  const blocked = await evaluate(
    client,
    `fetch(${JSON.stringify(otherOrigin)} + "/_tesselane/fn/" + ` +
      `encodeURIComponent("functions/counter#bump"), {` +
      `method: "POST",` +
      `headers: { "content-type": "application/json", "x-tesselane-fn": "1" },` +
      `body: "{}"` +
    `}).then(() => "allowed", (error) => error.name)`
  );

  assert.equal(
    blocked,
    "TypeError",
    label("the preflight for a function call is refused")
  );
  assert.equal(
    await call(otherOrigin, "functions/counter#read"),
    before
  );
}

try {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const debugPort = await getFreePort();

  const browserApiFiles = Object.fromEntries(
    [
      "src/routes/api/count.api.ts",
      "src/routes/api/items/index.api.ts",
    ].map((file) => [file, apiFiles[file]])
  );

  root = await createTesselaneProject(
    {
      ...navigationFiles,
      ...browserApiFiles,
      ...functionFiles,
      ...functionPages,
    },
    { config: navigationConfig(devPort) }
  );
  profile = await mkdtemp(join(tmpdir(), "tesselane-nav-chromium-"));

  await inProject(root, buildStaticSite);

  production = spawn(process.execPath, [cli, "start"], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(productionPort),
    },
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  });
  production.stdout.on("data", (chunk) => output.push(String(chunk)));
  production.stderr.on("data", (chunk) => output.push(String(chunk)));

  dev = await inProject(root, startDevServer);

  const origins = {
    production: `http://127.0.0.1:${productionPort}`,
    dev: `http://localhost:${devPort}`,
  };

  await waitFor(async () => {
    const response = await fetch(origins.production + "/nav/1");
    return response.status === 200;
  }, "production server");

  browser = spawn(
    chromium,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-extensions",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], shell: false }
  );
  browser.stderr.on("data", (chunk) => output.push(String(chunk)));

  const page = await waitFor(async () => {
    const response = await fetch(
      `http://127.0.0.1:${debugPort}/json/list`
    );
    return (await response.json()).find(
      (item) => item.type === "page"
    );
  }, "Chromium DevTools endpoint");

  client = createCdpClient(page.webSocketDebuggerUrl);
  await client.opened;

  const requestUrls = new Map();

  client.on("Network.requestWillBeSent", (params) => {
    const url = new URL(params.request.url);

    requestUrls.set(params.requestId, url.pathname + url.search);

    if (
      !url.pathname.startsWith("/assets/") &&
      !url.pathname.startsWith("/@") &&
      !url.pathname.startsWith("/src/") &&
      !url.pathname.startsWith("/node_modules/") &&
      !url.pathname.startsWith("/virtual:") &&
      url.pathname !== "/favicon.ico"
    ) {
      requests.push({
        type: params.type,
        path: url.pathname + url.search,
        headers: Object.fromEntries(
          Object.entries(params.request.headers).map(
            ([key, value]) => [key.toLowerCase(), value]
          )
        ),
      });
    }
  });
  client.on("Network.loadingFailed", (params) => {
    if (params.canceled) {
      canceled.push(requestUrls.get(params.requestId) ?? "");
    }
  });
  client.on("Runtime.exceptionThrown", (params) => {
    uncaught.push(
      params.exceptionDetails?.exception?.description ??
        params.exceptionDetails?.text ??
        "Browser exception"
    );
  });
  client.on("Fetch.requestPaused", (params) => {
    const isData =
      Object.entries(params.request.headers).some(
        ([key, value]) =>
          key.toLowerCase() === "x-tesselane-data" && value === "1"
      );

    if (forceProtocolError && isData) {
      void client.send("Fetch.fulfillRequest", {
        requestId: params.requestId,
        responseCode: 200,
        responseHeaders: [
          { name: "content-type", value: "text/html" },
        ],
        body: Buffer.from("<html>proxy page</html>").toString("base64"),
      }).catch(ignoreGoneRequest);
      return;
    }

    // A request the page already aborted is gone: that is expected.
    void client.send("Fetch.continueRequest", {
      requestId: params.requestId,
    }).catch(ignoreGoneRequest);
  });

  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Network.enable");
  await client.send("Fetch.enable", {
    patterns: [{ urlPattern: "*", requestStage: "Request" }],
  });

  // Vite reloads the page once when it optimizes dependencies on a
  // cold start. Settle that first so request counts are meaningful.
  for (const path of ["/nav/1", "/about"]) {
    await open(origins.dev, path);
  }
  await sleep(2000);

  for (const name of ["production", "dev"]) {
    await client.send("Network.clearBrowserCookies");
    await scenario(name, origins[name]);
    await checkApiOrigins(
      name,
      origins[name],
      origins[name === "dev" ? "production" : "dev"]
    );
    await checkServerFunctions(
      name,
      origins[name],
      origins[name === "dev" ? "production" : "dev"]
    );
    console.log(
      `TESSELANE SSR navigation (${name}): SPA transitions, history, ` +
        "redirect, errors, abort, fallbacks, API Origin checks, and Server Functions OK"
    );
  }

  assert.deepEqual(uncaught, []);
  console.log("TESSELANE SSR navigation: uncaught browser errors 0");
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  client?.close();
  await stop(browser);
  await dev?.close();
  await stop(production);
  if (profile) {
    await rm(profile, { recursive: true, force: true });
  }
  if (root) await removeTesselaneProject(root);
}
