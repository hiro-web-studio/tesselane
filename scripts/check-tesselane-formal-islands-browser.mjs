import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { formalFiles } from "../tests/helpers/formal-islands-fixture.mjs";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const port = await getFreePort();
const origin = `http://127.0.0.1:${port}`;
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const root = await createTesselaneProject(formalFiles);
const position = `Array.from(document.querySelectorAll("[data-counter]"), node => ({
  width: node.closest("tsl-column").getBoundingClientRect().width,
  reference: Number(getComputedStyle(node).getPropertyValue("--tesselane-column-reference")),
  padding: parseFloat(getComputedStyle(node).paddingInlineStart),
  id: node.id,
  style: node.getAttribute("data-tsl-style"),
}))`;
const scripts = `performance.getEntriesByType("resource").filter(entry => /\\.m?js$/.test(new URL(entry.name).pathname)).map(entry => ({
  path: new URL(entry.name).pathname, bytes: entry.encodedBodySize
}))`;
const attached = selector => `Object.keys(document.querySelector(${JSON.stringify(selector)}) ?? {}).some(key => key.startsWith("__reactFiber"))`;
const click = (browser, selector) => browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
let server;
const logs = [];

async function beforeHydration(browser) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const proxy = createServer(async (incoming, outgoing) => {
    if (/\.m?js$/.test(new URL(incoming.url, origin).pathname)) await gate;
    const upstream = request(origin + incoming.url, { headers: incoming.headers }, response => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    upstream.on("error", () => outgoing.destroy());
    upstream.end();
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const nav = browser.goto(`http://127.0.0.1:${proxy.address().port}/form`);
  nav.catch(() => {});
  try {
    await waitFor(() => browser.evaluate('!!document.querySelector("textarea")'), "pre-hydration field");
    assert.equal(await browser.evaluate(attached("textarea")), false);
    await browser.evaluate('document.querySelector("textarea").value = "early"');
    release();
    await nav;
    await waitFor(() => browser.evaluate(attached("textarea")), "hydrate the field only");
    assert.equal(await browser.evaluate('document.querySelector("textarea").value'), "early");
    assert.equal(await browser.evaluate(attached('button[type="submit"]')), false);
  } finally {
    release();
    proxy.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
  }
}

async function verify(browser, name) {
  let full, islands;
  for (const width of [800, 1200]) {
    await browser.viewport(width);
    for (const path of ["/", "/live", "/zero", "/one", "/both"]) {
      const label = name + " " + width + " " + path;
      await browser.goto(origin + path);
      const data = await browser.evaluate(position);
      assert.equal(data.length, path === "/one" ? 1 : 2, label);
      assert.deepEqual(data.map(item => item.reference), path === "/one" ? [1280] : [1280, 640], label);
      assert.equal(new Set(data.map(item => item.id)).size, data.length, label);
      assert.equal(new Set(data.map(item => item.style)).size, 1, label);
      for (const item of data) assert.ok(Math.abs(item.padding - (width < 1024 ? 16 : 32) * item.width / item.reference) < 0.4, label);
      if (path === "/both" || path === "/one") {
        await waitFor(() => browser.evaluate(attached("[data-counter=wide]")), label + " island hydration");
        assert.equal(await browser.evaluate(attached("h2")), false, label);
        assert.equal(await browser.evaluate('document.querySelectorAll(".cmp-ui[data-tsl-island] > .cmp-ui").length'), 0, label);
        assert.equal(await browser.evaluate('document.querySelectorAll(".cmp-ui[data-tsl-island]").length'), data.length, label);
        assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("[data-tsl-island]")).display'), "contents", label);
        await click(browser, "[data-counter=wide]");
        await waitFor(() => browser.evaluate('document.querySelector("[data-counter=wide]").textContent === "wide 2"'), label + " own state");
        if (path === "/both") {
          assert.equal(await browser.evaluate('document.querySelector("[data-counter=narrow]").textContent'), "narrow 2", label);
          islands = await browser.evaluate(scripts);
        }
      } else if (path === "/zero") {
        assert.deepEqual(await browser.evaluate(scripts), [], label);
        assert.equal(await browser.evaluate('document.querySelectorAll("script,link[rel=modulepreload]").length'), 0, label);
      } else {
        await waitFor(() => browser.evaluate(attached("h2")), label + " full hydration");
        if (path === "/") full = await browser.evaluate(scripts);
        // A real SPA link reuses the component with a different column reference.
        if (path === "/") {
          await browser.evaluate('window.__cqiSpa = true');
          await click(browser, 'a[href="/shift"]');
          await waitFor(async () => (await browser.evaluate("location.pathname === '/shift' && window.__cqiSpa")) &&
            (await browser.evaluate(position))[0]?.reference === 640, label + " SPA");
          const [moved] = await browser.evaluate(position);
          assert.ok(Math.abs(moved.padding - (width < 1024 ? 16 : 32) * moved.width / moved.reference) < 0.4, label + " SPA padding");
        }
      }
      if (path === "/both") console.log("FORMAL_CQI", JSON.stringify({ name, width, data }));
    }
  }

  await browser.goto(origin + "/plain");
  assert.deepEqual(await browser.evaluate(scripts), []);
  assert.equal(await browser.evaluate('document.querySelectorAll("script,link[rel=modulepreload]").length'), 0);
  assert.ok(islands.some(asset => full.some(shared => shared.path === asset.path)), "Full and Island must share chunks");
  assert.equal(new Set(islands.map(asset => asset.path)).size, islands.length, "no repeated Island request");
  assert.ok(!islands.some(asset => /\/(?:routes|index)-/.test(asset.path)), "island mode omits route bootstrap");
  console.log("FORMAL_NETWORK", JSON.stringify({ name, full, islands }));

  await browser.goto(origin + "/form");
  await waitFor(() => browser.evaluate(attached("textarea")), "form island readiness");
  await browser.evaluate('document.querySelector("textarea").focus()');
  await browser.press(" ");
  await waitFor(() => browser.evaluate('Number(document.querySelector("textarea").dataset.edits) > 0'), "native input and React event");
  const edited = await browser.evaluate('document.querySelector("textarea").value');
  await click(browser, 'button[type="submit"]');
  await waitFor(() => browser.evaluate('location.pathname === "/api/echo"'), "native form GET");
  assert.equal(new URL(await browser.evaluate("location.href")).searchParams.get("notes"), edited);
  await beforeHydration(browser);
  assert.deepEqual(browser.errors, [], name);
  console.log(`TESSELANE formal islands (${name}): CQI, zero/one/multiple, shared React, local state, native form and pre-hydration edits passed`);
}

try {
  await inProject(root, buildStaticSite);
  server = spawn(process.execPath, [cli, "start"], { cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => logs.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/both")).ok, "production node");
  for (const [name, start] of drivers()) {
    let browser;
    try { browser = await start(); }
    catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE formal islands (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    try { await verify(browser, name); }
    finally { await browser.close(); }
  }
} catch (error) {
  console.error(logs.join(""));
  throw error;
} finally {
  await stop(server);
  await removeTesselaneProject(root);
}
