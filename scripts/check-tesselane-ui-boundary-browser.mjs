// Browser check for the Cmp-UI as a bare hydration-boundary div
// (`display: contents`) with every utility and attribute on its UI element:
// flex and grid placement, gap / padding / margin / position, the button's
// padding as click area, disabled, focus and keyboard activation, Media fit
// and aspect ratio, inline text, SP:PC, and the accessibility tree. SSG
// (hydrated), SSR, and a Zero-JS document; Chromium, Firefox, and WebKit
// through Playwright when available, Chromium through the DevTools protocol
// otherwise (see scripts/lib/browser-drivers.mjs).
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
import { drivers, getFreePort, waitFor, stop } from "./lib/browser-drivers.mjs";

const cli = join(repositoryRoot, "packages", "tesselane", "dist", "cli", "index.js");
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#09f"/></svg>';

const page = `
import { tesselane } from "@tesselane/react/dom";
export default function Boundary() {
  return (
    <main>
      <style>{"html { scrollbar-width: none } body { margin: 0 }"}</style>
      <button type="button" data-k="start">start</button>
      {tesselane\`
        Section[]
          Layout1[]
            "1",
            R1[maxWidth="1280"]
              -[gap-4 items-center data-k="row"]
                Heading2[basis-1/4 grow order-last data-k="h"] "見出し"
                Detail[basis-1/4 shrink-0 m-4 data-k="d"] "本文{[font-bold]強調}です"
                Button[p-8 focus:text-red-500 hover:bg-blue-500 data-k="b"] "押す"
                Media[basis-1/4 aspect-[2/1] object-contain object-bottom data-k="m"] src="/wide.svg" alt="青い帯"
              +[gap-2 relative data-k="stack"]
                Detail[p-2:4 text-base:xl data-k="resp"] "可変"
                Button[p-4 disabled data-k="off"] "無効"
                Detail[absolute inset-s-4 inset-bs-2 data-k="abs"] "abs"
        Section[]
          Layout1[]
            "1 2",
            R1[maxWidth="640"]
              Detail[bg-red-500 data-k="g1"] "左"
            R2[maxWidth="640"]
              Detail[bg-blue-500 data-k="g2"] "右"
      \`}
    </main>
  );
}
`;

const read = (driver) => driver.evaluate(`(() => {
  const get = (key) => document.querySelector('[data-k="' + key + '"]');
  const box = (key) => get(key).getBoundingClientRect();
  const s = (key) => getComputedStyle(get(key));
  const cmp = [...document.querySelectorAll(".cmp-ui")];
  return {
    column: get("d").closest("tsl-column").getBoundingClientRect().width,
    body: document.body.getBoundingClientRect().width,
    cmp: cmp.map((element) => [getComputedStyle(element).display, element.getBoundingClientRect().width,
      element.getAttributeNames().join(" "), element.className, element.children[0].classList.contains("ui")]),
    rowDirection: s("row").flexDirection,
    flex: ["h", "d", "b", "m"].map((key) => [s(key).flexBasis, s(key).flexGrow, s(key).flexShrink, s(key).order]),
    visual: ["h", "d", "b", "m"].sort((a, b) => box(a).left - box(b).left),
    between: box("b").left - box("d").right,
    margin: parseFloat(s("d").marginTop),
    centers: [box("row").top + box("row").height / 2, box("b").top + box("b").height / 2],
    buttonPad: parseFloat(s("b").paddingTop),
    buttonBox: s("b").boxSizing,
    media: [s("m").objectFit, s("m").objectPosition, box("m").width / box("m").height, get("m").complete && get("m").naturalWidth],
    inline: [get("d").textContent, getComputedStyle(get("d").querySelector(".ui-inline")).fontWeight, get("d").tagName],
    resp: [parseFloat(s("resp").paddingTop), parseFloat(s("resp").fontSize)],
    // The p keeps its UA margins: the margin box sits at the inset.
    abs: [box("abs").left - box("stack").left - parseFloat(s("abs").marginInlineStart),
      box("abs").top - box("stack").top - parseFloat(s("abs").marginTop)],
    stretch: [box("resp").width, box("stack").width],
    grid: [box("g1").right <= box("g2").left + 0.5, box("g1").width,
      get("g1").closest("tsl-column").getBoundingClientRect().width, Math.abs(box("g1").top - box("g2").top)],
    tags: ["h", "d", "b", "m"].map((key) => get(key).tagName.toLowerCase() + "." + get(key).className.split(" ").slice(0, 2).join(".")),
    scripts: document.querySelectorAll("script[type=module]").length,
  };
})()`);

