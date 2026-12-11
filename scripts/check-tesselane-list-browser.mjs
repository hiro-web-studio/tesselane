// Browser check for TESSELANE DOM lists (`List[]` / `List[ol]` / `List[dl]`
// with `Li[]` / `Dt[]` / `Dd[]`): native markers inside the item box, the
// marker on the text line of a simple item, ol start / reversed / value,
// nested lists, horizontal lists (flex, list-none, SP:PC), several UI and a
// wrapper inside an item, list semantics in the accessibility tree, and no
// hydration errors, in SSG (hydrated), SSR, a Zero-JS document, and
// development (template HMR). Chromium, Firefox, and WebKit through
// Playwright when available, Chromium through the DevTools protocol
// otherwise (see scripts/lib/browser-drivers.mjs).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, sleep, stop, waitFor } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#09f"/></svg>';

const page = `
import { tesselane } from "@tesselane/react/dom";
function NativeControls({ place }: { place: string }) {
  return <div data-k={place}>
    <ul><li>Plain</li></ul>
    <table><tbody><tr><th>Heading</th><td>Plain</td></tr></tbody></table>
    <form><input aria-label="Native input" /><button type="button">Plain</button></form>
    <svg width="23" height="24" aria-hidden="true" />
    <img src="/item.svg" alt="" width="20" height="10" />
  </div>;
}
export default function Lists() {
  return (
    <main>
      <style>{"html { scrollbar-width: none } body { margin: 0; font: 16px/1.5 sans-serif }"}</style>
      <NativeControls place="outside" />
      {tesselane\`
        Section[]
          Layout1[]
            "1",
            R1[maxWidth="1280"]
              List[gap-4 data-k="stack" aria-label="縦"]
                Li[data-k="simple"] "シンプルな項目のテキスト"
                Li[p-2 data-k="s1"]
                  Heading2[] "見出し"
                  Detail[] "本文{[font-bold]強調}"
                Li[data-k="s2"]
                  -[gap-2 data-k="inner"]
                    Media[data-k="img"] src="/item.svg" alt="画像"
                    Button[data-k="btn"] "押す"
                  List[ol start-3 reversed data-k="nested"]
                    Li[value-10 data-k="n1"] "入れ子"
                    Li[data-k="n2"] "入れ子2"
              List[flex flex-col:row gap-2:4 list-none data-k="row" aria-label="横"]
                Li[data-k="r1"] "A"
                Li[data-k="r2"] "B"
                Li[data-k="r3"] "C"
              List[dl data-k="dl"]
                Dt[data-k="dt"] "用語"
                Dd[data-k="dd"] "説明"
              Table[data-k="dsl-table"]
                Tr[]
                  Th[data-k="dsl-th"] "Heading"
                  Td[data-k="dsl-td"] "Plain"
              +[]
                \${<NativeControls place="inside" />}
      \`}
    </main>
  );
}
`;

const read = (driver) => driver.evaluate(`(() => {
  const get = (key) => document.querySelector('[data-k="' + key + '"]');
  const box = (key) => get(key).getBoundingClientRect();
  const s = (key) => getComputedStyle(get(key));
  const simple = get("simple"), text = simple.querySelector("p");
  const native = place => ["ul", "table", "th", "td", "form", "input", "button", "svg", "img"].map(tag => {
    const style = getComputedStyle(get(place).querySelector(tag));
    return [style.display, style.fontWeight, style.borderCollapse, style.listStylePosition,
      style.marginBlockStart, style.paddingInlineStart, style.objectFit, style.boxSizing];
  });
  return {
    column: get("stack").closest("tsl-column").getBoundingClientRect().width,
    body: document.body.getBoundingClientRect().width,
    tags: ["stack", "simple", "row", "r1", "nested", "n1", "dl", "dt", "dd"].map((key) => get(key).tagName + ">" + get(key).parentElement.tagName),
    lists: ["stack", "nested", "row", "dl"].map((key) => [s(key).display, s(key).marginTop, s(key).paddingLeft, s(key).listStyleType, s(key).listStylePosition]),
    items: ["simple", "s1", "n1", "r1"].map((key) => [s(key).display, s(key).listStyleType]),
    terms: [s("dt").display, s("dd").display, s("dd").marginLeft, s("dt").listStyleType],
    // The marker sits inside the item, on the line of a simple item's text.
    marker: { inline: getComputedStyle(text).display,
      indent: text.getBoundingClientRect().left - simple.getBoundingClientRect().left, height: simple.getBoundingClientRect().height,
      line: parseFloat(getComputedStyle(text).lineHeight) },
    ordered: [get("nested").start, get("nested").reversed, get("n1").value, get("n2").value],
    stacked: box("s1").top >= box("simple").bottom - 0.5,
    stackGap: box("s1").top - box("simple").bottom,
    row: [s("row").flexDirection, box("r2").left - box("r1").right, box("r2").top - box("r1").bottom, Math.abs(box("r1").top - box("r2").top)],
    ui: [...get("s1").children].map((element) => element.className + ">" + element.firstElementChild.tagName),
    inner: [s("inner").flexDirection, box("btn").left >= box("img").right - 0.5, get("inner").parentElement.tagName],
    text: get("s1").textContent,
    scope: [native("inside"), native("outside")],
    table: [s("dsl-table").borderCollapse, s("dsl-th").textAlign, s("dsl-td").paddingInlineStart],
    scripts: document.querySelectorAll("script[type=module]").length,
  };
})()`);

