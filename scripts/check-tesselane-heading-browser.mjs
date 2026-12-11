import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { headingIds, headingLevels, headingProject } from "../tests/helpers/heading-fixture.mjs";
import { inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const port = await getFreePort();
const devPort = await getFreePort();
const root = await headingProject(devPort);
const origin = `http://127.0.0.1:${port}`;
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const hydrated = `Object.keys(document.getElementById("root") ?? {}).some(key => key.startsWith("__reactContainer"))`;
const ids = `[...document.querySelectorAll(".ui-heading")].map(node => node.id)`;
const read = `(() => {
  const headings = [...document.querySelectorAll(".ui-heading")];
  const details = [...document.querySelectorAll(".ui-detail")];
  const brTop = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect().top;
  };
  return {
    levels: headings.map(node => Number(node.tagName.slice(1))),
    ids: headings.map(node => node.id),
    inherited: [0, 4, 5, 6].map(index => {
      const css = getComputedStyle(headings[index]);
      return [css.fontSize, css.fontWeight, css.marginBlockStart, css.marginBlockEnd];
    }),
    designs: [2, 3].map(index => {
      const css = getComputedStyle(headings[index]);
      return [parseFloat(css.fontSize), css.fontWeight];
    }),
    plainJSX: getComputedStyle(document.getElementById("plain-jsx")).fontSize,
    types: [...details[3].children].map(node => node.tagName),
    actualBreaks: details.slice(0, 3).map(node => brTop(node.lastChild) > brTop(node.firstChild)),
    visibleWords: details[4].textContent,
    scriptCount: document.scripts.length,
    modulepreload: document.querySelectorAll("link[rel=modulepreload]").length,
  };
})()`;
const browsers = [];
let production;
let dev;
const log = [];
try {
  await inProject(root, buildStaticSite);
  production = spawn(process.execPath, [cli, "start"], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [production.stdout, production.stderr]) stream.on("data", chunk => log.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/live")).ok, "production ready");
  const responses = await Promise.all([fetch(origin + "/live"), fetch(origin + "/live")]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.deepEqual([...html.matchAll(/<h[1-6] class="ui ui-heading"[^>]* id="([^"]+)"/g)].map(match => match[1]), headingIds);
  }
  for (const [name, start] of drivers()) {
    let driver;
    try {
      if (!start) throw new Error("Playwright unavailable");
      driver = await start();
    } catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE headings (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    browsers.push(driver);
    for (const width of [800, 960]) {
      await driver.viewport(width);
      for (const path of ["/", "/live", "/zero"]) {
        const label = `${name} ${width}px ${path}`;
        await driver.goto(origin + path);
        await waitFor(() => driver.evaluate(path === "/zero"
          ? 'document.querySelector("h6.ui-heading") !== null'
          : hydrated), label);
        const result = await driver.evaluate(read);
        assert.deepEqual(result.ids, headingIds, label);
        assert.deepEqual(result.levels, headingLevels, label);
        assert.deepEqual(result.inherited, Array.from({ length: 4 }, () => ["19px", "500", "0px", "0px"]), label);
        assert.ok(result.designs[0][0] < 19 && result.designs[1][0] > result.designs[0][0], label);
        assert.deepEqual(result.designs.map(design => design[1]), ["400", "700"], label);
        assert.notEqual(result.plainJSX, "19px", label);
        assert.deepEqual(result.types, ["STRONG", "EM", "MARK", "CODE", "SMALL", "DEL", "INS", "S", "B", "I", "U"], label);
        assert.deepEqual(result.actualBreaks, width === 800 ? [true, false, true] : [false, true, true], label);
        assert.equal(result.visibleWords, "A  B", label);
        await driver.evaluate("document.getElementById('anchor').click()");
        await waitFor(() => driver.evaluate("location.hash === '#service-3' && document.querySelector(':target').id === 'service-3'"), label);
        if (path === "/zero") {
          assert.equal(result.scriptCount + result.modulepreload, 0, label);
          assert.equal(await driver.evaluate(hydrated), false, label);
        } else {
          await driver.evaluate("document.getElementById('probe').click()");
          await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), label);
        }
      }
    }
    await driver.goto(origin);
    await waitFor(() => driver.evaluate(hydrated), "before SPA navigation");
    await driver.evaluate("window.headingNavigationProbe = true; document.getElementById('next-route').click()");
    await waitFor(() => driver.evaluate(`location.pathname === "/other" && JSON.stringify(${ids}) === '["service-3","service-4"]'`), "SPA heading IDs");
    assert.equal(await driver.evaluate("window.headingNavigationProbe"), true);
    await driver.evaluate("history.back()");
    await waitFor(() => driver.evaluate(`location.pathname === "/" && JSON.stringify(${ids}) === '${JSON.stringify(headingIds)}'`), "SPA heading IDs after back");
    assert.deepEqual(driver.errors, [], `${name} hydration and runtime`);
    console.log(`TESSELANE headings (${name}): Heading1–6, scoped reset, utilities, semantic tags, SP:PC, anchors, SSG/SSR, Hydration, SPA and Zero-JS passed`);
  }
  assert.ok(browsers.length, "no browser verified");

  dev = await inProject(root, startDevServer);
  const file = join(root, "src/routes/index.tsx");
  for (const [index, driver] of browsers.entries()) {
    await driver.goto(`http://localhost:${devPort}/`);
    await waitFor(() => driver.evaluate(hydrated), "development page");
    const initial = await driver.evaluate(ids);
    await driver.evaluate("document.getElementById('probe').click()");
    await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), "dev page interactive");
    const next = `Variants ${index}`;
    const previous = index === 0 ? "Variants" : `Variants ${index - 1}`;
    await writeFile(file, (await readFile(file, "utf8")).replace(previous, next));
    await waitFor(() => driver.evaluate(`document.querySelector("h5.ui-heading")?.id === "variants-${index}"`), "heading HMR");
    const updated = await driver.evaluate(ids);
    assert.deepEqual(updated.filter(id => !id.startsWith("variants")), initial.filter(id => !id.startsWith("variants")));
    assert.equal(await driver.evaluate("document.getElementById('probe').textContent"), "1");
    assert.deepEqual(driver.errors, [], `${driver.name} development`);
    console.log(`TESSELANE headings (${driver.name}): Heading ID HMR and state preservation passed`);
  }
} catch (error) {
  console.error(log.join(""));
  throw error;
} finally {
  await Promise.all(browsers.map(driver => driver.close()));
  await dev?.close();
  await stop(production);
  await removeTesselaneProject(root);
}
