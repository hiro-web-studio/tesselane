// Browser check for TESSELANE DOM Button, Link, and Table: the Button flex
// row / column with icons, line breaks, spaces, Sup / Ruby, responsive
// breaks, and natural wrapping inside it; Link color, underline, inline /
// block display, focus, and client navigation by the router (primary
// clicks only; modifier keys, new tabs, other origins, and in-page anchors
// stay with the browser); native table layout with colspan / rowspan, the
// implicit tbody, scrolling in a parent wrapper, and table semantics; no
// hydration errors in SSG (hydrated), SSR, and a Zero-JS document.
// Chromium, Firefox, and WebKit through Playwright when available,
// Chromium through the DevTools protocol otherwise.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";

import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");

const page = `
import { tesselane } from "@tesselane/react/dom";
export default function BasicUi() {
  return (
    <main>
      <style>{"html { scrollbar-width: none } body { margin: 0; font: 16px/1.5 sans-serif; color: rgb(10, 20, 30) }"}</style>
      <button id="start">start</button>
      {tesselane\`
        Section[]
          Layout1[]
            "1",
            R1[maxWidth="1280"]
              -[gap-4 items-start data-k="buttons"]
                Button[gap-2 data-k="b1"] "{Icon[]mail}Contact"
                Button[flex-col gap-2 data-k="b2"] "{Icon[]mail}縦"
                Button[data-k="b3"] "一行目{br[]}二行目"
                Button[data-k="b4"] "A {Strong[]B} C"
                Button[data-k="b5"] "x{Sup[]2}"
                Button[data-k="b6"] "{Ruby[]漢字=かんじ}"
                Button[data-k="b7"] "前半{br[sp]}後半"
                Button[basis-[120px] data-k="b8"] "とても長いボタンのテキストが自然に折り返される"
                Button[disabled aria-label-[無効なボタン] data-k="b9"] "{Icon[]mail}{Strong[]深い{Em[]入れ子}}{Icon[]arrow-right}"
              Detail[data-k="ref"] "A {Strong[]B} C"
              Detail[data-k="p1"] "詳しくは{Link[href-/second]こちら}をご覧ください。"
              Link[href-/second data-k="card"]
                +[gap-4]
                  Heading3[] "カード見出し"
                  Detail[] "カード本文"
              Link[href-[https://example.com/] target-blank data-k="ext"] "外部"
              Link[href-#tbl data-k="anchor"] "表へ"
              +[overflow-x-auto data-k="scroll"]
                Table[id="tbl" data-k="tbl"]
                  Caption[] "料金表"
                  Thead[]
                    Tr[]
                      Th[scope-col data-k="th1"] "プラン"
                      Th[scope-col colspan-2 data-k="th2"] "料金"
                  Tr[data-k="tr1"]
                    Th[scope-row] "ライト"
                    Td[data-k="td1"] "1,000円"
                    Td[rowspan-2 data-k="td2"] "月額"
                  Tr[data-k="tr2"]
                    Th[scope-row] "標準"
                    Td[] "{Strong[]2,000}円"
                      Button[gap-2 data-k="cellbtn"] "{Icon[]mail}送信"
              +[overflow-x-auto data-k="wide"]
                Table[]
                  Tr[]
                    Td[whitespace-nowrap] "とても長い表のセルの内容が親ラッパーの幅を超えて横スクロールになることを確認するためのテキストとても長い表のセルの内容とても長い表のセルの内容が親ラッパーの幅を超えて横スクロールになることを確認するためのテキストとても長い表のセルの内容"
      \`}
    </main>
  );
}
`;

const second = `
import { tesselane } from "@tesselane/react/dom";
export default function Second() {
  return <main>{tesselane\`Detail[data-k="second"] "二ページ目"\`}</main>;
}
`;