const near = (actual, expected, label, tolerance = 0.6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}: ${actual} vs ${expected}`);

function check(r, label) {
  const cqi = Math.min(r.column, 1280) / 100;
  for (const [display, width, names, className, ui] of r.cmp) {
    assert.equal(display, "contents", `${label}: Cmp-UI display`);
    assert.equal(width, 0, `${label}: the Cmp-UI has no box`);
    assert.equal(names, "class data-tsl-idx", `${label}: the Cmp-UI keeps only its index`);
    assert.equal(className, "cmp-ui", `${label}: no utility classes on the Cmp-UI`);
    assert.ok(ui, `${label}: the UI element is the Cmp-UI's first child`);
  }
  assert.deepEqual(r.tags, ["h2.ui.ui-heading", "p.ui.ui-detail", "button.ui.ui-button", "img.ui.ui-media"], `${label}: UI elements`);
  // The UI elements are the wrapper's flex items.
  assert.equal(r.rowDirection, "row", `${label}: inline flow`);
  assert.deepEqual(r.flex.map(([basis, grow, shrink]) => [basis, grow, shrink]),
    [["25%", "1", "1"], ["25%", "0", "0"], ["auto", "0", "1"], ["25%", "0", "1"]], `${label}: flex basis / grow / shrink`);
  assert.ok(Number(r.flex[0][3]) > 0, `${label}: order-last`);
  assert.deepEqual(r.visual, ["d", "b", "m", "h"], `${label}: visual order`);
  near(r.margin, 1.25 * cqi, `${label}: margin on the UI`, 0.06);
  near(r.between, 2.5 * cqi, `${label}: margin + gap between UI elements`);
  near(r.centers[0], r.centers[1], `${label}: items-center aligns the UI element`);
  near(r.buttonPad, 2.5 * cqi, `${label}: button padding`, 0.06);
  assert.equal(r.buttonBox, "border-box", `${label}: UI box-sizing`);
  assert.deepEqual(r.media.slice(0, 2), ["contain", "50% 100%"], `${label}: Media fit / position`);
  near(r.media[2], 2, `${label}: Media aspect ratio`, 0.05);
  assert.equal(r.media[3], 400, `${label}: image loaded`);
  assert.deepEqual(r.inline, ["本文強調です", "700", "P"], `${label}: inline text inside the p`);
  const pc = r.body >= 1024;
  near(r.resp[0], (pc ? 1.25 : 0.625) * cqi, `${label}: SP:PC padding`, 0.06);
  near(r.resp[1], (pc ? 20 : 16) * cqi / 12.8, `${label}: SP:PC font size`, 0.06);
  near(r.abs[0], 1.25 * cqi, `${label}: absolute inset-inline-start against the wrapper`);
  near(r.abs[1], 0.625 * cqi, `${label}: absolute inset-block-start against the wrapper`);
  near(r.stretch[0], r.stretch[1], `${label}: a stacked UI stretches to the wrapper`);
  assert.ok(r.grid[0], `${label}: grid columns side by side`);
  near(r.grid[1], r.grid[2], `${label}: the UI fills its grid column`);
  near(r.grid[3], 0, `${label}: grid columns share a row`);
}

