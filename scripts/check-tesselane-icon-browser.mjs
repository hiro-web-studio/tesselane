import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const page = `
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";
export default function Page() {
  const [count, setCount] = useState(0);
  return <main>
    <style>{"body {margin:0} html {scrollbar-width:none}"}</style>
    <button id="probe" type="button" onClick={() => setCount(count + 1)}>{count}</button>
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            Icon[data-icon="standalone" aria-label="メール"] "mail"
            Heading2[] "{Icon[]mail}Contact"
            Detail[text-blue-500 text-xl:2xl] "{Strong[]{Icon[]check}Ready} {Icon[text-red-500]heart}"
            Detail[] "{Icon[tall]star}"
            Button[] "{Icon[]mail}お問い合わせ{Icon[]arrow-right}"
            Button[] "{Icon[]mail} Optional leading space"
            Button[aria-label="メールを送る"] "{Icon[]mail}"
            Button[] "Plain Button"
            Media[] "marker.svg"
    \`}
  </main>;
}
`;
const port = await getFreePort();
const devPort = await getFreePort();
const origin = `http://127.0.0.1:${port}`;
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const root = await createTesselaneProject({
  "src/routes/index.tsx": page,
  "src/routes/live.tsx": page,
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": page,
  "src/routes/zero.server.ts": 'export const hydration = "none";',
  "public/assets-fixture/marker.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"/>',
}, {
  config: `import react from "@tesselane/react"; export default {
    integrations: [react()], server: { port: ${devPort}, strictPort: true },
    css: {
      responsive: { container: "page", pc: "900px", bodyContainer: "auto" },
      rules: { tall: { inlineSize: "31px", blockSize: "19px", strokeWidth: "4", stroke: "red", fill: "blue" } },
    },
  };`,
});

const hydrated = 'Object.keys(document.getElementById("root") ?? {}).some(key => key.startsWith("__reactContainer"))';
const read = `(() => {
  const css = getComputedStyle;
  const named = document.querySelector("[data-icon=standalone]");
  const heading = document.querySelector("h2");
  const detail = document.querySelector(".ui-detail");
  const inherited = detail.querySelector("strong > svg");
  const override = detail.querySelector(":scope > svg");
  const custom = document.querySelectorAll(".ui-detail svg")[2];
  const button = document.querySelector(".ui-button");
  const iconOnly = document.querySelector("button[aria-label]");
  const resources = performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname);
  return {
    column: inherited.closest("tsl-column").getBoundingClientRect().width,
    namespace: [named.namespaceURI, named.firstElementChild.namespaceURI],
    standaloneBoundary: named.parentElement.className,
    heading: [heading.id, heading.textContent, heading.firstElementChild.getAttribute("aria-hidden")],
    named: [named.getAttribute("aria-label"), named.getAttribute("role"), named.getAttribute("aria-hidden")],
    geometry: named.firstElementChild.getAttribute("d"),
    inherited: [css(detail).color, css(inherited).color, css(inherited).stroke, parseFloat(css(inherited).fontSize), parseFloat(css(inherited).inlineSize), parseFloat(css(inherited).blockSize)],
    override: css(override).color,
    defaultLayout: [css(inherited).display, css(inherited).verticalAlign],
    custom: [css(custom).inlineSize, css(custom).blockSize, css(custom).stroke, css(custom).strokeWidth, css(custom).fill],
    button: [...button.childNodes].map(node => node.localName ?? node.textContent),
    buttonSpace: document.querySelectorAll(".ui-button")[1].lastChild.textContent,
    buttonMode: [css(button).display, css(document.querySelectorAll(".ui-button")[3]).display],
    iconOnly: [iconOnly.getAttribute("aria-label"), iconOnly.children[0].getAttribute("aria-hidden"), iconOnly.children.length],
    image: document.querySelector("img").getAttribute("src"),
    scripts: document.scripts.length + document.querySelectorAll("link[rel=modulepreload]").length,
    svgRequests: resources.filter(path => /\\.svg$|lucide/i.test(path)),
    jsRequests: resources.filter(path => /\\.m?js$/.test(path)),
  };
})()`;