const read = (driver) => driver.evaluate(`(() => {
  const get = (key) => document.querySelector('[data-k="' + key + '"]');
  const box = (element) => element.getBoundingClientRect();
  const s = (element) => getComputedStyle(element);
  const textBox = (element) => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect(); };
  const textNode = (element) => [...element.childNodes].find((node) => node.nodeType === 3);
  const nodeBox = (node) => { const range = document.createRange(); range.selectNode(node); return range.getBoundingClientRect(); };
  const b1 = get("b1"), b2 = get("b2"), line = parseFloat(s(get("ref")).lineHeight);
  const icon1 = b1.querySelector("svg"), icon2 = b2.querySelector("svg");
  const link = get("p1").querySelector("a"), card = get("card"), td1 = get("td1"), td2 = get("td2");
  return {
    column: get("buttons").closest("tsl-column").getBoundingClientRect().width,
    body: document.body.getBoundingClientRect().width,
    line,
    button: {
      css: [s(b1).paddingTop, s(b1).paddingLeft, s(b1).borderTopWidth, s(b1).backgroundColor, s(b1).fontSize, s(b1).fontFamily === s(document.body).fontFamily, s(b1).color, s(b1).alignItems, s(b1).justifyContent],
      display: s(b1).display,
      type: [b1.type, get("b9").disabled, get("b9").matches(":disabled"), get("b9").getAttribute("aria-label")],
      rowGap: nodeBox(textNode(b1)).left - box(icon1).right,
      // The text line box (line-height) sits under the icon after the gap.
      colGap: nodeBox(textNode(b2)).top - (line - nodeBox(textNode(b2)).height) / 2 - box(icon2).bottom,
      column: s(b2).flexDirection,
      lines: [box(get("b3")).height / line, box(get("b7")).height / line, box(get("b8")).height / line, box(get("b8")).width],
      spaces: [textBox(get("b4").querySelector("span")).width, textBox(get("ref")).width],
      sup: box(get("b5").querySelector("sup")).top < nodeBox(textNode(get("b5").querySelector("span"))).top - 0.5,
      ruby: (() => { const rt = box(get("b6").querySelector("rt")), base = nodeBox(textNode(get("b6").querySelector("ruby")));
        return [rt.top + rt.height / 2 < base.top + base.height / 2 - 2, rt.height < base.height]; })(),
      nested: [...get("b9").children].map((child) => child.tagName),
    },
    link: {
      inline: [s(link).display, s(link).color === s(get("p1")).color, s(link).textDecorationLine, link.getAttribute("href")],
      card: [s(card).display, card.firstElementChild.classList[0], card.querySelectorAll("a").length, box(card).height > 2 * line],
      ext: [get("ext").target, get("ext").rel],
    },
    table: {
      css: [s(get("tbl")).borderCollapse, s(get("th1")).paddingTop, s(get("th1")).paddingLeft, s(get("th1")).fontWeight, s(get("th1")).textAlign, s(get("th1")).verticalAlign],
      width: [box(get("tbl")).width, box(get("scroll")).width],
      spans: [box(get("th2")).width - (box(td1).width + box(td2).width), box(td2).height - (box(get("tr1")).height + box(get("tr2")).height)],
      bodies: [get("tbl").tBodies.length, get("tbl").tBodies[0].rows.length, get("tbl").tHead.rows.length, !!get("tbl").caption],
      scroll: [get("wide").scrollWidth > get("wide").clientWidth + 10, get("scroll").scrollWidth <= get("scroll").clientWidth + 1],
      button: [get("cellbtn").closest("td") === get("tr2").cells[1], get("cellbtn").type],
    },
    scripts: document.querySelectorAll("script[type=module]").length,
  };
})()`);