/** Pointer, keyboard, and focus on the button itself (its padding included). */
async function interact(driver, label, width) {
  await driver.evaluate(`(() => {
    window.__clicks = [];
    for (const key of ["b", "off"]) document.querySelector('[data-k="' + key + '"]')
      .addEventListener("click", () => window.__clicks.push(key));
    document.activeElement?.blur();
  })()`);
  const cqi = Math.min(width, 1280) / 100;
  const [left, top, cx, cy, offLeft, offTop] = await driver.evaluate(`(() => {
    const b = document.querySelector('[data-k="b"]'); b.scrollIntoView({ block: "center" });
    const r = b.getBoundingClientRect();
    const off = document.querySelector('[data-k="off"]').getBoundingClientRect();
    return [r.left, r.top, r.left + r.width / 2, r.top + r.height / 2, off.left + off.width / 2, off.top + off.height / 2];
  })()`);
  // Inside the padding, away from the text: still the button.
  const inset = 2.5 * cqi / 2;
  assert.equal(await driver.evaluate(`document.elementFromPoint(${left + inset}, ${top + inset})?.dataset.k`), "b", `${label}: padding hit-test`);
  await driver.click(left + inset, top + inset);
  await driver.click(cx, cy);
  await driver.click(offLeft, offTop);
  assert.deepEqual(await driver.evaluate("window.__clicks"), ["b", "b"], `${label}: padding click, disabled ignored`);
  assert.equal(await driver.evaluate(`document.querySelector('[data-k="off"]').matches(":disabled")`), true, `${label}: disabled`);

  // Hover follows the button itself.
  await driver.hover('[data-k="b"]');
  const hovered = await driver.evaluate(`getComputedStyle(document.querySelector('[data-k="b"]')).backgroundColor`);
  assert.match(hovered, /oklch\(0\.62|rgb\(4[0-9], 1[23][0-9], 2[45][0-9]\)|oklch\(62/, `${label}: hover background ${hovered}`);
  await driver.unhover();

  // Tab reaches the button (never the disabled one or a Cmp-UI); Enter and Space activate it.
  // Sequential navigation starts from a button placed before the template.
  await driver.evaluate("document.querySelector('[data-k=start]').focus(); window.__clicks = []");
  // macOS WebKit follows Safari's default keyboard-navigation preference:
  // Option-Tab reaches every focusable control even when plain Tab does not.
  const tabKey = driver.name === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const visited = [];
  for (let step = 0; step < 6; step++) {
    await driver.press(tabKey);
    const key = await driver.evaluate("document.activeElement?.dataset?.k || document.activeElement?.className || document.activeElement?.tagName || ''");
    visited.push(key);
    if (key === "b") break;
  }
  assert.equal(visited.at(-1), "b", `${label}: Tab focuses the button (${visited.join(",")})`);
  assert.ok(!visited.includes("off") && !visited.includes("cmp-ui"), `${label}: tab order ${visited.join(",")}`);
  // focus:text-red-500 on the button itself (rings are not used: see the handoff for WebKit).
  assert.match(await driver.evaluate(`getComputedStyle(document.querySelector('[data-k="b"]')).color`), /oklch\(0\.63|oklch\(63|rgb\(2[0-9]{2}, 4[0-9], 5[0-9]\)/, `${label}: focus style on the button`);
  await driver.press("Enter");
  await driver.press(" ");
  assert.deepEqual(await driver.evaluate("window.__clicks"), ["b", "b"], `${label}: Enter and Space activate the button`);
  await driver.evaluate("document.activeElement?.blur()");
}

/** The accessibility tree: the Cmp-UI adds no role, the UI elements keep theirs. */
async function accessibility(driver, label) {
  if (!driver.role) return false;
  for (const [role, name] of [["heading", "見出し"], ["button", "押す"], ["button", "無効"], ["img", "青い帯"]]) {
    assert.equal(await driver.role(role, name), 1, `${label}: ${role} "${name}"`);
  }
  assert.equal(await driver.role("paragraph", "本文強調です") <= 1, true, `${label}: paragraph`);
  return true;
}

const output = [];
let server;
let root;

try {
  const port = await getFreePort();
  root = await createTesselaneProject({
    "public/wide.svg": image,
    "src/routes/index.tsx": page,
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
      const loaded = () => driver.evaluate("document.readyState === 'complete' && document.querySelector('[data-k=m]').complete");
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
          await interact(driver, label, width);
          tree = (await accessibility(driver, label)) || tree;
        }
      }
      assert.deepEqual(driver.errors, [], `${driver.name}: no hydration or runtime errors`);
      verified.push(driver.name);
      console.log(`TESSELANE UI boundary (${driver.name}): display: contents Cmp-UI, flex/grid/gap/margin/position on the UI, button padding click, disabled, Tab/Enter/Space, focus/hover, Media fit/aspect, inline text, and SP:PC OK in SSG, SSR/hydration, and Zero-JS (1280 / 800)${tree ? "; accessibility roles OK" : "; accessibility roles NOT VERIFIED (no Playwright)"}`);
    } finally {
      await driver.close();
    }
  }
  if (unverified.length) console.log(`TESSELANE UI boundary: NOT VERIFIED in ${unverified.join("; ")}`);
  assert.ok(verified.length > 0, "at least one engine ran");
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await stop(server);
  if (root) await removeTesselaneProject(root);
}
