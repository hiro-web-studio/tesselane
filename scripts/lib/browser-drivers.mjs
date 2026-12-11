// Browser drivers shared by the TESSELANE browser checks: Playwright
// (Chromium, Firefox, WebKit) when it can be resolved through NODE_PATH, and
// Chromium through the DevTools protocol (CHROMIUM_PATH) otherwise.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
export const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
/** A hover-capable fine pointer, so `(hover: hover)` rules are testable. */
export const hoverFlag = "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4";

export async function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePromise(port));
    });
  });
}

export async function waitFor(check, description, attempts = 150) {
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

export async function stop(child) {
  if (!child || hasExited(child)) return;

  child.kill("SIGTERM");
  if (await waitForExit(child, 5000)) return;

  child.kill("SIGKILL");
  if (!(await waitForExit(child, 5000))) {
    throw new Error(`Process ${child.pid} did not exit after SIGKILL`);
  }
}

export async function removeChromiumProfile(profile) {
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}

/** Playwright page as a driver. */
export async function playwrightDriver(engine, name, { showScrollbars = false, overlayScrollbars = false } = {}) {
  const browser = await engine.launch(name === "chromium"
    ? { executablePath: process.env.CHROMIUM_PATH, args: [hoverFlag, ...(overlayScrollbars ? ["--enable-features=OverlayScrollbar"] : [])],
      ...(showScrollbars ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}) }
    : {});
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (error) => errors.push(error.message));
  tab.on("console", (message) => {
    // A missing favicon is a resource 404, not a page error.
    if (message.type() === "error" && !(message.text().startsWith("Failed to load resource") &&
      new URL(message.location().url || "http://x/").pathname === "/favicon.ico")) errors.push(message.text());
  });
  return {
    name, errors,
    goto: (url) => tab.goto(url),
    evaluate: (expression) => tab.evaluate(expression),
    screenshot: async (selector) => (await tab.locator(selector).screenshot()).toString("base64"),
    viewport: (width) => tab.setViewportSize({ width, height: 800 }),
    scheme: (colorScheme) => tab.emulateMedia({ colorScheme }),
    hover: (selector) => tab.hover(selector),
    unhover: () => tab.mouse.move(0, 0),
    click: (x, y) => tab.mouse.click(x, y),
    press: (key) => tab.keyboard.press(key),
    /** Elements exposed with this ARIA role and accessible name. */
    role: (role, name) => tab.getByRole(role, { name, exact: true }).count(),
    close: () => browser.close(),
  };
}

/** Chromium through the DevTools protocol (no Playwright). */
export async function cdpDriver({ measure = false } = {}) {
  const chromium = process.env.CHROMIUM_PATH ?? "chromium";
  const debugPort = await getFreePort();
  const profile = await mkdtemp(join(tmpdir(), "tesselane-chromium-"));
  const browser = spawn(chromium, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", hoverFlag,
    "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const target = await waitFor(async () =>
    (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((item) => item.type === "page"), "DevTools");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const errors = [];
  const requests = [];
  let nextId = 1;
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) {
      const handler = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) handler?.reject(new Error(message.error.message));
      else handler?.resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      errors.push(message.params.exceptionDetails?.text);
    } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(" "));
    } else if (message.method === "Network.requestWillBeSent") {
      requests.push({ type: message.params.type, url: message.params.request.url });
    }
  });
  await new Promise((resolvePromise, reject) => {
    socket.addEventListener("open", resolvePromise, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const send = (method, params = {}) => new Promise((resolvePromise, reject) => {
    const id = nextId++;
    pending.set(id, { resolve: resolvePromise, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  if (measure) {
    await send("Network.enable");
    await send("Network.setCacheDisabled", { cacheDisabled: true });
    await send("Performance.enable");
  }
  let width = 1280;
  let colorScheme = "light";
  const emulate = async () => {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: colorScheme }] });
  };
  await emulate();
  return {
    name: "chromium (DevTools protocol)", errors, evaluate, requests,
    async allowClipboard(origin) {
      await send("Page.bringToFront");
      await send("Browser.grantPermissions", {
        origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
    },
    async scriptDuration() {
      const { metrics } = await send("Performance.getMetrics");
      return metrics.find(({ name }) => name === "ScriptDuration")?.value;
    },
    async screenshot(selector) {
      const clip = await evaluate(`(() => {
        const e = document.querySelector(${JSON.stringify(selector)});
        e.scrollIntoView({ block: "center" });
        const { x, y, width, height } = e.getBoundingClientRect();
        return { x: x + scrollX, y: y + scrollY, width, height, scale: 1 };
      })()`);
      const result = await send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
      return result.data;
    },
    async goto(url) {
      await send("Page.navigate", { url });
      await waitFor(() => evaluate("document.readyState === 'complete'"), "load " + url);
    },
    async viewport(next) {
      width = next;
      await emulate();
      await waitFor(() => evaluate(`innerWidth === ${next}`), "viewport");
    },
    async scheme(next) {
      colorScheme = next;
      await emulate();
    },
    async hover(selector) {
      const [x, y] = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
        e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    },
    unhover: () => send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 }),
    async click(x, y) {
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
      }
    },
    async press(key) {
      const keys = { Tab: [9, "Tab", ""], Enter: [13, "Enter", "\r"], " ": [32, "Space", " "] };
      const [code, name, text] = keys[key];
      const event = { key, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...event });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    },
    async close() {
      socket.close();
      await stop(browser);
      await removeChromiumProfile(profile);
    },
  };
}

/**
 * [engine name, create driver | undefined] for Chromium, Firefox, and WebKit.
 * Without Playwright only Chromium runs (DevTools protocol).
 */
export function drivers(options) {
  let playwright;
  try {
    playwright = require("playwright");
  } catch {
    return [["chromium", () => cdpDriver()], ["firefox", undefined], ["webkit", undefined]];
  }
  return ["chromium", "firefox", "webkit"].map((name) => [name, () => playwrightDriver(playwright[name], name, options)]);
}