const near = (actual, expected, label, tolerance = 0.06) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}: ${actual} vs ${expected}`);

function check(r, label) {
  const cqi = Math.min(r.column, 1280) / 100;
  assert.deepEqual(r.tags, ["UL>TSL-ROW", "LI>UL", "UL>TSL-ROW", "LI>UL", "OL>LI", "LI>OL", "DL>TSL-ROW", "DT>DL", "DD>DL"],
    `${label}: ul / ol / dl > li / dt / dd, nothing around or between`);
  const pc = r.body >= 1024;
  assert.deepEqual(r.lists, [
    ["block", "0px", "0px", "disc", "inside"],
    ["block", "0px", "0px", "decimal", "inside"],
    ["flex", "0px", "0px", "none", "inside"],
    ["block", "0px", "0px", "disc", "outside"],
  ], `${label}: vertical ul / ol, no reserved margin or padding, inside markers; the flex list has none`);
  assert.deepEqual(r.items, [["list-item", "disc"], ["list-item", "disc"], ["list-item", "decimal"], ["list-item", "none"]], `${label}: items keep native markers`);
  assert.deepEqual(r.terms, ["block", "block", "0px", "disc"], `${label}: dl has no markers (dt / dd are not list items), dd is not indented`);
  assert.equal(r.marker.inline, "inline", `${label}: a simple item's Detail flows with the marker`);
  assert.ok(r.marker.indent > 4 && r.marker.height < r.marker.line * 1.5,
    `${label}: marker and text share the first line (${JSON.stringify(r.marker)})`);
  // li.value reflects the attribute only (0 without one).
  assert.deepEqual(r.ordered, [3, true, 10, 0], `${label}: ol start / reversed and li value`);
  assert.ok(r.stacked, `${label}: stacked items`);
  near(r.stackGap, 0, `${label}: a block list does not apply gap`, 0.6);
  assert.equal(r.row[0], pc ? "row" : "column", `${label}: flex-col:row`);
  if (pc) {
    near(r.row[1], 1.25 * cqi, `${label}: PC gap between items in a row`);
    near(r.row[3], 0, `${label}: row items share a line`);
  } else {
    near(r.row[2], 0.625 * cqi, `${label}: SP gap between stacked items`);
  }
  assert.deepEqual(r.ui, ["cmp-ui>H2", "cmp-ui>P"], `${label}: several UI in one item, each with its Cmp-UI`);
  assert.deepEqual(r.inner, ["row", true, "LI"], `${label}: a wrapper inside an item`);
  assert.equal(r.text, "見出し本文強調", `${label}: text and inline text`);
  assert.deepEqual(r.scope[0], r.scope[1], `${label}: native JSX styling is unchanged inside the layout`);
  assert.deepEqual(r.table, ["collapse", "start", "0px"], `${label}: DSL cells keep their resets`);
}

async function accessibility(driver, label) {
  if (!driver.role) return false;
  assert.equal(await driver.role("list", "縦"), 1, `${label}: stacked list`);
  assert.equal(await driver.role("list", "横"), 1, `${label}: horizontal list`);
  const items = await driver.evaluate(`[...document.querySelectorAll("ul[aria-label]")].map((ul) => ul.querySelectorAll(":scope > li").length)`);
  assert.deepEqual(items, [3, 3], `${label}: items`);
  for (const [role, name] of [["heading", "見出し"], ["button", "押す"], ["img", "画像"]]) {
    assert.equal(await driver.role(role, name), 1, `${label}: ${role} "${name}" inside an item`);
  }
  return true;
}