const near = (actual, expected, label, tolerance = 0.6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}: ${actual} vs ${expected}`);

function check(r, label) {
  const cqi = Math.min(r.column, 1280) / 100;
  const pc = r.body >= 1024;
  const b = r.button;
  assert.deepEqual(b.css, ["0px", "0px", "0px", "rgba(0, 0, 0, 0)", "16px", true, "rgb(10, 20, 30)", "center", "center"],
    `${label}: Button default CSS (no padding, border, or surface; inherited font and color; centered)`);
  assert.ok(b.display === "flex" || b.display === "inline-flex", `${label}: Button is a flex container (${b.display})`);
  assert.deepEqual(b.type, ["button", true, true, "無効なボタン"], `${label}: type=button by default, native disabled, aria-label`);
  near(b.rowGap, 0.625 * cqi, `${label}: gap-2 between the icon and the text`);
  near(b.colGap, 0.625 * cqi, `${label}: flex-col puts the text under the icon with gap-2`);
  assert.equal(b.column, "column", `${label}: flex-col`);
  near(b.lines[0], 2, `${label}: br breaks the line inside a Button`, 0.2);
  near(b.lines[1], pc ? 1 : 2, `${label}: a responsive break follows SP:PC inside a Button`, 0.2);
  assert.ok(b.lines[2] > 1.8, `${label}: long text wraps naturally inside a Button (${b.lines[2]} lines)`);
  near(b.lines[3], 120, `${label}: the Button keeps its width`, 1);
  near(b.spaces[0], b.spaces[1], `${label}: spaces around inline elements are kept like in a Detail`, 1);
  assert.ok(b.sup, `${label}: Sup is raised inside a Button`);
  assert.deepEqual(b.ruby, [true, true], `${label}: smaller Ruby text sits above its base inside a Button`);
  assert.deepEqual(b.nested, ["svg", "STRONG", "svg"], `${label}: icon + nested inline + icon in source order`);

  const l = r.link;
  assert.deepEqual(l.inline, ["inline", true, "none", "/second"], `${label}: inline Link inherits the color without an underline`);
  assert.deepEqual(l.card, ["block", "wrapper", 0, true], `${label}: composite Link is one block a around its wrapper`);
  assert.deepEqual(l.ext, ["_blank", "noopener"], `${label}: target-blank adds noopener`);

  const t = r.table;
  assert.deepEqual(t.css, ["collapse", "0px", "0px", "400", "start", "middle"], `${label}: table default CSS`);
  near(t.width[0], t.width[1], `${label}: the table fills its wrapper`, 1);
  near(t.spans[0], 0, `${label}: colspan-2 spans two columns`, 2);
  near(t.spans[1], 0, `${label}: rowspan-2 spans two rows`, 2);
  assert.deepEqual(t.bodies, [1, 2, 1, true], `${label}: one tbody for the direct rows, thead, caption`);
  assert.deepEqual(t.scroll, [true, true], `${label}: a wide table scrolls inside its overflow-x-auto wrapper`);
  assert.deepEqual(t.button, [true, "button"], `${label}: a Button with an icon inside a cell`);
}

async function accessibility(driver, label) {
  if (!driver.role) return false;
  for (const [role, name] of [
    ["button", "Contact"], ["button", "無効なボタン"], ["link", "こちら"], ["link", "外部"],
    ["table", "料金表"], ["columnheader", "プラン"], ["columnheader", "料金"], ["rowheader", "ライト"], ["cell", "1,000円"],
  ]) {
    assert.equal(await driver.role(role, name), 1, `${label}: ${role} "${name}"`);
  }
  assert.equal(await driver.evaluate(`document.querySelectorAll('[data-k="card"]').length`), 1);
  return true;
}

/**
 * Records whether the router took a click. History updates are held back
 * and the browser default is cancelled afterwards, so the page stays.
 */
const probeClick = (driver, selector, init) => driver.evaluate(`(() => {
  let prevented;
  const record = (event) => { prevented = event.defaultPrevented; event.preventDefault(); };
  const pushState = history.pushState;
  history.pushState = () => {};
  window.addEventListener("click", record, { once: true });
  try {
    document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...${JSON.stringify(init)} }));
  } finally {
    history.pushState = pushState;
  }
  return prevented;
})()`);

async function focus(driver, label) {
  await driver.evaluate("document.getElementById('start').focus()");
  await driver.press(driver.name === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  const button = await driver.evaluate("[document.activeElement.dataset.k, getComputedStyle(document.activeElement).outlineStyle]");
  assert.equal(button[0], "b1", `${label}: Tab focuses the first Button`);
  assert.notEqual(button[1], "none", `${label}: the Button keeps its focus indicator`);
  const link = await driver.evaluate(`(() => { const a = document.querySelector('[data-k="p1"] a'); a.focus(); return [document.activeElement === a, getComputedStyle(a).outlineStyle]; })()`);
  assert.equal(link[0], true, `${label}: the Link is focusable`);
}

async function navigation(driver, path, label) {
  const router = path !== "/document";
  // Primary clicks only; the browser keeps everything else.
  for (const [selector, init, expected] of [
    ['[data-k="p1"] a', {}, router],
    ['[data-k="card"] h3', {}, router],
    ['[data-k="p1"] a', { ctrlKey: true }, false],
    ['[data-k="p1"] a', { metaKey: true }, false],
    ['[data-k="p1"] a', { shiftKey: true }, false],
    ['[data-k="p1"] a', { button: 1 }, false],
    ['[data-k="ext"]', {}, false],
    ['[data-k="anchor"]', {}, false],
  ]) {
    assert.equal(await probeClick(driver, selector, init), expected, `${label}: ${selector} ${JSON.stringify(init)} handled by the router: ${expected}`);
  }
  // A real click: the router navigates without a document load; the Zero-JS document loads the page.
  await driver.evaluate("window.__tslMarker = 1");
  const point = await driver.evaluate(`(() => { const r = document.querySelector('[data-k="p1"] a').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await driver.click(point[0], point[1]);
  await waitFor(() => driver.evaluate(`location.pathname === "/second" && !!document.querySelector('[data-k="second"]')`), `${label}: navigation`);
  assert.equal(await driver.evaluate("window.__tslMarker === 1"), router, `${label}: client navigation ${router ? "keeps" : "replaces"} the document`);
  // Leave only after the target page hydrated (Firefox reports imports aborted by a navigation).
  await waitFor(() => driver.evaluate("Object.keys(document.querySelector('#root') ?? {}).some((k) => k.startsWith('__reactContainer'))"), `${label}: /second hydrated`);
}

const output = [];
let server;
let root;

try {
  const port = await getFreePort();
  root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/second.tsx": second,
    "src/routes/ssr.tsx": page,
    "src/routes/ssr.server.ts": 'export const render = "server";\n',
    "src/routes/document.tsx": page,
    "src/routes/document.server.ts": 'export const hydration = "none";\n',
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
      const loaded = () => driver.evaluate("document.readyState === 'complete' && document.fonts.status === 'loaded'");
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
          if (width === 1280 && driver.press) await focus(driver, label);
          if (width === 1280 && driver.click) await navigation(driver, path, label);
        }
      }
      assert.deepEqual(driver.errors, [], `${driver.name}: no hydration or runtime errors`);
      verified.push(driver.name);
      console.log(`TESSELANE basic UI (${driver.name}): Button flex row / column, gap, br / responsive br / wrapping / spaces / Sup / Ruby, defaults, focus, disabled; Link inline / block / color / underline / noopener, router navigation (primary clicks only); Table layout, colspan / rowspan, implicit tbody, wrapper scroll OK in SSG, SSR/hydration, and Zero-JS (1280 / 800)${tree ? "; roles OK" : "; roles NOT VERIFIED (no Playwright)"}`);
    } finally {
      await driver.close();
    }
  }
  if (unverified.length) console.log(`TESSELANE basic UI: NOT VERIFIED in ${unverified.join("; ")}`);
  assert.ok(verified.length > 0, "at least one engine ran");
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await stop(server);
  if (root) await removeTesselaneProject(root);
}
