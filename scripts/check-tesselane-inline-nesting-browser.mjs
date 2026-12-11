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
    <style>{"body {margin:0} html {scrollbar-width:none} .wrap p,.wide p {font:16px monospace} .wrap p {width:56px} .wide p {width:220px}"}</style>
    <a id="anchor" href="#future-page-4">Jump</a>
    <button id="probe" type="button" onClick={() => setCount(count + 1)}>{count}</button>
    <div className="wrap">{tesselane\`Detail[] "Alpha{wbr[]}Bravo"\`}</div>
    <div className="wide">{tesselane\`Detail[] "Alpha{wbr[]}Bravo"\`}</div>
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            Heading1[] "{[font-bold]Future{br[sp]}Page}"
            Heading2[] "Future Page 2"
            Heading3[id="future-page"] "Manual"
            Detail[] "{Abbr[title-[HyperText Markup Language]]{Strong[]HTML}} {Cite[]作品} {Q[cite-[https://example.com/a?q=a-b&x=1]]引用} {Dfn[title-Term]定義} {Kbd[text-sm:lg ps-[2px]]Enter} {Samp[]Output} {Var[]x} {Time[datetime-2026-12-09]12月9日} {Data[value-A001]商品} {Bdi[dir-auto]文字} {Bdo[dir-rtl]ABCDE}"
            Detail[] "{[text-blue-500 font-bold]H{Sub[]2}O{Strong[text-red-500]Inner}}"
            Button[] "{Em[]Go{wbr[]}}"
    \`}
  </main>;
}
`;
const port = await getFreePort();
const devPort = await getFreePort();
const origin = `http://127.0.0.1:${port}`;
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const expectedIds = ["future-page-3", "future-page-4", "future-page-2", "future-page"];
const root = await createTesselaneProject({
  "src/routes/__root.tsx": 'import { tesselane } from "@tesselane/react/dom"; export default function Layout({children}) { return <>{tesselane`Heading2[] "Future{wbr[]} Page"`}{children}</>; }',
  "src/routes/index.tsx": page,
  "src/routes/live.tsx": page,
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": page,
  "src/routes/zero.server.ts": 'export const hydration = "none";',
}, {
  config: `import react from "@tesselane/react"; export default {
    integrations: [react()], server: { port: ${devPort}, strictPort: true },
    css: { responsive: { container: "page", pc: "900px", bodyContainer: "auto" } },
  };`,
});

const hydrated = 'Object.keys(document.getElementById("root") ?? {}).some(key => key.startsWith("__reactContainer"))';
const read = `(() => {
  const css = getComputedStyle;
  const all = selector => [...document.querySelectorAll(selector)];
  const text = document.querySelector("sub").parentElement;
  const kbd = document.querySelector("kbd");
  const y = node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect().top;
  };
  const wraps = selector => {
    const node = document.querySelector(selector);
    return y(node.lastChild) > y(node.firstChild);
  };
  const node = document.querySelector(".ui-heading span");
  return {
    ids: all(".ui-heading").map(heading => heading.id),
    wbr: [wraps(".wrap p"), wraps(".wide p")],
    br: y(node.lastChild) > y(node.firstChild),
    tags: [...document.querySelector("abbr").parentElement.children].map(element => element.tagName),
    abbr: document.querySelector("abbr").title,
    abbrNested: document.querySelector("abbr > strong").textContent,
    q: document.querySelector("q").getAttribute("cite"),
    quotationMarks: css(document.querySelector("q"), "::before").content,
    dfn: document.querySelector("dfn").title,
    time: document.querySelector("time").dateTime,
    data: document.querySelector("data").value,
    bdi: document.querySelector("bdi").dir,
    bdo: css(document.querySelector("bdo")).direction,
    inherited: [css(text).color, css(text.querySelector("sub")).color, css(text.querySelector("sub")).fontWeight],
    override: css(text.querySelector("strong")).color,
    vertical: css(text.querySelector("sub")).verticalAlign,
    column: kbd.closest("tsl-column").getBoundingClientRect().width,
    font: parseFloat(css(kbd).fontSize),
    padding: parseFloat(css(kbd).paddingInlineStart),
    scripts: document.scripts.length + document.querySelectorAll("link[rel=modulepreload]").length,
  };
})()`;

let server;
let dev;
const browsers = [];
const log = [];
try {
  await inProject(root, buildStaticSite);
  const staticHtml = await readFile(join(root, "dist/zero/index.html"), "utf8");
  assert.doesNotMatch(staticHtml, /<script|modulepreload/);
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => log.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/live")).ok, "production SSR");
  const initial = await (await fetch(origin + "/live")).text();
  assert.deepEqual([...initial.matchAll(/<h[1-6] class="ui ui-heading"[^>]* id="([^"]+)"/g)].map(match => match[1]), expectedIds);

  for (const [name, start] of drivers()) {
    let driver;
    try {
      if (!start) throw new Error("Playwright unavailable");
      driver = await start();
    } catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE inline nesting (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    browsers.push(driver);
    for (const width of [800, 960]) {
      await driver.viewport(width);
      for (const path of ["/", "/live", "/zero"]) {
        const label = `${name} ${width}px ${path}`;
        await driver.goto(origin + path);
        await waitFor(() => driver.evaluate(path === "/zero" ? 'document.querySelector("bdo") !== null' : hydrated), label);
        const data = await driver.evaluate(read);
        assert.deepEqual(data.ids, expectedIds, label);
        assert.deepEqual(data.wbr, [true, false], label);
        assert.equal(data.br, width < 900, label);
        assert.deepEqual(data.tags, ["ABBR", "CITE", "Q", "DFN", "KBD", "SAMP", "VAR", "TIME", "DATA", "BDI", "BDO"], label);
        assert.deepEqual([data.abbr, data.abbrNested, data.q, data.dfn, data.time, data.data, data.bdi, data.bdo],
          ["HyperText Markup Language", "HTML", "https://example.com/a?q=a-b&x=1", "Term", "2026-12-09", "A001", "auto", "rtl"], label);
        assert.equal(data.quotationMarks, "open-quote", label);
        assert.equal(data.inherited[0], data.inherited[1], label);
        assert.equal(data.inherited[2], "700", label);
        assert.notEqual(data.override, data.inherited[0], label);
        assert.equal(data.vertical, "sub", label);
        assert.ok(Math.abs(data.font - data.column * (width < 900 ? 14 : 18) / 1280) < 0.07, label);
        assert.equal(data.padding, 2, label);
        await driver.evaluate("document.getElementById('anchor').click()");
        await waitFor(() => driver.evaluate("document.querySelector(':target')?.id === 'future-page-4'"), label);
        if (path === "/zero") {
          assert.equal(data.scripts, 0, label);
          assert.equal(await driver.evaluate(hydrated), false, label);
        } else {
          await driver.evaluate("document.getElementById('probe').click()");
          await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), label);
        }
      }
    }
    assert.deepEqual(driver.errors, [], `${name} hydration`);
    console.log(`TESSELANE inline nesting (${name}): semantics, attributes, WBR, cascade, SP:PC, CQI, IDs, SSG, SSR/Hydration and Zero-JS passed`);
  }
  assert.ok(browsers.length, "no browser verified");

  dev = await inProject(root, startDevServer);
  const file = join(root, "src/routes/index.tsx");
  for (const [index, driver] of browsers.entries()) {
    const title = index === 0 ? "HyperText Markup Language" : `Modified ${index - 1}`;
    await driver.goto(`http://localhost:${devPort}/`);
    await waitFor(() => driver.evaluate(`${hydrated} && document.querySelector("abbr")?.title === ${JSON.stringify(title)}`), "dev ready");
    await driver.evaluate("document.getElementById('probe').click()");
    await waitFor(() => driver.evaluate("document.getElementById('probe').textContent === '1'"), "dev interactive");
    const { override } = await driver.evaluate(read);
    const color = index % 2 ? "text-green-500" : "text-red-500";
    const next = index % 2 ? "text-red-500" : "text-green-500";
    await writeFile(file, (await readFile(file, "utf8")).replace(title, `Modified ${index}`).replace(color, next));
    await waitFor(async () => {
      const data = await driver.evaluate(read);
      return data.abbr === `Modified ${index}` && data.override !== override;
    }, "nested text and CSS HMR");
    assert.equal(await driver.evaluate("document.getElementById('probe').textContent"), "1");
    assert.deepEqual((await driver.evaluate(read)).ids, expectedIds);
    assert.deepEqual(driver.errors, [], `${driver.name} dev`);
    console.log(`TESSELANE inline nesting (${driver.name}): attribute/CSS HMR and state preservation passed`);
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
