import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import playwright from "playwright";
import { formalFiles } from "../tests/helpers/formal-islands-fixture.mjs";
import { createTesselaneProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const names = (process.env.TESSELANE_RELEASE_ENGINES ?? "chromium,firefox,webkit").split(",");
assert.ok(names.length && new Set(names).size === names.length &&
  names.every(name => ["chromium", "firefox", "webkit"].includes(name)), "Set TESSELANE_RELEASE_ENGINES to engine names");
const startPort = await getFreePort();
const devPort = await getFreePort();
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const startOrigin = `http://127.0.0.1:${startPort}`;
const devOrigin = `http://localhost:${devPort}`;
const config = `import react from "@tesselane/react";
export default {
  integrations: [react()],
  server: { port: ${devPort}, strictPort: true },
  css: { utilities: { fontWeight: { bold: 700 } } }
};`;
const liveSource = [
  'import { useEffect, useState } from "react";',
  'import { Link, useLoaderData } from "@tesselane/react";',
  'import { tesselane } from "@tesselane/react/dom";',
  'import type { load } from "./live.server";',
  'export { metadata } from "../live-metadata";',
  'export default function Live() {',
  '  const data = useLoaderData<typeof load>();',
  '  const [count, setCount] = useState(0);',
  '  const [ready, setReady] = useState(false);',
  '  useEffect(() => setReady(true), []);',
  '  return <main><h1>{data.message}</h1><p data-marker="ready">Original text</p>',
  '    {tesselane`Section[]\n  Detail[font-bold id="css-hmr"] "CSS configuration"`}',
  '    <button disabled={!ready} onClick={() => setCount(n => n + 1)}>Count: {count}</button>',
  '    <button onClick={async () => { await navigator.clipboard.writeText("TESSELANE"); document.body.dataset.copied = "yes"; }}>Copy</button>',
  '    <Link to="/other?word=next">Next SSR</Link>',
  '  </main>;',
  '}',
].join("\n");
const root = await createTesselaneProject({
  ...formalFiles,
  // Preserve the metadata object identity so Vite can refresh the component.
  "src/live-metadata.ts": 'export const metadata = { title: "Release SSR", description: "Request-time rendering" };',
  "src/routes/live.tsx": liveSource,
  "src/routes/live.server.ts": 'import { defineLoader } from "tesselane/server"; export const render = "server"; export const load = defineLoader(({ url }) => ({ message: url.searchParams.get("word") ?? "first" }));',
  "src/routes/other.tsx": 'import { useLoaderData } from "@tesselane/react"; export const metadata = { title: "Next SSR" }; export default function Page() { const data = useLoaderData<{ message: string }>(); return <h1>{data.message}</h1>; }',
  "src/routes/other.server.ts": 'export const render = "server"; export { load } from "./live.server";',
  "src/routes/__not-found.tsx": 'export default function Missing() { return <h1>Release 404</h1>; }',
  "src/routes/__error.tsx": 'import { Link } from "@tesselane/react"; export default function ErrorPage({ error }: { error: Error }) { return <section role="alert"><h1>{error.message}</h1><Link to="/recovered">Recover</Link></section>; }',
  "src/routes/boundary.tsx": 'import { useEffect, useState } from "react"; export default function BoundaryProbe() { const [ready, setReady] = useState(false); const [broken, setBroken] = useState(false); useEffect(() => setReady(true), []); if (broken) throw new Error("fixture client render failure"); return <button disabled={!ready} onClick={() => setBroken(true)}>Trigger render failure</button>; }',
  "src/routes/recovered.tsx": 'export default function Recovered() { return <h1>Boundary recovered</h1>; }',
  "src/routes/failure.tsx": 'export default function Failure() { throw new Error("fixture render failure"); }',
  "src/routes/failure.server.ts": 'export const render = "server";',
}, { config });
const processes = [];
const logs = [];

function child(command, extra = {}) {
  const processHandle = spawn(process.execPath, [cli, command], {
    cwd: root, env: { ...process.env, ...extra }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [processHandle.stdout, processHandle.stderr]) stream.on("data", chunk => logs.push(String(chunk)));
  processes.push(processHandle);
  return processHandle;
}

async function browserChecks(page, browserName, origin) {
  await page.goto(origin + "/live?word=first");
  await page.getByRole("heading", { name: "first" }).waitFor();
  await page.waitForFunction(() => document.title === "Release SSR");
  await page.getByRole("button", { name: "Count: 0" }).click();
  await page.getByRole("button", { name: "Count: 1" }).waitFor();
  // Browser clipboard permission models differ. Test a trusted click with
  // the Clipboard API; Chromium also permits a direct clipboard readback.
  await page.getByRole("button", { name: "Copy" }).click();
  await page.waitForFunction(() => document.body.dataset.copied === "yes");
  if (browserName === "chromium") assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "TESSELANE");

  await page.evaluate(() => { window.releasePageMarker = true; });
  await page.getByRole("link", { name: "Next SSR" }).click();
  await page.getByRole("heading", { name: "next" }).waitFor();
  await page.waitForFunction(() => document.title === "Next SSR");
  assert.equal(await page.evaluate(() => window.releasePageMarker), true);
  await page.goBack();
  await page.getByRole("heading", { name: "first" }).waitFor();
  await page.waitForFunction(() => document.title === "Release SSR");
}

async function checkErrorBoundary(context) {
  const page = await context.newPage();
  const exceptions = [];
  const consoleErrors = [];
  page.on("pageerror", error => exceptions.push(error.message));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const error = Promise.all(message.args().map(argument =>
      argument.evaluate(value => value instanceof Error ? value.message : String(value))));
    consoleErrors.push(error.then(args => args.join(" ") || message.text(), () => message.text()));
  });
  try {
    await page.goto(startOrigin + "/boundary");
    await page.evaluate(() => { window.releaseBoundaryMarker = true; });
    await page.getByRole("button", { name: "Trigger render failure" }).click();
    const fallback = page.getByRole("alert");
    await fallback.getByRole("heading", { name: "fixture client render failure" }).waitFor();
    await fallback.getByRole("link", { name: "Recover" }).click();
    await page.getByRole("heading", { name: "Boundary recovered" }).waitFor();
    assert.equal(await page.evaluate(() => window.releaseBoundaryMarker), true);
    assert.equal(await fallback.count(), 0);
    const errors = await Promise.all(consoleErrors);
    assert.ok(errors.some(error => error.includes("TESSELANE rendering error:")), "boundary logged the error");
    assert.ok([...exceptions, ...errors].every(error => error.includes("fixture client render failure")),
      JSON.stringify({ exceptions, errors }));
  } finally {
    await page.close();
  }
}

