import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { dynamicFiles, dynamicSource } from "../tests/helpers/dynamic-fixture.mjs";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const port = await getFreePort();
const devPort = await getFreePort();
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const root = await createTesselaneProject(dynamicFiles, {
  config: `import react from "@tesselane/react"; export default { integrations:[react()], server:{port:${devPort}, strictPort:true} };`,
});
const origin = `http://127.0.0.1:${port}`;
const ready = 'document.querySelector("[data-ref=alpha]")?.dataset.ready === "yes"';
const readIds = 'Array.from(document.querySelectorAll("h2"), h => h.id)';
const click = (driver, selector) => driver.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
let child;
let dev;
const browsers = [];
const logs = [];

try {
  await inProject(root, buildStaticSite);
  child = spawn(process.execPath, [cli, "start"], { cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => logs.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/live")).ok, "production SSR");
  for (const [name, start] of drivers()) {
    try { browsers.push(await start()); }
    catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE dynamic (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
    }
  }
  for (const browser of browsers) {
    for (const route of ["/", "/live", "/zero"]) {
      const html = await (await fetch(origin + route)).text();
      assert.match(html, /id="my-title"/);
      assert.match(html, /id="my-title-2"/);
      assert.match(html, /&lt;b&gt; \{Icon\[\]mail\}/);
      assert.doesNotMatch(html, /data-tsl-bind-/);
      await browser.goto(origin + route);
      if (route === "/zero") {
        assert.doesNotMatch(html, /<script|modulepreload/);
        assert.deepEqual(await browser.evaluate(readIds), ["my-title", "my-title-2"]);
        await click(browser, "#count");
        assert.equal(await browser.evaluate('document.querySelector("#count").textContent'), "Count 0");
        continue;
      }
      await waitFor(() => browser.evaluate(ready), route + " hydrated");
      assert.deepEqual(await browser.evaluate(readIds), ["my-title", "my-title-2"]);
      assert.equal(await browser.evaluate('document.querySelectorAll("tsl-column").length'), 1);
      assert.equal(await browser.evaluate('document.querySelector("#editor").value'), "initial");
      await click(browser, 'form button[type="submit"]');
      await waitFor(() => browser.evaluate('document.querySelector("form").dataset.submitted === "true"'), "child submit bubbles to React form");
      assert.equal(new URL(await browser.evaluate("location.href")).pathname, route);
      await click(browser, "[data-inc=alpha]");
      await click(browser, "#reverse");
      await waitFor(() => browser.evaluate('document.querySelector("[data-item]").dataset.item === "beta"'), "keyed reorder");
      assert.equal(await browser.evaluate('document.querySelector("[data-item=alpha]").textContent'), "Context: 1");
      await click(browser, "#toggle");
      await waitFor(() => browser.evaluate('!document.querySelector("[data-item]")'), "conditional hide");
      await click(browser, "#toggle");
      await waitFor(() => browser.evaluate(ready), "conditional show");
      await click(browser, "#title");
      await waitFor(() => browser.evaluate('document.querySelector("h2").id === "new-title"'), "dynamic Heading ID");
      assert.deepEqual(await browser.evaluate(readIds), ["new-title", "new-title-2"]);
      await click(browser, "#count");
      await waitFor(() => browser.evaluate('document.querySelector("#disabled").disabled'), "dynamic boolean");
    }
    assert.deepEqual(browser.errors, []);
  }
  dev = await inProject(root, startDevServer);
  const file = join(root, "src/routes/index.tsx");
  for (const browser of browsers) {
    await writeFile(file, dynamicSource);
    await browser.goto(`http://localhost:${devPort}/`);
    await waitFor(() => browser.evaluate(ready), "dev");
    await click(browser, "#count");
    await click(browser, "[data-inc=alpha]");
    await waitFor(() => browser.evaluate('document.querySelector("#count").textContent === "Count 1" && document.querySelector("[data-item=alpha]").textContent === "Context: 1"'), "state before refresh");
    await writeFile(file, dynamicSource.replace('value="Context"', 'value="Updated"'));
    await waitFor(() => browser.evaluate('document.querySelector("[data-item=alpha]").textContent === "Updated: 1"'), "HMR keeps Hooks");
    assert.equal(await browser.evaluate('document.querySelector("#count").textContent'), "Count 1");
    assert.deepEqual(browser.errors, []);
    console.log(`TESSELANE dynamic (${browser.name}): SSG, SSR, headings, escaped values, key/state, refs, Context, Zero-JS and HMR passed`);
  }
} catch (error) {
  console.error(logs.join(""));
  throw error;
} finally {
  await Promise.all(browsers.map(browser => browser.close()));
  await dev?.close();
  await stop(child);
  await removeTesselaneProject(root);
}
