import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const repositoryRoot = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);
const suppliedArchives = process.argv.slice(2);
assert.ok([0, 2].includes(suppliedArchives.length), "Pass both candidate tarballs or neither");
const packDir = suppliedArchives.length ? undefined : await mkdtemp(join(tmpdir(), "tesselane-packs-"));

function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const output = [];
    const child = spawn(command, args, {
      cwd: options.cwd ?? repositoryRoot,
      env: options.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });

    child.stdout.on("data", (chunk) =>
      output.push(String(chunk))
    );
    child.stderr.on("data", (chunk) =>
      output.push(String(chunk))
    );
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      const rendered = output.join("");

      if (code === 0) {
        resolvePromise(rendered);
        return;
      }

      reject(
        new Error(
          `${command} ${args.join(" ")} failed${
            signal ? ` with ${signal}` : ` with code ${code}`
          }\n${rendered}`
        )
      );
    });
  });
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;

  child.kill("SIGTERM");

  await Promise.race([
    new Promise((resolvePromise) =>
      child.once("exit", resolvePromise)
    ),
    new Promise((resolvePromise) =>
      setTimeout(resolvePromise, 1000)
    ),
  ]);

  if (child.exitCode === null) {
    child.kill("SIGKILL");
  }
}

async function waitFor(check, description) {
  let lastError;

  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const value = await check();

      if (value) return value;
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolvePromise) =>
      setTimeout(resolvePromise, 100)
    );
  }

  throw new Error(
    `${description} timed out${
      lastError instanceof Error
        ? `: ${lastError.message}`
        : ""
    }`
  );
}

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "localhost", () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Cannot allocate a consumer port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
    });
  });
}

async function checkHydration(url, status) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      // Keep the previous CDP check's scope of application console errors.
      if (message.type() === "error" && message.args().length > 0) errors.push(message.text());
    });
    page.on("response", response => {
      if (response.status() >= 400 && ["script", "stylesheet"].includes(response.request().resourceType())) {
        errors.push(`${response.status()} ${response.url()}`);
      }
    });
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    assert.equal(response?.status(), status, url);
    await page.waitForFunction(() => document.documentElement.dataset.packedHydration === "complete");
    assert.deepEqual(errors, [], url);
  } finally {
    await browser.close();
  }
}

