// Browser check for the DOM foundation: inline utility text, Media's default
// and overridden image fit, and attribute utilities, in SSG (hydrated), SSR,
// a Zero-JS document, and development (template HMR). Chromium, Firefox, and
// WebKit through Playwright when available, Chromium through the DevTools
// protocol otherwise (see scripts/lib/browser-drivers.mjs).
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
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#09f"/></svg>';

const page = `
import { tesselane } from "@tesselane/react/dom";
export default function Foundation() {
  return (
    <main>
      <style>{"html { scrollbar-width: none } body { margin: 0 }"}</style>
      {tesselane\`
        Section[]
          Layout1[]
            "1",
            R1[maxWidth="1280"]
              Detail[text-base data-k="detail"] "ここに{[font-bold text-red-500]テキスト}と{[text-xl:2xl]文章}が入る \\\\u007b[x]\\\\u007d"
              Media[aspect-square data-k="default"] src="/wide.svg"
              Media[p-4 aspect-square object-contain object-top loading-lazy decoding-async data-k="override"] src="/wide.svg"
              Button[p-4 type-submit disabled data-k="button"] "送信"
      \`}
    </main>
  );
}
`;

const read = (driver) => driver.evaluate(`(() => {
  const get = (key) => document.querySelector('[data-k="' + key + '"]');
  const inline = [...get("detail").querySelectorAll(".ui-inline")];
  const s = (element) => getComputedStyle(element);
  // Everything written on a UI (data-k too) is on the UI element itself.
  const img = (key) => get(key);
  const column = get("detail").closest("tsl-column").getBoundingClientRect().width;
  return {
    text: get("detail").textContent,
    inline: inline.map((element) => [element.textContent, s(element).fontWeight, s(element).color, parseFloat(s(element).fontSize)]),
    column,
    fit: ["default", "override"].map((key) => [s(img(key)).objectFit, s(img(key)).objectPosition]),
    cmp: s(get("override").parentElement).display,
    imgPad: parseFloat(s(img("override")).paddingTop),
    loading: [img("override").getAttribute("loading"), img("override").getAttribute("decoding")],
    button: [get("button").type, get("button").disabled, get("button").className],
    scripts: document.querySelectorAll("script[type=module]").length,
  };
})()`);

function check(r, label) {
  assert.equal(r.text, "ここにテキストと文章が入る {[x]}", `${label}: text`);
  // Engines print color channels with different precision.
  const color = r.inline[0][2].replace(/\d+\.\d+/g, (n) => String(Number(Number(n).toFixed(3))));
  assert.deepEqual([r.inline[0][0], r.inline[0][1], color], ["テキスト", "700", "oklch(0.637 0.237 25.331)"], `${label}: inline styles`);
  // text-xl:2xl: 20px / 24px at the 1280px column's max (body >= 64rem = PC).
  const expected = (r.column >= 1024 ? 24 : 20) * Math.min(r.column, 1280) / 1280;
  assert.ok(Math.abs(r.inline[1][3] - expected) < 0.06, `${label}: inline font size ${r.inline[1][3]} vs ${expected}`);
  assert.deepEqual(r.fit, [["cover", "50% 50%"], ["contain", "50% 0%"]], `${label}: Media default and override`);
  assert.equal(r.cmp, "contents", `${label}: the Cmp-UI has no box`);
  assert.ok(Math.abs(r.imgPad - 16 * Math.min(r.column, 1280) / 1280) < 0.06, `${label}: padding on the image`);
  assert.deepEqual(r.loading, ["lazy", "async"], `${label}: img attributes`);
  assert.deepEqual(r.button.slice(0, 2), ["submit", true], `${label}: button attributes`);
  assert.doesNotMatch(r.button[2], /type-|disabled/, `${label}: no attribute classes`);
}

const output = [];
const roots = [];
let server;
let dev;

try {
  const port = await getFreePort();
  const devPort = await getFreePort();
  const root = await createTesselaneProject({
    "public/wide.svg": image,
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
  roots.push(root);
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
      for (const width of [1280, 800]) {
        await driver.viewport(width);
        for (const path of ["/", "/ssr"]) {
          await driver.goto(origin + path);
          await waitFor(hydrated, `hydration ${path}`);
          check(await read(driver), `${driver.name} ${path} ${width}`);
        }
        await driver.goto(origin + "/document");
        await waitFor(() => driver.evaluate("document.readyState === 'complete'"), "document");
        const zero = await read(driver);
        check(zero, `${driver.name} /document ${width}`);
        assert.equal(zero.scripts, 0, `${driver.name}: Zero-JS document has no module script`);
      }
      assert.deepEqual(driver.errors, [], `${driver.name}: no hydration or runtime errors`);
      verified.push(driver.name);
      console.log(`TESSELANE DOM foundation (${driver.name}): inline text, Media fit default/override, and attribute utilities OK in SSG, SSR/hydration, and Zero-JS (1280 / 800)`);
    } finally {
      await driver.close();
    }
  }
  if (unverified.length) console.log(`TESSELANE DOM foundation: NOT VERIFIED in ${unverified.join("; ")}`);
  assert.ok(verified.length > 0, "at least one engine ran");

  // Development: editing inline text and attribute utilities updates the page.
  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  const driver = await (drivers()[0][1])();
  try {
    await driver.viewport(1280);
    await driver.goto(devOrigin + "/");
    await sleep(1500);
    await driver.goto(devOrigin + "/");
    await waitFor(() => driver.evaluate("!!document.querySelector('[data-k=detail] .ui-inline')"), "dev page");
    const file = join(root, "src/routes/index.tsx");
    await writeFile(file, (await readFile(file, "utf8"))
      .replace("{[font-bold text-red-500]テキスト}", "{[font-light]更新}")
      .replace("type-submit disabled", "type-reset"));
    await waitFor(() => driver.evaluate(`(() => {
      const span = document.querySelector('[data-k=detail] .ui-inline');
      const button = document.querySelector('[data-k=button]');
      return span.textContent === "更新" && getComputedStyle(span).fontWeight === "300" && button.type === "reset" && !button.disabled;
    })()`), "inline text and attribute HMR");
    console.log(`TESSELANE DOM foundation dev (${driver.name}): inline text and attribute utility HMR OK`);
  } finally {
    await driver.close();
  }
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await dev?.close();
  await stop(server);
  for (const root of roots) await removeTesselaneProject(root);
}