const output = [];
let server;
let dev;
let root;

try {
  const port = await getFreePort();
  const devPort = await getFreePort();
  root = await createTesselaneProject({
    "public/item.svg": image,
    "src/routes/index.tsx": page,
    "src/routes/ssr.tsx": page,
    "src/routes/ssr.server.ts": 'export const render = "server";\n',
    "src/routes/document.tsx": page,
    "src/routes/document.server.ts": 'export const hydration = "none";\n',
  }, {
    config: [
      'import { defineTesselaneConfig } from "tesselane/config";',
      'import react from "@tesselane/react";',
      `export default defineTesselaneConfig({ integrations: [react()], server: { port: ${devPort}, strictPort: true } });`,
    ].join("\n"),
  });
  await inProject(root, buildStaticSite);
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => output.push(String(chunk)));
  server.stderr.on("data", (chunk) => output.push(String(chunk)));
  const origin = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await fetch(origin + "/ssr")).ok, "production server");

  const verified = [];
  const unverified = [];
  for (const [name, create] of drivers()) {
    if (!create) {
      unverified.push(`${name} (Playwright not available)`);
      continue;
    }
    let driver;
    try {
      driver = await create();
    } catch (error) {
      unverified.push(`${name} (${error.message.split("\n")[0]})`);
      continue;
    }
    try {
      const hydrated = () => driver.evaluate("Object.keys(document.querySelector('#root') ?? {}).some((k) => k.startsWith('__reactContainer'))");
      const loaded = () => driver.evaluate("document.readyState === 'complete' && document.querySelector('[data-k=img]').complete");
      let tree = false;
      for (const width of [1280, 800]) {
        await driver.viewport(width);
        for (const path of ["/", "/ssr", "/document"]) {
          await driver.goto(origin + path);
          await waitFor(path === "/document" ? loaded : async () => (await hydrated()) && (await loaded()), `ready ${path}`);
          const label = `${driver.name} ${path} ${width}`;
          const r = await read(driver);
          check(r, label);
          if (path === "/document") assert.equal(r.scripts, 0, `${label}: Zero-JS document has no module script`);
          tree = (await accessibility(driver, label)) || tree;
        }
      }
      assert.deepEqual(driver.errors, [], `${driver.name}: no hydration or runtime errors`);
      verified.push(driver.name);
      console.log(`TESSELANE lists (${driver.name}): ul / ol / dl, inside markers on the text line, start / reversed / value, nesting, flex row + list-none + SP:PC, several UI and a wrapper in an item OK in SSG, SSR/hydration, and Zero-JS (1280 / 800)${tree ? "; list roles OK" : "; list roles NOT VERIFIED (no Playwright)"}`);
    } finally {
      await driver.close();
    }
  }
  if (unverified.length) console.log(`TESSELANE lists: NOT VERIFIED in ${unverified.join("; ")}`);
  assert.ok(verified.length > 0, "at least one engine ran");

  // Development: adding an item and changing an item's utilities updates the page.
  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  const driver = await (drivers()[0][1])();
  try {
    await driver.viewport(1280);
    await driver.goto(devOrigin + "/");
    await sleep(1500);
    await driver.goto(devOrigin + "/");
    await waitFor(() => driver.evaluate("document.querySelectorAll('[data-k=row] > li').length === 3"), "dev page");
    const file = join(root, "src/routes/index.tsx");
    await writeFile(file, (await readFile(file, "utf8"))
      .replace('Li[data-k="r1"]', 'Li[p-4 data-k="r1"]')
      .replace('                Li[data-k="r3"] "C"', '                Li[data-k="r3"] "C"\n                Li[data-k="r4"] "D"'));
    await waitFor(() => driver.evaluate(`document.querySelectorAll('[data-k=row] > li').length === 4 &&
      parseFloat(getComputedStyle(document.querySelector('[data-k=r1]')).paddingTop) > 15`), "list HMR");
    assert.deepEqual(driver.errors, [], `${driver.name}: no errors during HMR`);
    console.log(`TESSELANE lists dev (${driver.name}): item and utility HMR OK`);
  } finally {
    await driver.close();
  }
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await dev?.close();
  await stop(server);
  if (root) await removeTesselaneProject(root);
}