let server;
let dev;
const browsers = [];
const log = [];
try {
  await inProject(root, buildStaticSite);
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => log.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/live")).ok, "production SSR");

  for (const [name, start] of drivers()) {
    let driver;
    try {
      if (!start) throw new Error("Playwright unavailable");
      driver = await start();
    } catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE Icon (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    browsers.push(driver);
    for (const width of [800, 960]) {
      await driver.viewport(width);
      for (const path of ["/", "/live", "/zero"]) {
        const label = `${name} ${width}px ${path}`;
        await driver.goto(origin + path);
        await waitFor(() => driver.evaluate(path === "/zero" ? 'document.querySelector("svg.ui-icon") !== null' : hydrated), label);
        await waitFor(() => driver.evaluate('document.querySelector("img")?.naturalWidth > 0'), label + " Media");
        const data = await driver.evaluate(read);
        assert.deepEqual(data.namespace, ["http://www.w3.org/2000/svg", "http://www.w3.org/2000/svg"], label);
        assert.equal(data.standaloneBoundary, "cmp-ui", label);
        assert.deepEqual(data.named, ["メール", "img", null], label);
        assert.deepEqual(data.heading, ["contact", "Contact", "true"], label);
        assert.match(data.geometry, /^m22 7-8\.991/);
        assert.deepEqual(data.inherited.slice(0, 3), Array(3).fill(data.inherited[0]), label);
        assert.notEqual(data.override, data.inherited[0], label);
        assert.ok(Math.abs(data.inherited[3] - data.column * (width < 900 ? 20 : 24) / 1280) < 0.07, label);
        assert.ok(data.inherited.slice(4).every(size => Math.abs(size - data.inherited[3]) < 0.04), label);
        assert.deepEqual(data.defaultLayout, ["inline", "baseline"], label);
        assert.deepEqual(data.custom, ["31px", "19px", "rgb(255, 0, 0)", "4px", "rgb(0, 0, 255)"], label);
        assert.deepEqual(data.button, ["svg", "お問い合わせ", "svg"], label);
        assert.equal(data.buttonSpace, " Optional leading space", label);
        assert.equal(data.buttonMode[0], data.buttonMode[1], label);
        assert.deepEqual(data.iconOnly, ["メールを送る", "true", 1], label);
        assert.equal(data.image, "/assets-fixture/marker.svg", label);
        assert.deepEqual(data.svgRequests, [data.image], label);
        if (driver.role) {
          assert.equal(await driver.role("img", "メール"), 1, label);
          assert.equal(await driver.role("button", "メールを送る"), 1, label);
        }
        if (path === "/zero") {
          assert.equal(data.scripts, 0, label);
          assert.deepEqual(data.jsRequests, [], label);
          assert.equal(await driver.evaluate(hydrated), false, label);
        } else {
          await driver.evaluate("document.getElementById('probe').click()");
          await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), label);
        }
      }
    }
    assert.deepEqual(driver.errors, [], name);
    console.log(`TESSELANE Icon (${name}): SVG, style inheritance, SP:PC/CQI, accessibility, SSG, SSR/Hydration, Media and Zero-JS passed`);
  }

  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  const devSsr = await fetch(devOrigin + "/live", { headers: { accept: "text/html" } });
  assert.equal(devSsr.status, 200);
  assert.match(await devSsr.text(), /<h2[^>]+id="contact"[^>]*><svg class="ui ui-icon"/);
  const file = join(root, "src/routes/index.tsx");
  for (const [index, driver] of browsers.entries()) {
    await driver.goto(devOrigin);
    await waitFor(() => driver.evaluate(`${hydrated} && document.querySelector("[data-icon=standalone]") !== null`), "dev ready");
    await driver.evaluate("document.getElementById('probe').click()");
    await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), "dev interactive");
    const original = await driver.evaluate(read);
    const oldName = index % 2 ? "star" : "mail";
    const newName = index % 2 ? "mail" : "star";
    const oldColor = index % 2 ? "text-green-500" : "text-red-500";
    const newColor = index % 2 ? "text-red-500" : "text-green-500";
    await writeFile(file, (await readFile(file, "utf8")).replace(`aria-label="メール"] "${oldName}"`, `aria-label="メール"] "${newName}"`).replace(oldColor, newColor));
    await waitFor(async () => {
      const next = await driver.evaluate(read);
      return next.geometry !== original.geometry && next.override !== original.override;
    }, "Icon geometry and CSS HMR");
    assert.equal(await driver.evaluate("document.getElementById('probe').textContent"), "1");
    assert.deepEqual(driver.errors, [], driver.name);
    console.log(`TESSELANE Icon (${driver.name}): geometry and CSS HMR with state preservation passed`);
  }
} catch (error) {
  console.error(log.join(""));
  throw error;
} finally {
  await Promise.all(browsers.map(browser => browser.close()));
  await dev?.close();
  await stop(server);
  await removeTesselaneProject(root);
}
