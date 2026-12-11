import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const source = `
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";

export default function Embeds() {
  const [count, setCount] = useState(0);
  return <main>
    <style>{"body { margin:0 } html { scrollbar-width:none }"}</style>
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            Heading2[] "Header{br[]}next"
            Detail[] "Before{br[]}After {[font-bold]tag} {Ruby[text-red-500]創造=そうぞう} H{Sub[]2}O and m{Sup[text-xl:2xl ps-[2px]]2}"
            Button[] "Button {Sup[]A}{Sub[]B}"
    \`}
    <button id="probe" type="button" onClick={() => setCount(count + 1)}>{count}</button>
  </main>;
}
`;

const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const devPort = await getFreePort();
const port = await getFreePort();
const origin = `http://127.0.0.1:${port}`;
const root = await createTesselaneProject({
  "src/routes/index.tsx": source,
  "src/routes/live.tsx": source,
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": source,
  "src/routes/zero.server.ts": 'export const hydration = "none";',
}, {
  config: `import react from "@tesselane/react"; export default {
    integrations: [react()], server: { port: ${devPort}, strictPort: true }
  };`,
});

let production;
let dev;
const open = [];
const output = [];
const hydrated = `Object.keys(document.getElementById("root") ?? {}).some(key => key.startsWith("__reactContainer"))`;
const read = `(() => {
  const p = document.querySelector("p.ui-detail");
  const ruby = p.querySelector("ruby");
  const rt = ruby.querySelector("rt");
  const sub = p.querySelector("sub");
  const sup = p.querySelector("sup");
  const range = document.createRange();
  const y = (node) => { range.selectNodeContents(node); return range.getBoundingClientRect().top; };
  return {
    tags: [...p.children].map(node => node.tagName),
    heading: document.querySelector("h2.ui-heading > br") !== null,
    // The Button's mixed text is one flex item (span), so Sup / Sub keep their vertical alignment.
    button: [...document.querySelector("button.ui-button").children].map(node => node.tagName + ">" + [...node.children].map(child => child.tagName).join("+")),
    wrappers: document.querySelectorAll(".cmp-ui").length,
    newLine: y(p.childNodes[2]) > y(p.firstChild),
    ruby: [ruby.firstChild.textContent, rt.textContent],
    rubyPosition: rt.getBoundingClientRect().top < ruby.getBoundingClientRect().top,
    rubyColor: getComputedStyle(ruby).color,
    baseColor: getComputedStyle(p).color,
    subAlign: getComputedStyle(sub).verticalAlign,
    supAlign: getComputedStyle(sup).verticalAlign,
    weight: Number(getComputedStyle(p.querySelector(".ui-inline")).fontWeight),
    font: parseFloat(getComputedStyle(sup).fontSize),
    padding: parseFloat(getComputedStyle(sup).paddingInlineStart),
    column: p.closest("tsl-column").getBoundingClientRect().width,
    scripts: document.querySelectorAll("script[type=module]").length,
  };
})()`;

try {
  await inProject(root, buildStaticSite);
  const html = await readFile(join(root, "dist/zero/index.html"), "utf8");
  assert.doesNotMatch(html, /<script|modulepreload|data-tsl-ssg/);
  production = spawn(process.execPath, [cli, "start"], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [production.stdout, production.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/live")).ok, "production server");

  for (const [name, start] of drivers()) {
    if (!start) {
      console.log(`TESSELANE text (${name}): NOT VERIFIED (Playwright unavailable)`);
      continue;
    }
    let driver;
    try {
      driver = await start();
    } catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE text (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    open.push(driver);
    for (const width of [1280, 800]) {
      await driver.viewport(width);
      for (const path of ["/", "/live", "/zero"]) {
        await driver.goto(origin + path);
        await waitFor(() => driver.evaluate(path === "/zero"
          ? 'location.pathname === "/zero" && document.querySelector("p ruby") !== null'
          : `location.pathname === ${JSON.stringify(path)} && ${hydrated}`), `${path} ready`);
        const result = await driver.evaluate(read);
        const label = `${driver.name} ${path} ${width}`;
        assert.deepEqual(result.tags, ["BR", "SPAN", "RUBY", "SUB", "SUP"], label);
        assert.equal(result.heading, true, label);
        assert.deepEqual(result.button, ["SPAN>SUP+SUB"], label);
        assert.equal(result.wrappers, 3, label);
        assert.equal(result.newLine, true, label);
        assert.deepEqual(result.ruby, ["創造", "そうぞう"], label);
        assert.equal(result.rubyPosition, true, label);
        assert.notEqual(result.rubyColor, result.baseColor, label);
        assert.equal(result.subAlign, "sub", label);
        assert.equal(result.supAlign, "super", label);
        assert.ok(result.weight >= 700, label);
        assert.ok(Math.abs(result.font - result.column * (width >= 1024 ? 24 : 20) / 1280) < .06, label);
        assert.equal(result.padding, 2, label);
        if (path === "/zero") {
          assert.equal(result.scripts, 0, label);
          assert.equal(await driver.evaluate(hydrated), false, label);
          await driver.evaluate("document.getElementById('probe').click()");
          assert.equal(await driver.evaluate("document.getElementById('probe').textContent"), "0", label);
        } else {
          await driver.evaluate("document.getElementById('probe').click()");
          await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), label);
        }
      }
    }
    assert.deepEqual(driver.errors, [], `${driver.name} hydration and runtime errors`);
    console.log(`TESSELANE text (${driver.name}): tags, display, styles, SP:PC, SSG, SSR/hydration and Zero-JS passed`);
  }
  assert.ok(open.length > 0, "no browser verified");

  dev = await inProject(root, startDevServer);
  const file = join(root, "src/routes/index.tsx");
  for (const [index, driver] of open.entries()) {
    const initial = index === 0 ? "そうぞう" : `updated ${index - 1}`;
    const next = `updated ${index}`;
    await driver.goto(`http://localhost:${devPort}/`);
    await waitFor(() => driver.evaluate(`document.querySelector("rt")?.textContent === ${JSON.stringify(initial)} && ${hydrated}`), "dev page");
    await driver.evaluate("document.getElementById('probe').click()");
    await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), "dev interactive");
    const css = await driver.evaluate('getComputedStyle(document.querySelector("ruby")).color');
    await writeFile(file, (await readFile(file, "utf8"))
      .replace(initial, next)
      .replace(index % 2 === 0 ? "text-red-500" : "text-blue-500", index % 2 === 0 ? "text-blue-500" : "text-red-500"));
    await waitFor(() => driver.evaluate(`document.querySelector("rt")?.textContent === ${JSON.stringify(next)} &&
      getComputedStyle(document.querySelector("ruby")).color !== ${JSON.stringify(css)}`), "embed and utility HMR");
    assert.deepEqual(driver.errors, [], `${driver.name} no dev errors`);
    console.log(`TESSELANE text (${driver.name}): embed and CSS HMR passed`);
  }
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await Promise.all(open.map(driver => driver.close()));
  await dev?.close();
  await stop(production);
  await removeTesselaneProject(root);
}