async function startAndCheck(
  cli,
  command,
  root,
  url,
  assertions,
  environment
) {
  const output = [];
  const child = spawn(
    process.execPath,
    [cli, command],
    {
      cwd: root,
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    }
  );

  child.stdout.on("data", (chunk) =>
    output.push(String(chunk))
  );
  child.stderr.on("data", (chunk) =>
    output.push(String(chunk))
  );

  try {
    await waitFor(async () => {
      const response = await fetch(url, {
        headers: { accept: "text/html" },
      });

      return response.status === assertions.status
        ? response
        : undefined;
    }, `${command} server`);

    const response = await fetch(url, {
      headers: { accept: "text/html" },
    });
    const html = await response.text();

    assert.equal(response.status, assertions.status);
    assert.match(html, assertions.content);

    if (command === "dev" || command === "start") {
      // Template utilities are aggregated behind one style identifier.
      const style = /<nav class="wrapper row-b\/c" data-tsl-flow="inline"><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail util-spacing util-radius packed\/pad:8" data-tsl-style="(s[a-z0-9]+)">Packed DOM<\/p><\/div>/.exec(html)?.[1];
      assert.ok(style, "packed TESSELANE DOM uses aggregated utilities");
      assert.match(html, /<button class="ui ui-button" type="button">Packed <svg class="ui ui-icon"[^>]*><path d="M5 12h14"/);
      assert.match(html, /<form class="ui ui-form"><div class="cmp-ui"[^>]*><label class="ui-auto-label"><span>Packed field<\/span><input[^>]*value="initial"/);
      const href = /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/.exec(html)?.[1];
      assert.ok(href);
      const css = await fetch(new URL(href, url), {
        headers: { accept: "text/css" },
      });
      assert.equal(css.status, 200);
      const stylesheet = await css.text();
      assert.match(stylesheet, /\.packed\\\/pad\\:8[^}]*padding:\s*8px/);
      const rule = (selector) => new RegExp(`${selector}:where\\(\\[data-tsl-style="?${style}"?\\]\\)\\s*\\{([^}]*)\\}`).exec(stylesheet)?.[1] ?? "";
      assert.match(rule("\\.util-radius"), /border-radius:\s*0?\.5rem/);
      assert.match(rule("\\.util-spacing"), /margin:\s*3px/);
      assert.match(rule("\\.ui"), /inset-block-start:\s*3px/);
      assert.match(rule("\\.ui"), /z-index:\s*10/);
      assert.match(rule("\\.ui"), /background-image:\s*linear-gradient\(var\(--tsl-gradient-stops\)\)/);
      assert.match(rule("\\.ui"), /background-size:\s*cover/);
      assert.match(rule("\\.ui"), /overflow-inline:\s*clip/);
      assert.match(rule("\\.ui"), /white-space:\s*pre-wrap/);
      assert.match(stylesheet, /--color-mauve-500:\s*oklch\(/);
      assert.match(rule("\\.ui"), /--tsl-text-color:\s*var\(--color-mauve-500\)/);
      assert.match(stylesheet, /:where\(tsl-column\)\s*\{[^}]*container-type:\s*inline-size/);
      assert.match(stylesheet, /Copyright \(c\) Tailwind Labs, Inc\./);
    }

    if (command === "start" || assertions.hydrate) await checkHydration(url, assertions.status);

    if (assertions.header) {
      assert.equal(
        response.headers.get(assertions.header.name),
        assertions.header.value
      );
    }

    if (assertions.cookies) {
      assert.deepEqual(
        response.headers.getSetCookie(),
        assertions.cookies
      );
    }

    if (assertions.api) {
      const base = new URL(url).origin;
      const get = await fetch(`${base}/api/packed?q=1`);

      assert.equal(get.status, 200);
      assert.equal(
        get.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.deepEqual(await get.json(), { ok: true, q: "1" });

      const post = await fetch(`${base}/api/packed`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "pen" }),
      });

      assert.equal(post.status, 201);
      assert.deepEqual(await post.json(), { created: "pen" });
      assert.deepEqual(post.headers.getSetCookie(), [
        "packed-api=1; Path=/; HttpOnly; SameSite=Lax",
      ]);

      const crossOrigin = await fetch(`${base}/api/packed`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ name: "pen" }),
      });

      assert.equal(crossOrigin.status, 403);

      const options = await fetch(`${base}/api/packed`, {
        method: "OPTIONS",
      });

      assert.equal(options.status, 204);
      assert.equal(
        options.headers.get("allow"),
        "GET, HEAD, OPTIONS, POST"
      );
      assert.equal(
        options.headers.get("access-control-allow-origin"),
        null
      );
    }

    if (assertions.api) {
      const base = new URL(url).origin;
      const call = (body, headers = {}) =>
        fetch(
          `${base}/_tesselane/fn/${encodeURIComponent("functions/packed#shout")}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-tesselane-fn": "1",
              ...headers,
            },
            body: JSON.stringify(body),
          }
        );

      const ok = await call({ input: { text: "hi" } });

      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), {
        tesselane: 1,
        kind: "ok",
        hasData: true,
        data: { shout: "HI19" },
      });
      assert.deepEqual(ok.headers.getSetCookie(), [
        "packed-fn=1; Path=/; HttpOnly; SameSite=Lax",
      ]);

      const rejected = await call({ input: { text: "" } });

      assert.equal(rejected.status, 422);
      assert.deepEqual(await rejected.json(), {
        error: { status: 422, message: "text is required" },
      });

      assert.equal(
        (await call({ input: {} }, { origin: "https://evil.example" }))
          .status,
        403
      );
      assert.equal(
        (
          await fetch(
            `${base}/_tesselane/fn/${encodeURIComponent("functions/packed#nope")}`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-tesselane-fn": "1",
              },
              body: "{}",
            }
          )
        ).status,
        404
      );
    }

    if (assertions.data) {
      // SPA navigation asks the same URL for route data.
      const dataResponse = await fetch(url, {
        headers: {
          accept: "application/json",
          "x-tesselane-data": "1",
        },
      });

      assert.equal(dataResponse.status, assertions.data.status);
      assert.equal(
        dataResponse.headers.get("x-tesselane-rendered"),
        "data"
      );
      assert.equal(
        dataResponse.headers.get("cache-control"),
        "no-store"
      );
      assert.match(
        dataResponse.headers.get("vary") ?? "",
        /x-tesselane-data/
      );
      assert.deepEqual(
        await dataResponse.json(),
        assertions.data.body
      );

      if (assertions.header) {
        assert.equal(
          dataResponse.headers.get(assertions.header.name),
          assertions.header.value
        );
      }

      if (assertions.cookies) {
        assert.deepEqual(
          dataResponse.headers.getSetCookie(),
          assertions.cookies
        );
      }
    }
  } catch (error) {
    console.error(output.join(""));
    throw error;
  } finally {
    await stop(child);
  }
}

async function packWorkspacePackages() {
  for (const packageDirectory of [
    "packages/tesselane",
    "packages/react",
  ]) {
    await run(
      "pnpm",
      ["pack", "--pack-destination", packDir],
      { cwd: join(repositoryRoot, packageDirectory) }
    );
  }

  const archives = (await readdir(packDir))
    .filter((file) => file.endsWith(".tgz"));

  const tesselaneArchive = archives.find(
    (file) => /^tesselane-\d/.test(file)
  );
  const reactArchive = archives.find(
    (file) => /^tesselane-react-/.test(file)
  );

  assert.ok(tesselaneArchive, "TESSELANE tarball was not created");
  assert.ok(reactArchive, "React tarball was not created");

  return {
    tesselane: join(packDir, tesselaneArchive),
    react: join(packDir, reactArchive),
  };
}

async function checkArchives(packed) {
  const manifests = [];
  for (const [archive, directory, name] of [
    [packed.tesselane, "tesselane", "tesselane"],
    [packed.react, "react", "@tesselane/react"],
  ]) {
    const entries = new Set((await run("tar", ["-tzf", archive])).trim().split(/\r?\n/));
    const manifest = JSON.parse(await run("tar", ["-xOzf", archive, "package/package.json"]));
    const source = JSON.parse(await readFile(join(repositoryRoot, "packages", directory, "package.json"), "utf8"));
    assert.equal(manifest.name, name);
    assert.equal(manifest.private, source.private);
    assert.equal(manifest.license, "MIT");
    assert.equal(manifest.version, source.version);
    assert.doesNotMatch(JSON.stringify(manifest.dependencies ?? {}), /workspace:|@lucide\/icons/);
    if (directory === "tesselane") {
      assert.ok(entries.has("package/dist/lucide/icons.json"));
      const notice = await run("tar", ["-xOzf", archive, "package/dist/lucide/LICENSE"]);
      assert.match(notice, /ISC License/);
      assert.match(notice, /Cole Bemis/);
    }
    assert.doesNotMatch(JSON.stringify(manifest.peerDependencies ?? {}), /workspace:/);
    for (const path of entries) {
      assert.match(path, /^package\/(?:dist\/|types\/|tsconfigs\/|scripts\/|(?:LICENSE|README\.md|package\.json)$)/);
    }
    for (const path of ["README.md", "LICENSE", manifest.main, manifest.types,
      ...Object.values(manifest.bin ?? {}),
      ...Object.values(manifest.exports).flatMap((entry) =>
        typeof entry === "string" ? [entry] : Object.values(entry)),
    ]) {
      assert.ok(entries.has("package/" + path.replace(/^\.\//, "")), name + " missing " + path);
    }
    manifests.push(manifest);
  }
  const [core, react] = manifests;
  assert.equal(core.bin.tesselane, "./dist/cli/index.js");
  assert.equal(react.peerDependencies.tesselane, "^" + core.version);
  for (const name of ["react", "react-dom", "vite"]) {
    assert.ok(react.peerDependencies[name], "Missing peer " + name);
  }
}

async function checkConsumer(manager, archives) {
  const root = await mkdtemp(
    join(tmpdir(), `tesselane-${manager}-consumer-`)
  );
  const cacheRoot = join(root, ".cache");
  const environment = {
    ...process.env,
    npm_config_cache: join(cacheRoot, "npm"),
    pnpm_config_store_dir: join(cacheRoot, "pnpm-store"),
  };

  try {
    await writeFile(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: `tesselane-${manager}-consumer`,
          version: "1.0.0",
          private: true,
          type: "module",
          packageManager:
            manager === "npm"
              ? "npm@11.9.0"
              : "pnpm@11.25.0",
        },
        null,
        2
      ) + "\n"
    );

    await run(
      manager,
      manager === "npm"
        ? ["install", archives.tesselane]
        : ["add", archives.tesselane],
      { cwd: root, env: environment }
    );

    const cli = join(
      root,
      "node_modules",
      "tesselane",
      "dist",
      "cli",
      "index.js"
    );
    await access(join(root, "node_modules", ".bin",
      process.platform === "win32" ? "tesselane.cmd" : "tesselane"));

    const execArgs = manager === "npm" ? ["exec", "--", "tesselane"] : ["exec", "tesselane"];
    const installed = JSON.parse(await readFile(join(root, "node_modules", "tesselane", "package.json"), "utf8"));
    assert.equal((await run(manager, [...execArgs, "--version"], { cwd: root, env: environment })).trim(), installed.version);
    assert.match(await run(manager, [...execArgs, "--help"], { cwd: root, env: environment }), /tesselane <command>/);

    await run(
      process.execPath,
      [cli, "add", "react", "--from", archives.react],
      { cwd: root, env: environment }
    );

    const devPort = await getFreePort();

    await writeFile(
      join(root, "tesselane.config.ts"),
      `import { defineTesselaneConfig } from "tesselane/config";\n` +
        `import react from "@tesselane/react";\n\n` +
        `export default defineTesselaneConfig({\n` +
        `  integrations: [react()],\n` +
        `  css: { rules: { "packed/pad:8": { padding: "8px" } } },\n` +
        `  server: { port: ${devPort}, strictPort: true },\n` +
        `});\n`,
      "utf8"
    );

    await access(join(root, "node_modules", "react"));
    await access(join(root, "node_modules", "react-dom"));
    await access(join(root, "node_modules", "@tesselane", "react"));

    await run(
      process.execPath,
      [
        cli,
        "generate",
        "routes",
        "packed-route",
      ],
      { cwd: root, env: environment }
    );

    assert.match(
      await readFile(
        join(root, "src", "routes", "packed-route.tsx"),
        "utf8"
      ),
      /export default function PackedRoute\(\)/
    );

    const hydrationFixture =
      'import { useEffect } from "react";\n' +
      'function HydrationProbe() {\n' +
      '  useEffect(() => { document.documentElement.dataset.packedHydration = "complete"; }, []);\n' +
      '  return null;\n' +
      '}\n';
    const generatedPage = join(root, "src", "routes", "packed-route.tsx");
    const generatedSource = await readFile(generatedPage, "utf8");
    await writeFile(generatedPage, hydrationFixture +
      generatedSource.replace("<h1>", "<HydrationProbe /><h1>"));

    await writeFile(
      join(root, "src", "routes", "packed-document.server.ts"),
      'export const hydration = "none";\n'
    );
    await writeFile(
      join(root, "src", "routes", "packed-document.tsx"),
      'export default function Document() { return <h1>Packed static document</h1>; }\n'
    );
    await mkdir(join(root, "src", "islands"), { recursive: true });
    await writeFile(join(root, "src/islands/Counter.tsx"),
      'import { useState } from "react"; export default function Counter({ start }: { start: number }) { const [count, set] = useState(start); return <button onClick={() => set(count + 1)}>{count}</button>; }');
    await writeFile(join(root, "src/routes/packed-island.server.ts"), 'export const hydration = "islands";\n');
    await writeFile(join(root, "src/routes/packed-island.tsx"),
      'import { ExperimentalIsland } from "@tesselane/react/experimental-island"; import Counter from "../islands/Counter"; export default function Page() { return <ExperimentalIsland source="/src/islands/Counter.tsx" component={Counter} props={{ start: 7 }} />; }');

    await writeFile(
      join(root, "src", "routes", "packed-live.tsx"),
      hydrationFixture +
      `import { useLoaderData } from "@tesselane/react";\n` +
        `import { tesselane } from "@tesselane/react/dom";\n` +
        `import type { load } from "./packed-live.server";\n` +
      `export const metadata = { title: "Packed SSR" };\n` +
        `export default function PackedLive() {\n` +
        `  const data = useLoaderData<typeof load>();\n` +
        '  return <><HydrationProbe /><h1>Packed SSR route {data.message}</h1>{tesselane`-nav[justify-between items-center]\n  Detail[packed/pad:8 rounded-lg m-[3px] text-mauve-500 relative inset-bs-[3px] z-10 bg-linear-to-r from-red-500 to-blue-500 bg-cover overflow-clip whitespace-pre-wrap] "Packed DOM"`}{tesselane`Button[] "Packed {Icon[]arrow-right}"`}{tesselane`Form[]\n  Input[name-search value-initial] "Packed field"`}</>;\n' +
        `}\n`,
      "utf8"
    );

    await writeFile(
      join(root, "src", "routes", "packed-live.server.ts"),
      `import { defineLoader } from "tesselane/server";\n` +
        `export const render = "server";\n` +
        `export const load = defineLoader(async ({ response }) => {\n` +
        `  response.setStatus(203);\n` +
        `  response.headers.set("x-packed-response", "active");\n` +
        `  response.cookies.set("packed-a", "one");\n` +
        `  response.cookies.set("packed-b", "two");\n` +
        `  return { message: "loaded" };\n` +
        `});\n`,
      "utf8"
    );

    await mkdir(join(root, "src", "routes", "api"), {
      recursive: true,
    });
    await writeFile(
      join(root, "src", "routes", "api", "packed.api.ts"),
      `import { readJsonBody } from "tesselane/server";\n` +
        `import type { TesselaneApiContext } from "tesselane/server";\n` +
        `export function GET({ url }: TesselaneApiContext) {\n` +
        `  return Response.json({ ok: true, q: url.searchParams.get("q") });\n` +
        `}\n` +
        `export async function POST({ request, response }: TesselaneApiContext) {\n` +
        `  const body = (await readJsonBody(request)) as { name?: string };\n` +
        `  response.cookies.set("packed-api", "1");\n` +
        `  return Response.json({ created: body.name }, { status: 201 });\n` +
        `}\n`,
      "utf8"
    );

    await mkdir(join(root, "src", "functions"), {
      recursive: true,
    });
    await writeFile(
      join(root, "src", "functions", "packed.fn.ts"),
      `import { TesselaneHttpError, defineServerFunction } from "tesselane/server";\n` +
        `const packedServerSecret = "PACKED_FN_SECRET_91";\n` +
        `export const shout = defineServerFunction(\n` +
        `  async (input: { text: string }, { response }) => {\n` +
        `    if (input.text === "") throw new TesselaneHttpError(422, "text is required");\n` +
        `    response.cookies.set("packed-fn", "1");\n` +
        `    return { shout: input.text.toUpperCase() + packedServerSecret.length };\n` +
        `  }\n` +
        `);\n`,
      "utf8"
    );
    await writeFile(
      join(root, "src", "routes", "packed-fn.tsx"),
      `import { shout } from "../functions/packed.fn";\n` +
        `export default function PackedFn() {\n` +
        `  return <button onClick={() => void shout({ text: "hi" })}>shout</button>;\n` +
        `}\n`,
      "utf8"
    );

    await startAndCheck(
      cli,
      "dev",
      root,
      `http://localhost:${devPort}/packed-live`,
      {
        status: 203,
        content:
          /data-tsl-ssr="true"[\s\S]*<h1>Packed SSR route <!-- -->loaded<\/h1>/,
        header: {
          name: "x-packed-response",
          value: "active",
        },
        cookies: [
          "packed-a=one; Path=/; HttpOnly; SameSite=Lax",
          "packed-b=two; Path=/; HttpOnly; SameSite=Lax",
        ],
        api: true,
        data: {
          status: 203,
          body: {
            tesselane: 1,
            kind: "page",
            route: "./routes/packed-live.tsx",
            status: 203,
            hasData: true,
            data: { message: "loaded" },
          },
        },
      },
      environment
    );

    await run(
      process.execPath,
      [cli, "build"],
      { cwd: root, env: environment }
    );
    const builtClient = (
      await Promise.all(
        (await readdir(join(root, "dist", "assets")))
          .filter((file) => file.endsWith(".js"))
          .map((file) =>
            readFile(join(root, "dist", "assets", file), "utf8")
          )
      )
    ).join("\n");

    assert.match(builtClient, /functions\/packed#shout/);
    assert.ok(
      !builtClient.includes("PACKED_FN_SECRET_91") &&
        !builtClient.includes("defineServerFunction"),
      "the client bundle must contain only the server function stub"
    );

    await run(
      process.execPath,
      [cli, "check"],
      { cwd: root, env: environment }
    );

    const document = await readFile(join(root, "dist", "packed-document", "index.html"), "utf8");
    assert.match(document, /<h1>Packed static document<\/h1>/);
    assert.doesNotMatch(document, /<script|modulepreload|data-tsl-ssg/);
    const island = await readFile(join(root, "dist", "packed-island", "index.html"), "utf8");
    assert.match(island, /data-tsl-islands-entry[^>]+src="\/assets\//);
    assert.match(island, /<button>7<\/button>/);

    await startAndCheck(
      cli,
      "preview",
      root,
      "http://localhost:4173/",
      {
        status: 200,
        content: /Hello TESSELANE!/,
      },
      environment
    );

    const ssrPort = await getFreePort();
    const ssrEnvironment = {
      ...environment,
      HOST: "127.0.0.1",
      PORT: String(ssrPort),
    };

    await startAndCheck(
      cli,
      "start",
      root,
      `http://127.0.0.1:${ssrPort}/packed-live`,
      {
        status: 203,
        content:
          /<h1>Packed SSR route <!-- -->loaded<\/h1>/,
        header: {
          name: "x-packed-response",
          value: "active",
        },
        cookies: [
          "packed-a=one; Path=/; HttpOnly; SameSite=Lax",
          "packed-b=two; Path=/; HttpOnly; SameSite=Lax",
        ],
        api: true,
        data: {
          status: 203,
          body: {
            tesselane: 1,
            kind: "page",
            route: "./routes/packed-live.tsx",
            status: 203,
            hasData: true,
            data: { message: "loaded" },
          },
        },
      },
      ssrEnvironment
    );

    await startAndCheck(
      cli,
      "preview",
      root,
      "http://localhost:4173/packed-route",
      {
        status: 200,
        content: /<h1>PackedRoute<\/h1>/,
        hydrate: true,
      },
      environment
    );

    await startAndCheck(
      cli,
      "preview",
      root,
      "http://localhost:4173/not-generated",
      {
        status: 404,
        content: /404 Not Found/,
      },
      environment
    );

    const manifest = JSON.parse(
      await readFile(join(root, "package.json"), "utf8")
    );

    assert.ok(manifest.dependencies.tesselane);
    assert.ok(manifest.dependencies["@tesselane/react"]);
    assert.ok(manifest.dependencies.react);
    assert.ok(manifest.dependencies["react-dom"]);
    assert.ok(manifest.devDependencies.typescript);

    console.log(
      `TESSELANE packed consumer (${manager}): generate/dev SSR/build/check/preview/SSR start OK`
    );
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
}

let archives;

try {
  archives = suppliedArchives.length
    ? { tesselane: resolve(suppliedArchives[0]), react: resolve(suppliedArchives[1]) }
    : await packWorkspacePackages();
  await checkArchives(archives);

  for (const manager of ["npm", "pnpm"]) {
    await checkConsumer(manager, archives);
  }
} finally {
  if (packDir) await rm(packDir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
