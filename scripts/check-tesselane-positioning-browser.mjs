import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const widths = [640, 960, 1280, 1408];
const columns = widths.map((width, index) => `    Section[]
      Layout1[maxWidth="${width}"]
${index % 2 ? '        "1",\n' : ''}        R1[maxWidth="${width}" relative data-col="${width}"]
          +[relative fixture-box data-case="host${width}"]
            Detail[absolute inset-s-4 -inset-be-4 data-case="offset${width}"] "offset"
            Detail[absolute inset-s-1/2 inset-bs-0 data-case="percent${width}"] "%"`).join("\n");

const page = `import { tesselane } from "@tesselane/react/dom";
export default function LayoutTest() {
return <main>
<style>{\`
html { scrollbar-width: none; scroll-behavior: auto; }
body { margin: 0; }
.wrapper.fixture-box { inline-size: 200px; block-size: 100px; }
.wrapper.fixture-rtl { direction: rtl; }
.wrapper.fixture-vertical { writing-mode: vertical-rl; }
.wrapper.image-box { inline-size: 90px; }
.ui.fixture-hit { inline-size: 30px; block-size: 30px; margin: 0; }
.ui.fixture-sticky { inline-size: 100px; align-self: start; margin: 0; }
.wrapper.sticky-track { block-size: 400px; }
\`}</style>
{tesselane\`
    Section[]
      Layout1[maxWidth="640"]
        R1[maxWidth="640"]
          +[image-box]
            Media[aspect-square:video object-contain:cover object-left:right] src="/stripes.svg" width="180" height="60" alt="Stripes"
          +[relative fixture-box data-case="host-ltr"]
            Detail[absolute fixture-hit inset-s-[20px] inset-bs-[12px] data-case="ltr"] "L"
          +[relative fixture-box fixture-rtl data-case="host-rtl"]
            Detail[absolute fixture-hit inset-s-[20px] inset-bs-[12px] data-case="rtl"] "R"
          +[relative fixture-box fixture-vertical data-case="host-vertical"]
            Detail[absolute fixture-hit inset-s-[20px] inset-bs-[12px] data-case="vertical"] "V"
          +[relative fixture-box data-case="stack"]
            Detail[absolute fixture-hit inset-0 z-9999 bg-red-500 data-case="front"] "A"
            Detail[absolute fixture-hit inset-0 z-50 bg-blue-500 data-case="back"] "B"
          +[relative data-case="modes"]
            Detail[fixed inset-bs-[5px] inset-e-[5px] fixture-hit z-100 data-case="fixed"] "F"
            Detail[static data-case="static"] "S"
          -[relative:sticky inset-bs-[10px] data-case="sticky"]
            Detail[fixture-sticky] "sticky"
          +[sticky-track]
            Detail[] "scroll"
          +[fixture-box]
            Layout2[maxWidth="200"]
              R1[maxWidth="200"]
                +[fixture-box relative]
                  Detail[absolute inset-s-4 data-case="nested"] "N"
${columns}
\`}
<div style={{height:"150vh"}} /></main>;
}
`;

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="60"><path fill="#f00" d="M0 0h90v60H0z"/><path fill="#00f" d="M90 0h90v60H90z"/></svg>';
const ids = (html) => [...html.matchAll(/data-tsl-style="([^"]+)"/g)].map(([, id]) => id);
const styleIds = '[...document.querySelectorAll("[data-tsl-style]")].map(element => element.dataset.tslStyle)';
const imageSelector = ".ui-media";
const image = () => {
  const element = document.querySelector(".ui-media");
  const style = getComputedStyle(element);
  const { width, height } = element.getBoundingClientRect();
  return { width, height, source: element.naturalWidth, fit: style.objectFit, position: style.objectPosition, ratio: style.aspectRatio };
};
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.08, `${label}: ${actual} ≈ ${expected}`);

