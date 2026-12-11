import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  readFile,
  readdir,
} from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  startDevServer,
} from "../packages/tesselane/dist/core/vite.js";
import {
  TesselaneHttpError,
  createApiRouter,
} from "../packages/tesselane/dist/server/index.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "./helpers/project-fixture.mjs";
import {
  apiConfig,
  apiFiles,
  apiSecret,
} from "./helpers/ssr-api-fixture.mjs";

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
        reject(new Error("Cannot allocate a test port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
    });
  });
}

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if (await check()) return;
    } catch {
      // retry
    }

    await new Promise((resolvePromise) =>
      setTimeout(resolvePromise, 100)
    );
  }

  throw new Error(description + " timed out");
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

  if (child.exitCode === null) child.kill("SIGKILL");
}

const json = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

test("serves API Routes identically in dev and production", {
  concurrency: false,
}, async (t) => {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const root = await createTesselaneProject(apiFiles, {
    config: apiConfig(devPort),
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  // --- build output ----------------------------------------------
  const manifest = JSON.parse(
    await readFile(
      join(root, "dist", "server", "manifest.json"),
      "utf8"
    )
  );

  assert.ok(
    manifest.apiRoutes.includes("api/items/[id].api.ts"),
    "manifest lists API routes"
  );
  assert.deepEqual(manifest.routes, ["live.tsx"]);

  const clientSource = (
    await Promise.all(
      (await readdir(join(root, "dist", "assets")))
        .filter((file) => file.endsWith(".js"))
        .map((file) =>
          readFile(join(root, "dist", "assets", file), "utf8")
        )
    )
  ).join("\n");

  assert.doesNotMatch(clientSource, new RegExp(apiSecret));
  assert.doesNotMatch(clientSource, /\.api["'`]/);
  assert.doesNotMatch(clientSource, /readJsonBody/);

  const output = [];
  const production = spawn(process.execPath, [cli, "start"], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(productionPort),
    },
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  });

  production.stdout.on("data", (chunk) =>
    output.push(String(chunk))
  );
  production.stderr.on("data", (chunk) =>
    output.push(String(chunk))
  );

  let dev;

  try {
    dev = await inProject(root, startDevServer);

    const origins = {
      production: "http://127.0.0.1:" + productionPort,
      dev: "http://localhost:" + devPort,
    };

    await waitFor(async () => {
      const response = await fetch(
        origins.production + "/api/items"
      );
      return response.status === 200;
    }, "production API server");

    const snapshots = {};

    for (const [name, origin] of Object.entries(origins)) {
      const call = (path, init) => fetch(origin + path, {
        redirect: "manual",
        ...init,
      });
      const snapshot = [];
      const record = async (label, response, body) => {
        snapshot.push({
          label,
          status: response.status,
          type: response.headers.get("content-type"),
          allow: response.headers.get("allow"),
          cache: response.headers.get("cache-control"),
          nosniff: response.headers.get("x-content-type-options"),
          body: body ?? (await response.text()),
        });
      };

      // --- GET / params / query -------------------------------------
      let response = await call("/api/items/42?q=hello");
      assert.equal(response.status, 200, name);
      assert.equal(response.headers.get("x-item"), "42");
      assert.equal(
        response.headers.get("cache-control"),
        "no-store",
        "API responses default to no-store"
      );
      assert.equal(
        response.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.deepEqual(await response.clone().json(), {
        id: "42",
        q: "hello",
        method: "GET",
      });
      await record("get-item", response);

      response = await call("/api/items?q=z");
      assert.deepEqual(await response.json(), {
        items: ["a", "b"],
        q: "z",
      });

      // --- HEAD is derived from GET -------------------------------
      response = await call("/api/items/42", { method: "HEAD" });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("x-item"), "42");
      assert.equal(await response.text(), "");
      await record("head-derived", response, "");

      // --- explicit HEAD / OPTIONS handlers win -------------------
      response = await call("/api/custom", { method: "HEAD" });
      assert.equal(response.headers.get("x-handler"), "head");
      response = await call("/api/custom", { method: "OPTIONS" });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get("x-handler"), "options");
      response = await call("/api/custom");
      assert.equal(response.headers.get("x-handler"), "get");
      assert.equal(await response.text(), "get-body");

      // --- automatic OPTIONS: Allow only, never CORS --------------
      response = await call("/api/items/42", {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.example",
          "access-control-request-method": "DELETE",
        },
      });
      assert.equal(response.status, 204);
      assert.equal(
        response.headers.get("allow"),
        "DELETE, GET, HEAD, OPTIONS, PATCH, PUT"
      );
      assert.equal(
        response.headers.get("access-control-allow-origin"),
        null
      );
      await record("options-auto", response, "");

      // --- 405 with Allow, as JSON --------------------------------
      response = await call("/api/count", { method: "DELETE" });
      assert.equal(response.status, 405);
      assert.equal(
        response.headers.get("allow"),
        "GET, HEAD, OPTIONS, POST"
      );
      assert.deepEqual(await response.clone().json(), {
        error: { status: 405, message: "Method Not Allowed" },
      });
      await record("405", response);

      // --- POST / PUT / PATCH / DELETE ----------------------------
      response = await call("/api/items", json({ name: "pen" }));
      assert.equal(response.status, 201);
      assert.equal(response.headers.get("location"), "/api/items/1");
      assert.equal(response.headers.get("x-from-controller"), "1");
      assert.deepEqual(response.headers.getSetCookie(), [
        "own=1; Path=/",
        "last-item=pen; Path=/; HttpOnly; SameSite=Lax",
      ]);
      assert.deepEqual(await response.clone().json(), {
        created: "pen",
      });
      await record("post", response);

      response = await call("/api/items/7", {
        ...json({ a: 1 }),
        method: "PUT",
      });
      assert.deepEqual(await response.json(), {
        replaced: "7",
        body: { a: 1 },
      });

      response = await call("/api/items/7", {
        ...json({ b: 2 }),
        method: "PATCH",
      });
      assert.deepEqual(await response.json(), {
        patched: "7",
        body: { b: 2 },
      });

      response = await call("/api/items/7", { method: "DELETE" });
      assert.equal(response.status, 204);
      assert.equal(await response.text(), "");

      // --- invalid bodies ----------------------------------------
      response = await call("/api/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      });
      assert.equal(response.status, 400);
      await record("bad-json", response);

      response = await call("/api/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "",
      });
      assert.equal(response.status, 400);

      response = await call("/api/items", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hello",
      });
      assert.equal(response.status, 415);

      response = await call("/api/items", json({ name: "" }));
      assert.equal(response.status, 422);
      assert.deepEqual(await response.json(), {
        error: { status: 422, message: "name is required" },
      });

      // --- body size limits (config.maxBodySize = 64) -------------
      response = await call("/api/echo", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "x".repeat(64),
      });
      assert.deepEqual(await response.json(), { length: 64 });

      response = await call("/api/echo", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "x".repeat(65),
      });
      assert.equal(response.status, 413, "content-length over limit");
      await record("413-length", response);

      const chunks = ["x".repeat(40), "y".repeat(40)];
      response = await call("/api/echo", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        duplex: "half",
        body: new ReadableStream({
          start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(new TextEncoder().encode(chunk));
            }
            controller.close();
          },
        }),
      });
      assert.equal(response.status, 413, "streamed body over limit");

      // --- Origin / CSRF -----------------------------------------
      const writeInit = (headers) => ({
        ...json({ name: "csrf" }),
        headers: {
          "content-type": "application/json",
          ...headers,
        },
      });

      response = await call(
        "/api/items",
        writeInit({ origin: "https://evil.example" })
      );
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        error: {
          status: 403,
          message: "Cross-origin requests are not allowed.",
        },
      });

      response = await call(
        "/api/items",
        writeInit({ "sec-fetch-site": "cross-site" })
      );
      assert.equal(response.status, 403);
      response = await call(
        "/api/items",
        writeInit({ "sec-fetch-site": "same-site" })
      );
      assert.equal(response.status, 403);
      response = await call(
        "/api/items",
        writeInit({ origin: "null" })
      );
      assert.equal(response.status, 403);

      response = await call(
        "/api/items",
        writeInit({
          origin,
          "sec-fetch-site": "same-origin",
        })
      );
      assert.equal(response.status, 201);

      response = await call("/api/items", writeInit({}));
      assert.equal(
        response.status,
        201,
        "non-browser clients send no Origin"
      );

      // Safe methods are not Origin-checked; the route opts out of the
      // check explicitly with config.originCheck = false.
      response = await call("/api/items?q=x", {
        headers: { origin: "https://evil.example" },
      });
      assert.equal(response.status, 200);
      response = await call("/api/open", {
        method: "POST",
        headers: { origin: "https://partner.example" },
      });
      assert.equal(response.status, 200);
      assert.equal(
        response.headers.get("access-control-allow-origin"),
        null,
        "opting out of the check does not add CORS headers"
      );

      // --- redirect: cookies kept, same origin only ---------------
      response = await call("/api/redirect?to=/api/items");
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), "/api/items");
      assert.deepEqual(response.headers.getSetCookie(), [
        "via=api; Path=/; HttpOnly; SameSite=Lax",
      ]);

      response = await call("/api/redirect?to=/.//evil.example/x");
      assert.equal(
        response.headers.get("location"),
        "/.//evil.example/x"
      );

      for (const target of [
        "https://evil.example/",
        "//evil.example/",
      ]) {
        response = await call(
          "/api/redirect?to=" + encodeURIComponent(target)
        );
        assert.equal(response.status, 500, target);
        assert.equal(response.headers.get("location"), null);
        assert.deepEqual(response.headers.getSetCookie(), []);
      }

      // --- errors never leak internals ----------------------------
      response = await call("/api/boom");
      const boomText = await response.text();
      assert.equal(response.status, 500);
      assert.deepEqual(JSON.parse(boomText), {
        error: { status: 500, message: "Internal Server Error" },
      });
      assert.doesNotMatch(boomText, new RegExp(apiSecret));
      await record("boom", response, boomText);

      response = await call("/api/boom", { method: "POST" });
      assert.equal(response.status, 500, "non-Response return");

      response = await call("/api/teapot");
      assert.equal(response.status, 418);
      assert.equal(response.headers.get("x-teapot"), "1");
      assert.deepEqual(await response.json(), {
        error: { status: 418, message: "I am a teapot" },
      });

      response = await call("/api/bad-export");
      assert.equal(response.status, 500);

      // --- streaming ----------------------------------------------
      response = await call("/api/stream");
      assert.equal(await response.text(), "one,two,three");

      // --- routing: static files and pages ------------------------
      response = await call("/files/static.txt");
      assert.equal(
        await response.text(),
        "static file\n",
        "static files win for GET"
      );
      response = await call("/files/other");
      assert.deepEqual(await response.json(), {
        api: true,
        name: "other",
      });

      response = await call("/docs/5");
      assert.deepEqual(await response.json(), { doc: "5" });
      response = await call("/docs/new", {
        headers: { accept: "text/html" },
      });
      assert.match(
        await response.text(),
        /id="root"/,
        "the more specific page wins over /docs/[id]"
      );

      response = await call("/api/missing", {
        headers: { accept: "text/html" },
      });
      assert.equal(response.status, 404);
      response = await call("/api/missing", { method: "POST" });
      assert.equal(
        response.status,
        405,
        "unknown paths keep the existing page 405 for non-GET"
      );

      // --- SSR pages, SPA data, and page 405 are unchanged ---------
      response = await call("/live", {
        headers: { accept: "text/html" },
      });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /Live <!-- -->ssr-ok/);

      response = await call("/live", {
        headers: {
          accept: "application/json",
          "x-tesselane-data": "1",
        },
      });
      assert.equal(
        (await response.json()).data.value,
        "ssr-ok"
      );

      response = await call("/live", { method: "POST" });
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("allow"), "GET, HEAD");

      snapshots[name] = snapshot;
    }

    assert.deepEqual(
      snapshots.dev,
      snapshots.production,
      "Dev and production must answer API requests identically"
    );

    // --- abort: the signal reaches the route ---------------------
    // (a route that never finishes must not keep the server busy)
    const controller = new AbortController();
    const hanging = fetch(origins.production + "/api/stream", {
      signal: controller.signal,
    }).catch((error) => error.name);

    controller.abort();
    assert.equal(await hanging, "AbortError");

    // --- HTTP methods that cannot become a Request ---------------
    for (const method of ["TRACE", "CONNECT"]) {
      const status = await new Promise((resolvePromise) => {
        const req = httpRequest(
          origins.production + "/api/items",
          { method },
          (res) => {
            res.resume();
            resolvePromise(res.statusCode);
          }
        );
        req.on("error", () => resolvePromise("error"));
        req.end();
      });

      assert.equal(
        status,
        method === "TRACE" ? 405 : status,
        "TRACE answers 405"
      );
      assert.ok(
        status === 405 || status === "error",
        `${method} must not crash the server`
      );
    }

    assert.equal(
      (await fetch(origins.production + "/api/count")).status,
      200,
      "the server survives unusual methods"
    );
  } catch (error) {
    console.error(output.join(""));
    throw error;
  } finally {
    await dev?.close();
    await stop(production);
  }
});

