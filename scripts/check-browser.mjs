import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const exampleRoot = join(
  repositoryRoot,
  "examples",
  "react"
);

const tesselaneCli = join(
  repositoryRoot,
  "packages",
  "tesselane",
  "dist",
  "cli",
  "index.js"
);

const chromium = process.env.CHROMIUM_PATH ?? "chromium";

const assetsRoot = join(exampleRoot, "dist", "assets");

async function getJavaScriptAssets() {
  const files = (await readdir(assetsRoot))
    .filter((file) => file.endsWith(".js"));

  return Promise.all(
    files.map(async (file) => ({
      file,
      path: `/assets/${file}`,
      size: (await stat(join(assetsRoot, file))).size,
      source: await readFile(
        join(assetsRoot, file),
        "utf8"
      ),
    }))
  );
}

function findRouteAsset(assets, marker) {
  const matches = assets.filter(
    (asset) => asset.source.includes(marker)
  );

  assert.equal(
    matches.length,
    1,
    `Expected one JavaScript chunk containing ${marker}`
  );

  return matches[0];
}

function includesRequest(requests, asset) {
  return requests.includes(asset.path);
}

function decodeHtml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function getAttribute(tag, name) {
  const match = tag.match(
    new RegExp(`\\s${name}="([^"]*)"`, "i")
  );

  return match ? decodeHtml(match[1]) : null;
}

function getStaticHeadSnapshot(html) {
  const tags = Array.from(
    html.matchAll(/<(?:meta|link)\b[^>]*>/gi),
    (match) => match[0]
  );

  const find = (attribute, value) =>
    tags.find(
      (tag) => getAttribute(tag, attribute) === value
    );

  const readMeta = (attribute, value) => {
    const tag = find(attribute, value);
    return tag ? getAttribute(tag, "content") : null;
  };

  const readImages = (attribute, value) =>
    tags
      .filter(
        (tag) => getAttribute(tag, attribute) === value
      )
      .map((tag) => getAttribute(tag, "content"));

  const title = html.match(
    /<title\b[^>]*>([\s\S]*?)<\/title>/i
  );
  const canonical = find("rel", "canonical");
  const favicon = find("rel", "icon");
  const htmlElement = html.match(/<html\b[^>]*>/i)?.[0];

  return {
    htmlLang: htmlElement
      ? getAttribute(htmlElement, "lang")
      : null,
    title: title ? decodeHtml(title[1]) : null,
    description: readMeta("name", "description"),
    canonical: canonical
      ? getAttribute(canonical, "href")
      : null,
    robots: readMeta("name", "robots"),
    favicon: favicon
      ? {
          href: getAttribute(favicon, "href"),
          type: getAttribute(favicon, "type"),
          sizes: getAttribute(favicon, "sizes"),
        }
      : null,
    openGraph: {
      title: readMeta("property", "og:title"),
      description: readMeta("property", "og:description"),
      type: readMeta("property", "og:type"),
      url: readMeta("property", "og:url"),
      siteName: readMeta("property", "og:site_name"),
      locale: readMeta("property", "og:locale"),
      images: readImages("property", "og:image"),
    },
    twitter: {
      card: readMeta("name", "twitter:card"),
      title: readMeta("name", "twitter:title"),
      description: readMeta("name", "twitter:description"),
      site: readMeta("name", "twitter:site"),
      creator: readMeta("name", "twitter:creator"),
      images: readImages("name", "twitter:image"),
    },
  };
}

async function getBrowserHeadSnapshot(client) {
  const result = await client.send("Runtime.evaluate", {
    expression:
      `JSON.stringify((() => {` +
      `const meta = (selector) => document.head.querySelector(selector)?.getAttribute("content") ?? null;` +
      `const images = (selector) => Array.from(document.head.querySelectorAll(selector), (element) => element.getAttribute("content"));` +
      `const canonical = document.head.querySelector('link[rel="canonical"]');` +
      `const favicon = document.head.querySelector('link[rel="icon"]');` +
      `return {` +
      `htmlLang: document.documentElement.getAttribute("lang"),` +
      `title: document.title,` +
      `description: meta('meta[name="description"]'),` +
      `canonical: canonical?.getAttribute("href") ?? null,` +
      `robots: meta('meta[name="robots"]'),` +
      `favicon: favicon ? { href: favicon.getAttribute("href"), type: favicon.getAttribute("type"), sizes: favicon.getAttribute("sizes") } : null,` +
      `openGraph: {` +
      `title: meta('meta[property="og:title"]'),` +
      `description: meta('meta[property="og:description"]'),` +
      `type: meta('meta[property="og:type"]'),` +
      `url: meta('meta[property="og:url"]'),` +
      `siteName: meta('meta[property="og:site_name"]'),` +
      `locale: meta('meta[property="og:locale"]'),` +
      `images: images('meta[property="og:image"]')` +
      `},` +
      `twitter: {` +
      `card: meta('meta[name="twitter:card"]'),` +
      `title: meta('meta[name="twitter:title"]'),` +
      `description: meta('meta[name="twitter:description"]'),` +
      `site: meta('meta[name="twitter:site"]'),` +
      `creator: meta('meta[name="twitter:creator"]'),` +
      `images: images('meta[name="twitter:image"]')` +
      `}` +
      `};` +
      `})())`,
    returnByValue: true,
  });

  return JSON.parse(result.result.value);
}