async function check(driver) {
  await driver.viewport(800);
  const sp = await driver.evaluate(`(${image})()`);
  assert.deepEqual(sp, { width: 90, height: 90, source: 180, fit: "contain", position: "0% 50%", ratio: "1 / 1" });
  await driver.viewport(1600);
  const pc = await driver.evaluate(`(${image})()`);
  near(pc.height, 90 * 9 / 16, "16:9 rendered crop box");
  assert.deepEqual({ ...pc, height: null }, { ...sp, height: null, fit: "cover", position: "100% 50%", ratio: "16 / 9" });
  const right = await driver.screenshot(imageSelector);
  const nativePosition = (value) => driver.evaluate(`document.querySelector(".ui-media").style.objectPosition = "${value}"`);
  await nativePosition("right");
  assert.equal(await driver.screenshot(imageSelector), right, "utility and native right crop have identical pixels");
  await nativePosition("left");
  assert.notEqual(await driver.screenshot(imageSelector), right, "left and right have different cropped pixels");
  await nativePosition("");

  const layout = await driver.evaluate(`(() => {
    const find = key => document.querySelector('[data-case="' + key + '"]');
    const rect = key => find(key).getBoundingClientRect();
    const style = key => getComputedStyle(find(key));
    const front = rect("front");
    return {
      ltr: [rect("ltr").left - rect("host-ltr").left, rect("ltr").top - rect("host-ltr").top],
      rtl: [rect("host-rtl").right - rect("rtl").right, rect("rtl").top - rect("host-rtl").top],
      vertical: [rect("vertical").top - rect("host-vertical").top, rect("host-vertical").right - rect("vertical").right],
      positions: ["stack", "front", "fixed", "sticky", "static"].map(key => style(key).position),
      fixed: [rect("fixed").top, innerWidth - rect("fixed").right],
      winner: document.elementFromPoint(front.left + 5, front.top + 5)?.closest(".ui")?.dataset.case,
      z: style("front").zIndex,
      nested: parseFloat(style("nested").insetInlineStart),
      widths: ${JSON.stringify(widths)}.map((w) => [
        document.querySelector('[data-col="' + w + '"]').getBoundingClientRect().width,
        parseFloat(style("offset" + w).insetInlineStart),
        parseFloat(style("offset" + w).insetBlockEnd),
        rect("percent" + w).left - rect("host" + w).left,
      ]),
    };
  })()`);
  assert.deepEqual(layout.ltr, [20, 12]);
  assert.deepEqual(layout.rtl, [20, 12]);
  assert.deepEqual(layout.vertical, [20, 12]);
  assert.deepEqual(layout.positions, ["relative", "absolute", "fixed", "sticky", "static"]);
  assert.deepEqual(layout.fixed, [5, 5]);
  assert.equal(layout.winner, "front");
  assert.equal(layout.z, "9999");
  near(layout.nested, 16, "nested Column's own CQI");
  for (const [index, [width, start, end, percent]] of layout.widths.entries()) {
    near(width, widths[index], "Column maximum");
    near(start, 16, "numeric inset at maximum");
    near(end, -16, "negative inset at maximum");
    near(percent, 100, "percentage uses positioned Wrapper's width");
  }
  await driver.evaluate('scrollBy(0, document.querySelector("[data-case=sticky]").getBoundingClientRect().top + 60)');
  near(await driver.evaluate('document.querySelector("[data-case=sticky]").getBoundingClientRect().top'), 10, "sticky remains at block start during scroll");
  assert.equal(await driver.evaluate('document.querySelector("[data-case=fixed]").getBoundingClientRect().top'), 5);

  await driver.viewport(500);
  for (const width of widths) {
    const [offset, column] = await driver.evaluate(`[
      parseFloat(getComputedStyle(document.querySelector('[data-case=offset${width}]')).insetInlineStart),
      document.querySelector('[data-col="${width}"]').getBoundingClientRect().width,
    ]`);
    near(offset, 16 * column / width, `numeric offsets scale below ${width}px`);
  }
}

const devPort = await getFreePort();
const startPort = await getFreePort();
const root = await createTesselaneProject({
  "src/routes/index.tsx": page,
  "src/routes/ssr.tsx": page,
  "src/routes/ssr.server.ts": 'export const render = "server";\n',
  "public/stripes.svg": svg,
}, { config: `import react from "@tesselane/react";
export default { integrations: [react()], server: { port: ${devPort}, strictPort: true } };` });
let server;
let dev;
const output = [];
try {
  await inProject(root, buildStaticSite);
  const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(startPort) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
  const origin = `http://127.0.0.1:${startPort}`;
  const ssr = await waitFor(async () => {
    const response = await fetch(origin + "/ssr");
    return response.ok && response.text();
  }, "production SSR");
  const serverIds = ids(ssr);
  assert.ok(serverIds.length > 0);
  assert.deepEqual(serverIds, ids(await readFile(join(root, "dist/index.html"), "utf8")));
  let verified = 0;
  for (const [name, launch] of drivers()) {
    let driver;
    try {
      driver = await launch?.();
    } catch (error) {
      console.log(`TESSELANE positioning (${name}) NOT VERIFIED: ${error.message.split("\n")[0]}`);
      continue;
    }
    if (!driver) {
      console.log(`TESSELANE positioning (${name}) NOT VERIFIED: driver unavailable`);
      continue;
    }
    try {
      for (const path of ["/", "/ssr"]) {
        await driver.goto(origin + path);
        await waitFor(() => driver.evaluate('Object.keys(document.querySelector("#root") ?? {}).some(key => key.startsWith("__reactContainer")) && document.querySelector(".ui-media")?.naturalWidth'), "hydration and image load");
        assert.deepEqual(await driver.evaluate(styleIds), serverIds);
        await check(driver);
      }
      assert.deepEqual(driver.errors, []);
      verified++;
      console.log(`TESSELANE positioning (${name}): SSG and SSR/Hydration, media crop pixels, LTR/RTL/vertical-rl, stacking, positioning and four CQI widths OK`);
    } finally {
      await driver.close();
    }
  }
  assert.ok(verified, "at least one browser verified");
  dev = await inProject(root, startDevServer);
  const driver = await drivers()[0][1]();
  try {
    await driver.viewport(1600);
    await driver.goto(`http://localhost:${devPort}/`);
    await waitFor(() => driver.evaluate(`(${image})().fit === "cover"`), "dev CSS");
    await writeFile(join(root, "src/routes/index.tsx"), page.replace("object-left:right", "object-left:center"));
    await waitFor(() => driver.evaluate(`(${image})().position === "50% 50%"`), "position utility HMR");
    console.log(`TESSELANE positioning (${driver.name}): object-position HMR OK`);
  } finally {
    await driver.close();
  }
} catch (error) {
  console.error(output.join(""));
  throw error;
} finally {
  await dev?.close();
  await stop(server);
  await removeTesselaneProject(root);
}