try {
  const built = child("build", { NODE_ENV: "production" });
  const code = await new Promise((resolve, reject) => {
    built.on("error", reject);
    built.on("exit", resolve);
  });
  assert.equal(code, 0, "build release fixture");
  child("start", { HOST: "127.0.0.1", PORT: String(startPort) });
  child("dev");
  for (const origin of [startOrigin, devOrigin]) {
    await waitFor(async () => (await fetch(origin + "/live", { headers: { accept: "text/html" } })).ok, "release browser server");
  }
  for (const name of names) {
    const browser = await playwright[name].launch(name === "chromium" && process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH } : {});
    try {
      const context = await browser.newContext(name === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {});
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => {
        if (message.type() === "error" && !/Failed to load resource.*404/.test(message.text())) errors.push(message.text());
      });
      for (const origin of [startOrigin, devOrigin]) await browserChecks(page, name, origin);

      await page.goto(startOrigin + "/");
      await page.getByRole("button", { name: "wide 1" }).waitFor();
      await page.waitForFunction(() => Object.keys(document.getElementById("root")).some(key => key.startsWith("__reactContainer")));
      await page.goto(startOrigin + "/zero");
      assert.deepEqual(await page.evaluate(() => performance.getEntriesByType("resource").filter(entry => /\.m?js$/.test(new URL(entry.name).pathname))), []);
      await page.goto(startOrigin + "/both");
      await page.waitForFunction(() => Object.keys(document.querySelector("[data-counter=wide]")).some(key => key.startsWith("__reactProps")));
      await page.getByRole("button", { name: "wide 1" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "wide 2" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "narrow 2" }).count(), 1);

      await page.goto(devOrigin + "/live?word=refresh");
      await page.getByRole("button", { name: "Count: 0" }).click();
      await page.getByRole("button", { name: "Count: 1" }).waitFor();
      const route = join(root, "src/routes/live.tsx");
      try {
        await writeFile(route, liveSource.replace("Original text", "Updated by Fast Refresh"));
        await page.getByText("Updated by Fast Refresh").waitFor();
        assert.equal(await page.getByRole("button", { name: "Count: 1" }).count(), 1);
      } finally {
        await writeFile(route, liveSource);
      }
      await page.getByText("Original text").waitFor();
      const cssProbe = page.locator("#css-hmr");
      const styleId = await cssProbe.getAttribute("data-tsl-style");
      assert.ok(styleId);
      assert.equal(await cssProbe.evaluate(node => getComputedStyle(node).fontWeight), "700");
      await page.evaluate(() => { window.releaseCssMarker = true; });
      const configFile = join(root, "tesselane.config.ts");
      try {
        await writeFile(configFile, config.replace("bold: 700", "bold: 800"));
        await page.waitForFunction(() => {
          const node = document.getElementById("css-hmr");
          return node && getComputedStyle(node).fontWeight === "800";
        });
        assert.equal(await cssProbe.getAttribute("data-tsl-style"), styleId);
        assert.equal(await page.evaluate(() => window.releaseCssMarker), true);
        assert.equal(await page.getByRole("button", { name: "Count: 1" }).count(), 1);
      } finally {
        await writeFile(configFile, config);
      }
      await page.waitForFunction(() => {
        const node = document.getElementById("css-hmr");
        return node && getComputedStyle(node).fontWeight === "700";
      });
      assert.deepEqual(errors, [], `${name}: console and hydration`);

      const missing = await context.request.get(startOrigin + "/missing", { headers: { accept: "text/html" } });
      assert.equal(missing.status(), 404);
      assert.match(await missing.text(), /Release 404/);
      const failure = await context.request.get(startOrigin + "/failure", { headers: { accept: "text/html" } });
      assert.equal(failure.status(), 500);
      assert.equal(await failure.text(), "Internal Server Error");
      await checkErrorBoundary(context);
      console.log(`${name} ${browser.version()}: SSR Loader and SPA navigation, Metadata, Clipboard, SSG, Zero-JS, Islands, keyboard, Fast Refresh, CSS token HMR, Error Boundary recovery, 404 and HTTP 500 passed`);
    } finally {
      await browser.close();
    }
  }
} catch (error) {
  console.error(logs.join(""));
  throw error;
} finally {
  await Promise.all(processes.map(stop));
  await removeTesselaneProject(root);
}