async function waitForMatchingHead(
  client,
  expected,
  description
) {
  const actual = await waitFor(async () => {
    const snapshot = await getBrowserHeadSnapshot(client);
    return snapshot.title === expected.title
      ? snapshot
      : undefined;
  }, description);

  assert.deepEqual(actual, expected);
}

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Cannot allocate a browser debug port"));
        return;
      }

      const port = address.port;
      server.close(() => resolvePromise(port));
    });
  });
}

async function waitFor(check, description) {
  let lastError;

  for (let attempt = 0; attempt < 150; attempt++) {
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
        handler?.reject(
          new Error(message.error.message)
        );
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

function hasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForExit(child, timeout) {
  if (hasExited(child)) return true;

  const signal = AbortSignal.timeout(timeout);
  try {
    await once(child, "exit", { signal });
    return true;
  } catch (error) {
    if (signal.aborted && error.name === "AbortError") return false;
    throw error;
  }
}

async function stop(child) {
  if (hasExited(child)) return;

  child.kill("SIGTERM");
  if (await waitForExit(child, 5000)) return;

  child.kill("SIGKILL");
  if (!(await waitForExit(child, 5000))) {
    throw new Error(`Process ${child.pid} did not exit after SIGKILL`);
  }
}

const profile = await mkdtemp(
  join(tmpdir(), "tesselane-chromium-")
);

const debugPort = await getFreePort();
const processOutput = [];

const productionServer = spawn(
  process.execPath,
  [tesselaneCli, "start"],
  {
    cwd: exampleRoot,
    env: {
      ...process.env,
      PORT: "4173",
    },
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  }
);

productionServer.stdout.on("data", (chunk) =>
  processOutput.push(String(chunk))
);
productionServer.stderr.on("data", (chunk) =>
  processOutput.push(String(chunk))
);

let browser;
let client;

try {
  await waitFor(async () => {
    const response = await fetch(
      "http://localhost:4173/",
      {
        headers: {
          accept: "text/html",
        },
      }
    );

    return response.ok;
  }, "TESSELANE production server");

  const staticHeadResponses = await Promise.all(
    [
      "/",
      "/about",
      "/blog/hello-world",
      "/live",
      "/not-generated",
    ]
      .map(async (pathname) => {
        const response = await fetch(
          `http://localhost:4173${pathname}`,
          { headers: { accept: "text/html" } }
        );

        const html = await response.text();

        return [pathname, {
          status: response.status,
          loaderHeader:
            response.headers.get("x-tesselane-loader"),
          head: getStaticHeadSnapshot(html),
          html,
        }];
      })
  );

  const staticHeads = Object.fromEntries(
    staticHeadResponses
  );

  assert.equal(staticHeads["/"].status, 200);
  const cssLink = /<link\b[^>]*rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"/;
  const cssHref = cssLink.exec(staticHeads["/"].html)?.[1];
  assert.ok(cssHref);
  assert.equal(cssLink.exec(staticHeads["/live"].html)?.[1], cssHref);
  assert.equal(staticHeads["/about"].status, 200);
  assert.equal(
    staticHeads["/blog/hello-world"].status,
    200
  );
  assert.equal(staticHeads["/live"].status, 200);
  assert.match(staticHeads["/live"].html, /data-tesselane-dom="example"/);
  assert.equal(
    staticHeads["/live"].loaderHeader,
    "live"
  );
  assert.match(
    staticHeads["/live"].html,
    /tesselane-loader-data/
  );
  assert.match(
    staticHeads["/live"].html,
    /Loaded once on the server and reused for Hydration\./
  );
  assert.equal(staticHeads["/not-generated"].status, 404);

  const javascriptAssets = await getJavaScriptAssets();
  const routeAssets = {
    home: findRouteAsset(
      javascriptAssets,
      "Hello TESSELANE!"
    ),
    about: findRouteAsset(
      javascriptAssets,
      "About TESSELANE"
    ),
    contact: findRouteAsset(
      javascriptAssets,
      "Automatic routing is working!"
    ),
    blog: findRouteAsset(
      javascriptAssets,
      "Unpublished Article (404 Test)"
    ),
    dynamic: findRouteAsset(
      javascriptAssets,
      "Missing blog slug"
    ),
    live: findRouteAsset(
      javascriptAssets,
      "Live SSR Page"
    ),
  };

  assert.equal(
    new Set(
      Object.values(routeAssets).map(
        (asset) => asset.file
      )
    ).size,
    Object.keys(routeAssets).length,
    "Each example page must have its own route chunk"
  );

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
  const scriptRequests = [];
  const liveRequests = [];

  client.on("Network.requestWillBeSent", (params) => {
    const url = new URL(params.request.url);

    if (
      url.origin === "http://localhost:4173" &&
      url.pathname === "/live"
    ) {
      liveRequests.push(params.type);
    }

    if (
      params.type === "Script" &&
      url.origin === "http://localhost:4173"
    ) {
      scriptRequests.push(url.pathname);
    }
  });

  client.on("Runtime.exceptionThrown", (params) => {
    browserErrors.push(
      params.exceptionDetails?.text ?? "Browser exception"
    );
  });

  client.on("Runtime.consoleAPICalled", (params) => {
    if (params.type === "error") {
      browserErrors.push(
        params.args
          .map((argument) => argument.value ?? argument.description)
          .join(" ")
      );
    }
  });

  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Network.enable");
  await client.send("Page.navigate", {
    url: "http://localhost:4173/",
  });

  const home = await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression:
        `JSON.stringify({` +
        `pathname: location.pathname,` +
        `heading: document.querySelector("h1")?.textContent,` +
        `headingSize: getComputedStyle(document.querySelector("h1") ?? document.body).fontSize,` +
        `headingPadding: getComputedStyle(document.querySelector("h1") ?? document.body).paddingTop,` +
        `headingColor: getComputedStyle(document.querySelector("h1") ?? document.body).color,` +
        `hydrated: document.querySelector("#root")?.hasAttribute("data-tsl-ssg"),` +
        `reactAttached: Object.keys(document.querySelector("#root") ?? {}).some((key) => key.startsWith("__reactContainer")),` +
        `navigations: performance.getEntriesByType("navigation").length` +
        `})`,
      returnByValue: true,
    });

    const value = JSON.parse(result.result.value);
    return value.heading === "Hello TESSELANE!" &&
      value.headingSize === "24px" &&
      value.headingPadding === "8px" &&
      value.headingColor === "rgb(34, 102, 136)" &&
      value.reactAttached
      ? value
      : undefined;
  }, "React hydration");

  assert.equal(home.pathname, "/");
  assert.equal(home.hydrated, true);
  await waitForMatchingHead(
    client,
    staticHeads["/"].head,
    "home metadata hydration"
  );

  const initialScriptRequests = [
    ...new Set(scriptRequests),
  ];

  assert.ok(
    includesRequest(
      initialScriptRequests,
      routeAssets.home
    ),
    "The initial page chunk was not requested"
  );

  for (const [name, asset] of Object.entries(
    routeAssets
  )) {
    if (name === "home") continue;

    assert.equal(
      includesRequest(initialScriptRequests, asset),
      false,
      `The initial page loaded the ${name} route chunk`
    );
  }

  const clickResult = await client.send("Runtime.evaluate", {
    expression:
      `(() => {` +
      `const link = document.querySelector('a[href="/about"]');` +
      `if (!link) return "missing";` +
      `link.dispatchEvent(new MouseEvent("click", {` +
      `bubbles: true, cancelable: true, button: 0` +
      `}));` +
      `return "clicked";` +
      `})()`,
    returnByValue: true,
  });

  assert.equal(clickResult.result.value, "clicked");

  const about = await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression:
        `JSON.stringify({` +
        `pathname: location.pathname,` +
        `heading: document.querySelector("h1")?.textContent,` +
        `navigations: performance.getEntriesByType("navigation").length` +
        `})`,
      returnByValue: true,
    });

    const value = JSON.parse(result.result.value);
    return value.pathname === "/about" &&
      value.heading === "About TESSELANE"
      ? value
      : undefined;
  }, "SPA navigation");

  assert.equal(about.heading, "About TESSELANE");
  assert.equal(about.navigations, home.navigations);
  await waitForMatchingHead(
    client,
    staticHeads["/about"].head,
    "about SPA metadata"
  );

  assert.ok(
    includesRequest(scriptRequests, routeAssets.about),
    "SPA navigation did not request the about chunk"
  );
  assert.equal(
    includesRequest(scriptRequests, routeAssets.dynamic),
    false,
    "The dynamic route chunk loaded before navigation"
  );

  await client.send("Runtime.evaluate", {
    expression: "history.back()",
  });

  await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression: "location.pathname",
      returnByValue: true,
    });

    return result.result.value === "/";
  }, "browser back navigation");

  await waitForMatchingHead(
    client,
    staticHeads["/"].head,
    "back navigation metadata"
  );

  await client.send("Runtime.evaluate", {
    expression: "history.forward()",
  });

  await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression: "location.pathname",
      returnByValue: true,
    });

    return result.result.value === "/about";
  }, "browser forward navigation");

  await waitForMatchingHead(
    client,
    staticHeads["/about"].head,
    "forward navigation metadata"
  );

  const dynamicClick = await client.send(
    "Runtime.evaluate",
    {
      expression:
        `(() => {` +
        `const link = document.querySelector('a[href="/blog/hello-world"]');` +
        `if (!link) return "missing";` +
        `link.dispatchEvent(new MouseEvent("click", {` +
        `bubbles: true, cancelable: true, button: 0` +
        `}));` +
        `return "clicked";` +
        `})()`,
      returnByValue: true,
    }
  );

  assert.equal(dynamicClick.result.value, "clicked");

  await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression:
        `location.pathname === "/blog/hello-world" && ` +
        `document.body.textContent.includes("Slug: hello-world")`,
      returnByValue: true,
    });

    return result.result.value;
  }, "dynamic route SPA navigation");

  await waitForMatchingHead(
    client,
    staticHeads["/blog/hello-world"].head,
    "dynamic route SPA metadata"
  );

  assert.ok(
    includesRequest(
      scriptRequests,
      routeAssets.dynamic
    ),
    "SPA navigation did not request the dynamic route chunk"
  );
  assert.equal(
    includesRequest(scriptRequests, routeAssets.contact),
    false,
    "An unvisited contact route chunk was requested"
  );
  assert.equal(
    includesRequest(scriptRequests, routeAssets.blog),
    false,
    "An unvisited blog index chunk was requested"
  );

  await client.send("Page.navigate", {
    url: "http://localhost:4173/blog/hello-world",
  });

  await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression:
        `document.body.textContent.includes("Slug: hello-world")`,
      returnByValue: true,
    });

    return result.result.value;
  }, "dynamic route hydration");

  await waitForMatchingHead(
    client,
    staticHeads["/blog/hello-world"].head,
    "dynamic route metadata hydration"
  );

  const liveClick = await client.send(
    "Runtime.evaluate",
    {
      expression:
        `(() => {` +
        `const link = document.querySelector('a[href="/live"]');` +
        `if (!link) return "missing";` +
        `link.dispatchEvent(new MouseEvent("click", {` +
        `bubbles: true, cancelable: true, button: 0` +
        `}));` +
        `return "clicked";` +
        `})()`,
      returnByValue: true,
    }
  );

  assert.equal(liveClick.result.value, "clicked");

  const live = await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression:
        `JSON.stringify({` +
        `heading: document.querySelector("h1")?.textContent,` +
        `loaderMessage: document.querySelector("[data-loader-message]")?.textContent,` +
        `serverMarker: document.querySelector("#root")?.hasAttribute("data-tsl-ssr"),` +
        `reactAttached: Object.keys(document.querySelector("#root") ?? {}).some((key) => key.startsWith("__reactContainer"))` +
        `})`,
      returnByValue: true,
    });

    const value = JSON.parse(result.result.value);

    return value.heading === "Live SSR Page" &&
      value.loaderMessage ===
        "Loaded once on the server and reused for Hydration." &&
      value.reactAttached
      ? value
      : undefined;
  }, "SSR route hydration");

  assert.equal(live.serverMarker, true);
  const domState = await client.send("Runtime.evaluate", {
    expression: 'document.querySelector("[data-tesselane-dom=example] h2")?.textContent',
    returnByValue: true,
  });
  assert.equal(domState.result.value, "TESSELANE DOM");
  await waitFor(async () => {
    const { result } = await client.send("Runtime.evaluate", {
      expression: 'getComputedStyle(document.querySelector("[data-tesselane-dom=example]")).padding',
      returnByValue: true,
    });
    return result.value === "8px";
  }, "generated CSS on the SSR TESSELANE DOM");
  const utilityStyle = await client.send("Runtime.evaluate", {
    expression: '(() => { const s = getComputedStyle(document.querySelector("[data-tesselane-dom=example] p")); return [s.padding, s.borderTopLeftRadius]; })()',
    returnByValue: true,
  });
  assert.deepEqual(utilityStyle.result.value, ["16px", "8px"]);
  const colors = await client.send("Runtime.evaluate", {
    expression: `(() => {
      const actual = getComputedStyle(document.querySelector("[data-tesselane-dom=example] p"));
      const expected = document.createElement("div");
      expected.style.color = "color-mix(in oklab, oklch(54.2% 0.034 322.5) 37%, transparent)";
      expected.style.backgroundColor = "color-mix(in oklab, #123456 50%, transparent)";
      expected.style.borderInlineStartColor = "oklch(56% 0.021 213.5)";
      document.body.append(expected);
      const reference = getComputedStyle(expected);
      const pairs = ["color", "backgroundColor", "borderInlineStartColor"].map(
        name => [actual[name], reference[name]]
      );
      expected.remove();
      return pairs;
    })()`,
    returnByValue: true,
  });
  assert.equal(colors.result.value?.length, 3);
  const [[textColor, expectedText], [backgroundColor, expectedBackground], [borderColor, expectedBorder]] = colors.result.value;
  assert.equal(textColor, expectedText);
  assert.equal(borderColor, expectedBorder);
  // Vite's CSS minifier can precompute a literal color-mix with rounding.
  const oklab = /^oklab\(([-\d.]+) ([-\d.]+) ([-\d.]+) \/ ([-\d.]+)\)$/;
  const actualChannels = oklab.exec(backgroundColor)?.slice(1).map(Number);
  const expectedChannels = oklab.exec(expectedBackground)?.slice(1).map(Number);
  assert.ok(actualChannels && expectedChannels, JSON.stringify([backgroundColor, expectedBackground]));
  for (const [index, expected] of expectedChannels.entries()) {
    assert.ok(Math.abs(actualChannels[index] - expected) < 0.00002,
      JSON.stringify([backgroundColor, expectedBackground]));
  }
  assert.deepEqual(
    liveRequests,
    ["Document"],
    "Hydration must reuse embedded Loader data without refetching the route"
  );

  await waitForMatchingHead(
    client,
    staticHeads["/live"].head,
    "SSR route metadata hydration"
  );

  assert.ok(
    includesRequest(scriptRequests, routeAssets.live),
    "SSR hydration did not request the live route chunk"
  );

  await client.send("Page.navigate", {
    url: "http://localhost:4173/not-generated",
  });

  await waitFor(async () => {
    const result = await client.send("Runtime.evaluate", {
      expression: "document.querySelector('h1')?.textContent",
      returnByValue: true,
    });

    return result.result.value === "404 - Page Not Found";
  }, "custom 404 hydration");

  await waitForMatchingHead(
    client,
    staticHeads["/not-generated"].head,
    "custom 404 metadata hydration"
  );

  assert.deepEqual(browserErrors, []);

  console.log("TESSELANE browser check: hydration OK");
  console.log("TESSELANE browser check: SPA navigation OK");
  console.log("TESSELANE browser check: history back/forward OK");
  console.log("TESSELANE browser check: dynamic route and 404 OK");
  console.log("TESSELANE browser check: Node SSR hydration OK");
  console.log("TESSELANE browser check: Loader data reused for hydration OK");
  console.log("TESSELANE browser check: SSG/SPA metadata parity OK");
  console.log(
    "TESSELANE browser check: route chunks load on demand OK"
  );
  console.log(
    `TESSELANE browser check: initial JS ${initialScriptRequests
      .map((pathname) =>
        javascriptAssets.find(
          (asset) => asset.path === pathname
        )?.size ?? 0
      )
      .reduce((total, size) => total + size, 0)} bytes`
  );
  console.log(
    `TESSELANE browser check: total built JS ${javascriptAssets
      .reduce(
        (total, asset) => total + asset.size,
        0
      )} bytes in ${javascriptAssets.length} chunks`
  );
  console.log("TESSELANE browser check: console errors 0");
} catch (error) {
  console.error(processOutput.join(""));
  throw error;
} finally {
  client?.close();

  try {
    if (browser) {
      await stop(browser);
    }
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } finally {
    await stop(productionServer);
  }
}
