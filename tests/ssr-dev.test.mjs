import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  readFile,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  startDevServer,
} from "../packages/tesselane/dist/core/vite.js";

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
        reject(new Error("Cannot allocate an SSR dev test port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
    });
  });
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

function rootMarkup(html) {
  return html.match(
    /<div id="root"[^>]*>([\s\S]*?)<\/div>/
  )?.[1];
}

test("serves request-time SSR from tesselane dev", {
  concurrency: false,
}, async (t) => {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const root = await createTesselaneProject({
    "src/routes/index.tsx":
      `export default function Home() {\n` +
      `  return <h1>Static development home</h1>;\n` +
      `}\n`,
    "src/routes/live.tsx":
      `export const metadata = {\n` +
      `  title: "Shared SSR title",\n` +
      `  description: "Shared SSR description",\n` +
      `};\n` +
      `export default function Live() {\n` +
      `  return <h1>Development SSR v1</h1>;\n` +
      `}\n`,
    "src/routes/live.server.ts":
      `export const render = "server";\n` +
      `export const privateValue = "DEV_SERVER_SECRET";\n`,
    "src/routes/posts/[slug].tsx":
      `import { useParams } from "@tesselane/react";\n` +
      `export function generateMetadata({ params }) {\n` +
      `  return { title: "Development post " + params.slug };\n` +
      `}\n` +
      `export default function Post() {\n` +
      `  const { slug } = useParams();\n` +
      `  return <h1>Development post {slug}</h1>;\n` +
      `}\n`,
    "src/routes/posts/[slug].server.ts":
      `export const render = "server";\n`,
    "src/routes/__not-found.tsx":
      `export const metadata = { title: "Development 404" };\n` +
      `export default function NotFound() {\n` +
      `  return <h1>Development SSR not found</h1>;\n` +
      `}\n`,
  }, {
    config:
      `import { defineTesselaneConfig } from "tesselane/config";\n` +
      `import react from "@tesselane/react";\n` +
      `export default defineTesselaneConfig({\n` +
      `  integrations: [react()],\n` +
      `  site: { metadata: { title: "SSR fixture" } },\n` +
      `  server: { port: ${devPort}, strictPort: true },\n` +
      `});\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  const productionOutput = [];
  const production = spawn(
    process.execPath,
    [cli, "start"],
    {
      cwd: root,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(productionPort),
      },
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    }
  );

  production.stdout.on("data", (chunk) =>
    productionOutput.push(String(chunk))
  );
  production.stderr.on("data", (chunk) =>
    productionOutput.push(String(chunk))
  );

  let dev;

  try {
    dev = await inProject(root, startDevServer);

    const devOrigin = `http://localhost:${devPort}`;
    const productionOrigin =
      `http://127.0.0.1:${productionPort}`;

    await waitFor(async () => {
      const response = await fetch(
        `${productionOrigin}/live`
      );
      return response.ok;
    }, "production SSR server");

    const [development, built] = await Promise.all([
      fetch(`${devOrigin}/live`, {
        headers: { accept: "text/html" },
      }),
      fetch(`${productionOrigin}/live`),
    ]);
    const developmentHtml = await development.text();
    const builtHtml = await built.text();

    assert.equal(development.status, 200);
    assert.equal(
      development.headers.get("x-tesselane-rendered"),
      "server"
    );
    assert.match(
      developmentHtml,
      /data-tsl-ssr="true"/
    );
    assert.match(
      developmentHtml,
      /<title[^>]*>Shared SSR title<\/title>/
    );
    assert.equal(
      rootMarkup(developmentHtml),
      rootMarkup(builtHtml),
      "development and production must render the same React HTML"
    );

    const staticPage = await fetch(`${devOrigin}/`, {
      headers: { accept: "text/html" },
    });
    const staticHtml = await staticPage.text();

    assert.equal(staticPage.status, 200);
    assert.doesNotMatch(staticHtml, /data-tsl-ssr/);
    assert.match(staticHtml, /tesselane-server-routes/);
    assert.doesNotMatch(
      staticHtml,
      /Static development home/
    );

    const dynamic = await fetch(
      `${devOrigin}/posts/hello%20dev`,
      { headers: { accept: "text/html" } }
    );
    const dynamicHtml = await dynamic.text();

    assert.equal(dynamic.status, 200);
    assert.match(dynamicHtml, /Development post hello dev/);
    assert.match(
      dynamicHtml,
      /<title[^>]*>Development post hello dev<\/title>/
    );

    const missing = await fetch(`${devOrigin}/missing`, {
      headers: { accept: "text/html" },
    });

    assert.equal(missing.status, 404);
    assert.match(
      await missing.text(),
      /Development SSR not found/
    );

    const clientEntry = await fetch(
      `${devOrigin}/@id/__x00__virtual:tesselane-react-entry`
    );
    const clientSource = await clientEntry.text();

    assert.equal(clientEntry.status, 200);
    assert.doesNotMatch(clientSource, /DEV_SERVER_SECRET/);
    assert.doesNotMatch(clientSource, /live\.server\.ts/);

    const directServerModule = await fetch(
      `${devOrigin}/src/routes/live.server.ts`
    );

    assert.ok(
      directServerModule.status >= 400,
      "server-only modules must not be client-loadable"
    );

    const liveFile = join(
      root,
      "src",
      "routes",
      "live.tsx"
    );
    const firstSource = await readFile(liveFile, "utf8");

    await writeFile(
      liveFile,
      firstSource
        .replace("Shared SSR title", "Updated SSR title")
        .replace("Development SSR v1", "Development SSR v2"),
      "utf8"
    );

    const updatedHtml = await waitFor(async () => {
      const response = await fetch(`${devOrigin}/live`, {
        headers: { accept: "text/html" },
      });
      const html = await response.text();

      return html.includes("Development SSR v2")
        ? html
        : undefined;
    }, "updated development SSR response");

    assert.match(
      updatedHtml,
      /<title[^>]*>Updated SSR title<\/title>/
    );

    const serverFile = join(
      root,
      "src",
      "routes",
      "live.server.ts"
    );

    await writeFile(
      serverFile,
      `export const render = "static";\n`,
      "utf8"
    );

    await waitFor(async () => {
      const response = await fetch(`${devOrigin}/live`, {
        headers: { accept: "text/html" },
      });
      const html = await response.text();

      return !html.includes("data-tsl-ssr") &&
        !html.includes("Development SSR v2");
    }, "development static render mode");

    await writeFile(
      serverFile,
      `export const render = "server";\n`,
      "utf8"
    );

    await waitFor(async () => {
      const response = await fetch(`${devOrigin}/live`, {
        headers: { accept: "text/html" },
      });
      const html = await response.text();

      return html.includes("data-tsl-ssr") &&
        html.includes("Development SSR v2");
    }, "restored development SSR mode");
  } catch (error) {
    console.error(productionOutput.join(""));
    throw error;
  } finally {
    await dev?.close();
    await stop(production);
  }
});
