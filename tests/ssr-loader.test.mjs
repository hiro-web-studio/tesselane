import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  readFile,
  readdir,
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
  createRequestHandler,
} from "../packages/tesselane/dist/server/index.js";
import {
  serializeLoaderData,
} from "../packages/tesselane/dist/server/data.js";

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
        reject(new Error("Cannot allocate a Loader test port"));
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

function readLoaderPayload(html) {
  const source = html.match(
    /<script id="tesselane-loader-data" type="application\/json">([\s\S]*?)<\/script>/
  )?.[1];

  assert.ok(source, "Loader data script was not generated");
  return JSON.parse(source);
}

test("loads, serializes, and hydrates SSR route data", {
  concurrency: false,
}, async (t) => {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const attack = "</script><script data-loader-attack>bad</script>";
  const root = await createTesselaneProject({
    "src/routes/index.tsx":
      `export default function Home() {\n` +
      `  return <h1>Loader fixture home</h1>;\n` +
      `}\n`,
    "src/routes/reservation.tsx":
      `import { useLoaderData } from "@tesselane/react";\n` +
      `import type { load } from "./reservation.server";\n` +
      `export default function Reservation() {\n` +
      `  const data = useLoaderData<typeof load>();\n` +
      `  return (\n` +
      `    <main>\n` +
      `      <h1>{data.message}</h1>\n` +
      `      <p data-header>{data.header}</p>\n` +
      `      <p data-attack>{data.attack}</p>\n` +
      `      <p data-signal>{String(data.aborted)}</p>\n` +
      `    </main>\n` +
      `  );\n` +
      `}\n`,
    "src/routes/reservation.server.ts":
      `import { defineLoader } from "tesselane/server";\n` +
      `export const render = "server";\n` +
      `const serverOnlySecret = "SERVER_LOADER_SECRET_42";\n` +
      `export const load = defineLoader(async ({ request, url, signal }) => {\n` +
      `  if (request.headers.get("x-force-secret") === "yes") {\n` +
      `    throw new Error(serverOnlySecret);\n` +
      `  }\n` +
      `  await Promise.resolve();\n` +
      `  return {\n` +
      `    message: url.searchParams.get("message") ?? "Reservation",\n` +
      `    header: request.headers.get("x-loader-test") ?? "missing",\n` +
      `    attack: ${JSON.stringify(attack)},\n` +
      `    aborted: signal.aborted,\n` +
      `  };\n` +
      `});\n`,
    "src/routes/posts/[slug].tsx":
      `import { useLoaderData } from "@tesselane/react";\n` +
      `import type { load } from "./[slug].server";\n` +
      `export default function Post() {\n` +
      `  const data = useLoaderData<typeof load>();\n` +
      `  return <h1>Loaded post {data.slug}</h1>;\n` +
      `}\n`,
    "src/routes/posts/[slug].server.ts":
      `import { defineLoader } from "tesselane/server";\n` +
      `export const render = "server";\n` +
      `export const load = defineLoader(async ({ params }) => ({\n` +
      `  slug: params.slug,\n` +
      `}));\n`,
    "src/routes/explode.tsx":
      `export default function Explode() {\n` +
      `  return <h1>Must not render</h1>;\n` +
      `}\n`,
    "src/routes/explode.server.ts":
      `export const render = "server";\n` +
      `export async function load() {\n` +
      `  throw new Error("PRIVATE_LOADER_FAILURE");\n` +
      `}\n`,
    "src/routes/invalid.tsx":
      `export default function Invalid() {\n` +
      `  return <h1>Must not render invalid data</h1>;\n` +
      `}\n`,
    "src/routes/invalid.server.ts":
      `export const render = "server";\n` +
      `export function load() {\n` +
      `  return { createdAt: new Date() };\n` +
      `}\n`,
  }, {
    config:
      `import { defineTesselaneConfig } from "tesselane/config";\n` +
      `import react from "@tesselane/react";\n` +
      `export default defineTesselaneConfig({\n` +
      `  integrations: [react()],\n` +
      `  server: { port: ${devPort}, strictPort: true },\n` +
      `});\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  const assetDirectory = join(root, "dist", "assets");
  const clientSource = (
    await Promise.all(
      (await readdir(assetDirectory))
        .filter((file) => file.endsWith(".js"))
        .map((file) =>
          readFile(join(assetDirectory, file), "utf8")
        )
    )
  ).join("\n");

  assert.doesNotMatch(
    clientSource,
    /SERVER_LOADER_SECRET_42/
  );
  assert.doesNotMatch(
    clientSource,
    /reservation\.server/
  );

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

    const productionOrigin =
      `http://127.0.0.1:${productionPort}`;
    const devOrigin = `http://localhost:${devPort}`;
    const requestPath =
      "/reservation?message=Request%20Loader";
    const headers = {
      accept: "text/html",
      "x-loader-test": "request-header",
    };

    await waitFor(async () => {
      const response = await fetch(
        `${productionOrigin}/`
      );
      return response.ok;
    }, "production Loader server");

    const [productionResponse, devResponse] =
      await Promise.all([
        fetch(`${productionOrigin}${requestPath}`, {
          headers,
        }),
        fetch(`${devOrigin}${requestPath}`, {
          headers,
        }),
      ]);
    const productionHtml =
      await productionResponse.text();
    const devHtml = await devResponse.text();
    const productionData =
      readLoaderPayload(productionHtml);
    const devData = readLoaderPayload(devHtml);

    assert.equal(productionResponse.status, 200);
    assert.equal(devResponse.status, 200);
    assert.deepEqual(devData, productionData);
    assert.deepEqual(productionData, {
      route: "./routes/reservation.tsx",
      data: {
        message: "Request Loader",
        header: "request-header",
        attack,
        aborted: false,
      },
    });
    assert.match(
      productionHtml,
      /<h1>Request Loader<\/h1>/
    );
    assert.match(
      productionHtml,
      /<p data-header="true">request-header<\/p>/
    );
    assert.doesNotMatch(
      productionHtml,
      /<script data-loader-attack>/
    );
    assert.match(
      productionHtml,
      /\\u003c\/script>\\u003cscript data-loader-attack>/
    );

    const changed = await fetch(
      `${productionOrigin}/reservation?message=Second`,
      { headers }
    );

    assert.equal(
      readLoaderPayload(await changed.text()).data.message,
      "Second"
    );

    const dynamic = await fetch(
      `${productionOrigin}/posts/hello%20loader`
    );
    const dynamicHtml = await dynamic.text();

    assert.equal(dynamic.status, 200);
    assert.match(
      dynamicHtml,
      /Loaded post (?:<!-- -->)?hello loader/
    );
    assert.equal(
      readLoaderPayload(dynamicHtml).data.slug,
      "hello loader"
    );

    for (const path of ["/explode", "/invalid"]) {
      const response = await fetch(
        `${productionOrigin}${path}`
      );
      const body = await response.text();

      assert.equal(response.status, 500);
      assert.equal(body, "Internal Server Error");
      assert.doesNotMatch(body, /PRIVATE_LOADER_FAILURE/);
    }

    const devClientEntry = await fetch(
      `${devOrigin}/@id/__x00__virtual:tesselane-react-entry`
    );
    const devClientSource = await devClientEntry.text();

    assert.equal(devClientEntry.status, 200);
    assert.doesNotMatch(
      devClientSource,
      /SERVER_LOADER_SECRET_42/
    );
    assert.doesNotMatch(
      devClientSource,
      /reservation\.server/
    );
  } catch (error) {
    console.error(productionOutput.join(""));
    throw error;
  } finally {
    await dev?.close();
    await stop(production);
  }
});

test("aborts an in-flight Loader safely", async () => {
  const controller = new AbortController();
  let observedAbort = false;
  let rendered = false;
  let markStarted;
  const started = new Promise((resolvePromise) => {
    markStarted = resolvePromise;
  });
  const handler = createRequestHandler({
    routes: {
      "./routes/live.tsx": async () => ({
        default: null,
      }),
    },
    serverModules: {
      "./routes/live.tsx": async () => ({
        load: ({ signal }) =>
          new Promise((_resolve, reject) => {
            markStarted();
            signal.addEventListener("abort", () => {
              observedAbort = true;
              reject(new Error("loader stopped"));
            });
          }),
      }),
    },
    routeExtensions: [".tsx"],
    renderer: {
      async render() {
        rendered = true;
        return { html: "must not render" };
      },
    },
    template:
      "<!doctype html><html><head></head><body>" +
      '<div id="root"></div></body></html>',
    staticPaths: [],
  });
  const pending = handler(new Request(
    "http://tesselane.local/live",
    { signal: controller.signal }
  ));

  await started;
  controller.abort();

  const response = await pending;

  assert.equal(response.status, 499);
  assert.equal(observedAbort, true);
  assert.equal(rendered, false);
});

test("rejects unsafe Loader data shapes", () => {
  const circular = {};
  circular.self = circular;

  for (const value of [
    undefined,
    Number.NaN,
    1n,
    new Date(),
    () => "not data",
    circular,
  ]) {
    assert.throws(
      () => serializeLoaderData(
        "./routes/invalid.tsx",
        value
      ),
      /TESSELANE: Loader data/
    );
  }

  const serialized = serializeLoaderData(
    "./routes/safe.tsx",
    { html: "</script><script>bad</script>&" }
  );

  assert.doesNotMatch(serialized, /<\/script>/);
  assert.doesNotMatch(serialized, /&/);
  assert.deepEqual(JSON.parse(serialized), {
    route: "./routes/safe.tsx",
    data: {
      html: "</script><script>bad</script>&",
    },
  });
});