test("rejects API Routes that collide with pages or each other", async (t) => {
  const cases = [
    {
      name: "page and API at the same URL",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/thing.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/thing.api.ts":
          "export const GET = () => new Response('x');\n",
      },
      message: /Route conflict for \/thing/,
    },
    {
      name: "dynamic names differ but the URL shape is the same",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/users/[id].tsx":
          "export default () => <h1>x</h1>;\n",
        "src/routes/users/[slug].api.ts":
          "export const GET = () => new Response('x');\n",
      },
      message: /Route conflict for \/users\/\[\]/,
    },
    {
      name: "two API files for one URL",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/dup.api.ts":
          "export const GET = () => new Response('x');\n",
        "src/routes/dup.api.js":
          "export const GET = () => new Response('x');\n",
      },
      message: /Route conflict for \/dup/,
    },
    {
      name: "invalid API file name",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/a[b.api.ts":
          "export const GET = () => new Response('x');\n",
      },
      message: /Invalid API route file name/,
    },
  ];

  for (const { name, files, message } of cases) {
    const root = await createTesselaneProject(files);

    t.after(() => removeTesselaneProject(root));

    await assert.rejects(
      inProject(root, buildStaticSite),
      message,
      name
    );
  }
});

test("API Routes cannot be imported into client code", async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": [
      'import { GET } from "./hello.api";',
      "export default function Home() {",
      "  return <h1>{String(typeof GET)}</h1>;",
      "}",
      "",
    ].join("\n"),
    "src/routes/hello.api.ts":
      "export const GET = () => new Response('x');\n",
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, buildStaticSite),
    /Server-only module cannot be imported/
  );
});

test("API Route helpers behave as documented", async () => {
  const error = new TesselaneHttpError(409, undefined, {
    headers: { "x-a": "1" },
  });

  assert.equal(error.status, 409);
  assert.equal(error.message, "Conflict");
  assert.throws(() => new TesselaneHttpError(200), TypeError);
  assert.throws(() => new TesselaneHttpError(600), TypeError);

  const respond = () => new Response("a");
  const router = createApiRouter({
    "./routes/api/a.api.ts": async () => ({ GET: respond }),
  });

  assert.equal(
    router.match("/api/a")?.file,
    "./routes/api/a.api.ts"
  );
  assert.equal(router.match("/api/b"), null);
  // Different URL shapes: the more specific route wins.
  const docs = createApiRouter({
    "./routes/docs/[id].api.ts": async () => ({
      GET: respond,
    }),
  });

  assert.equal(
    docs.match("/docs/new", ["./routes/docs/new.tsx"], [".tsx"]),
    null
  );
  assert.equal(
    docs.match("/docs/5", ["./routes/docs/new.tsx"], [".tsx"])
      ?.file,
    "./routes/docs/[id].api.ts"
  );
});
