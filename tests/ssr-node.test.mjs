import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  access,
  readFile,
  readdir,
} from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "./helpers/project-fixture.mjs";

const cli = join(
  repositoryRoot,
  "packages",
  "tesselane",
  "dist",
  "cli",
  "index.js"
);

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Cannot allocate an SSR test port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
    });
  });
}

async function waitForServer(url) {
  let lastError;

  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolvePromise) =>
      setTimeout(resolvePromise, 100)
    );
  }

  throw new Error(
    `SSR server timed out${
      lastError instanceof Error
        ? `: ${lastError.message}`
        : ""
    }`
  );
}

async function stop(child) {
  if (child.exitCode !== null) return;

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

test("builds and serves static and dynamic Node SSR routes", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/styles.css":
      `body { color: rgb(20, 30, 40); }\n`,
    "src/routes/index.tsx":
      `export default function Home() {\n` +
      `  return <h1>Static home</h1>;\n` +
      `}\n`,
    "src/routes/live.tsx":
      `import "../styles.css";\n` +
      `export const metadata = {\n` +
      `  title: "Live SSR fixture",\n` +
      `  description: "Rendered by Node",\n` +
      `};\n` +
      `export default function Live() {\n` +
      `  return <h1>Live SSR fixture</h1>;\n` +
      `}\n`,
    "src/routes/live.server.ts":
      `export const render = "server";\n`,
    "src/routes/posts/[slug].tsx":
      `import { useParams } from "@tesselane/react";\n` +
      `export function generateMetadata({ params }) {\n` +
      `  return { title: "SSR post " + params.slug };\n` +
      `}\n` +
      `export default function Post() {\n` +
      `  const { slug } = useParams();\n` +
      `  return <h1>SSR post {slug}</h1>;\n` +
      `}\n`,
    "src/routes/posts/[slug].server.ts":
      `export const render = "server";\n`,
    "src/routes/__not-found.tsx":
      `export const metadata = { title: "SSR fixture 404" };\n` +
      `export default function NotFound() {\n` +
      `  return <h1>SSR fixture not found</h1>;\n` +
      `}\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  await access(join(root, "dist", "index.html"));
  await access(join(root, "dist", "server", "entry.mjs"));
  await access(join(root, "dist", "server", "manifest.json"));

  await assert.rejects(
    access(join(root, "dist", "live", "index.html"))
  );

  const manifest = JSON.parse(
    await readFile(
      join(root, "dist", "server", "manifest.json"),
      "utf8"
    )
  );

  assert.deepEqual(manifest.routes, [
    "live.tsx",
    "posts/[slug].tsx",
  ]);
  assert.deepEqual(manifest.staticPaths, ["/"]);

  const port = await getFreePort();
  const output = [];
  const child = spawn(
    process.execPath,
    [cli, "start"],
    {
      cwd: root,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
      },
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

  t.after(() => stop(child));

  const origin = `http://127.0.0.1:${port}`;

  try {
    await waitForServer(`${origin}/live`);

    const live = await fetch(`${origin}/live`);
    const liveHtml = await live.text();

    assert.equal(live.status, 200);
    assert.equal(
      live.headers.get("x-tesselane-rendered"),
      "server"
    );
    assert.match(liveHtml, /<h1>Live SSR fixture<\/h1>/);
    assert.match(liveHtml, /<title[^>]*>Live SSR fixture<\/title>/);
    assert.match(liveHtml, /data-tsl-ssr="true"/);
    assert.match(liveHtml, /tesselane-static-paths/);
    assert.doesNotMatch(liveHtml, /tesselane-loader-data/);

    const scriptPath = liveHtml.match(
      /<script[^>]+src="([^"]+\.js)"/
    )?.[1];
    const styleFile = (
      await readdir(join(root, "dist", "assets"))
    ).find((file) => file.endsWith(".css"));

    assert.ok(scriptPath);
    assert.ok(styleFile);

    const script = await fetch(`${origin}${scriptPath}`);
    const style = await fetch(
      `${origin}/assets/${styleFile}`
    );

    assert.equal(script.status, 200);
    assert.match(
      script.headers.get("content-type") ?? "",
      /javascript/
    );
    assert.equal(style.status, 200);
    assert.match(
      style.headers.get("content-type") ?? "",
      /text\/css/
    );

    const dynamic = await fetch(`${origin}/posts/hello%20world`);
    const dynamicHtml = await dynamic.text();

    assert.equal(dynamic.status, 200);
    assert.match(dynamicHtml, /SSR post hello world/);
    assert.match(dynamicHtml, /<title[^>]*>SSR post hello world<\/title>/);

    const home = await fetch(`${origin}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("x-tesselane-rendered"), null);
    assert.match(await home.text(), /Static home/);

    const missing = await fetch(`${origin}/missing`);
    assert.equal(missing.status, 404);
    assert.match(
      await missing.text(),
      /SSR fixture not found/
    );

    const method = await fetch(`${origin}/live`, {
      method: "POST",
    });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get("allow"), "GET, HEAD");
  } catch (error) {
    console.error(output.join(""));
    throw error;
  }
});

test("rejects invalid and conflicting SSR route modes", {
  concurrency: false,
}, async (t) => {
  const cases = [
    [
      `export const render = "edge";\n`,
      /render must be "static" or "server"/,
    ],
    [
      `export const render = "server";\n` +
        `export function generateStaticParams() { return []; }\n`,
      /generateStaticParams\(\) cannot be used/,
    ],
    [
      `export const render = "server";\n` +
        `export const load = 42;\n`,
      /load must be a function/,
    ],
    [
      `export const render = "static";\n` +
        `export function load() { return {}; }\n`,
      /load\(\) is only supported/,
    ],
  ];

  for (const [serverSource, pattern] of cases) {
    const root = await createTesselaneProject({
      "src/routes/index.tsx":
        `export default function Home() {\n` +
        `  return <h1>Home</h1>;\n` +
        `}\n`,
      "src/routes/live.tsx":
        `export default function Live() {\n` +
        `  return <h1>Live</h1>;\n` +
        `}\n`,
      "src/routes/live.server.ts": serverSource,
    });

    t.after(() => removeTesselaneProject(root));

    await assert.rejects(
      inProject(root, buildStaticSite),
      pattern
    );
  }
});
