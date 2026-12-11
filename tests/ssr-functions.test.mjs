import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import {
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  startDevServer,
} from "../packages/tesselane/dist/core/vite.js";
import {
  TESSELANE_FUNCTION_HEADER,
  TesselaneServerFunctionError,
  callServerFunction,
  setServerFunctionRedirectHandler,
} from "../packages/tesselane/dist/router.js";
import {
  TesselaneHttpError,
  createApiRouter,
  createServerFunctionRoutes,
  defineServerFunction,
  runServerFunction,
} from "../packages/tesselane/dist/server/index.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "./helpers/project-fixture.mjs";
import {
  functionFiles,
  functionHomePage,
  functionPages,
  functionSecret,
  functionsConfig,
} from "./helpers/ssr-functions-fixture.mjs";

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

const project = {
  "src/routes/index.tsx": functionHomePage,
  ...functionFiles,
  ...functionPages,
};

async function requestWithOversizedContentLength(origin) {
  const url = new URL("/_tesselane/fn/" + encodeURIComponent("functions/math#echo"), origin);
  const request = httpRequest(url, {
    method: "POST",
    agent: false,
    headers: {
      "content-type": "application/json",
      "content-length": String(1024 * 1024 + 1),
      [TESSELANE_FUNCTION_HEADER]: "1",
    },
  });

  try {
    return await new Promise((resolve, reject) => {
      request.on("error", reject);
      request.setTimeout(5000, () => {
        request.destroy(new Error("Timed out waiting for the oversized request to be rejected"));
      });
      request.once("response", (response) => {
        async function readResponse() {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          return new Response(Buffer.concat(chunks), {
            status: response.statusCode,
            headers: response.headersDistinct
              ? Object.entries(response.headersDistinct).flatMap(
                  ([name, values]) => values.map((value) => [name, value])
                )
              : undefined,
          });
        }
        readResponse().then(resolve, reject);
      });
      // The declared size alone should trigger 413. Sending the full body
      // races with the server closing its end while the client is writing.
      request.flushHeaders();
    });
  } finally {
    request.destroy();
  }
}

test("serves Server Functions identically in dev and production", {
  concurrency: false,
}, async (t) => {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const root = await createTesselaneProject(project, {
    config: functionsConfig(devPort),
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  // --- build output ------------------------------------------------
  const manifest = JSON.parse(
    await readFile(
      join(root, "dist", "server", "manifest.json"),
      "utf8"
    )
  );

  assert.deepEqual(manifest.functions, [
    "functions/counter",
    "functions/internal",
    "functions/math",
    "functions/session",
  ]);

  const clientSource = (
    await Promise.all(
      (await readdir(join(root, "dist", "assets")))
        .filter((file) => file.endsWith(".js"))
        .map((file) =>
          readFile(join(root, "dist", "assets", file), "utf8")
        )
    )
  ).join("\n");

  // The browser gets ids and stubs, never an implementation.
  assert.match(clientSource, /functions\/math#add/);
  assert.match(clientSource, /_tesselane\/fn\//);
  for (const leaked of [
    functionSecret,
    "createHash",
    "node:crypto",
    "Slot taken",
    "defineServerFunction",
    "readJsonBody",
    "helper:",
    "internal-constant",
  ]) {
    assert.ok(
      !clientSource.includes(leaked),
      `client bundle must not contain ${JSON.stringify(leaked)}`
    );
  }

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
        origins.production + "/api/direct"
      );
      return response.status === 200;
    }, "production function server");

    const snapshots = {};

    for (const [name, origin] of Object.entries(origins)) {
      const post = (id, body, init = {}) => fetch(
        origin + "/_tesselane/fn/" + encodeURIComponent(id),
        {
          method: "POST",
          redirect: "manual",
          ...init,
          headers: {
            "content-type": "application/json",
            [TESSELANE_FUNCTION_HEADER]: "1",
            ...init.headers,
          },
          body: body === undefined
            ? undefined
            : typeof body === "string"
              ? body
              : JSON.stringify(body),
        }
      );
      const snapshot = [];
      const record = async (label, response) => {
        const text = await response.text();

        snapshot.push({
          label,
          status: response.status,
          type: response.headers.get("content-type"),
          cache: response.headers.get("cache-control"),
          nosniff: response.headers.get("x-content-type-options"),
          allow: response.headers.get("allow"),
          cookies: response.headers.getSetCookie(),
          body: text,
        });

        return text.length > 0 ? JSON.parse(text) : undefined;
      };

      // --- success, validated input -----------------------------
      let response = await post("functions/math#add", {
        input: { a: 2, b: 3 },
      });
      assert.equal(response.status, 200, name);
      assert.match(
        response.headers.get("content-type"),
        /^application\/json/
      );
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(
        response.headers.get("x-content-type-options"),
        "nosniff"
      );
      let body = await record("add", response);
      assert.equal(body.tesselane, 1);
      assert.equal(body.kind, "ok");
      assert.equal(body.hasData, true);
      assert.equal(body.data.sum, 5);
      assert.match(body.data.digest, /^[0-9a-f]{8}$/);

      // --- no input / no result ----------------------------------
      body = await record(
        "ping",
        await post("functions/math#ping", {})
      );
      assert.equal(body.data, "pong");

      body = await record(
        "nothing",
        await post("functions/math#nothing", {})
      );
      assert.equal(body.hasData, false);
      assert.equal("data" in body, false);

      // --- unvalidated input is passed through as sent ------------
      body = await record(
        "echo",
        await post("functions/math#echo", {
          input: { text: "hello" },
        })
      );
      assert.deepEqual(body.data, { text: "hello" });

      // --- rejected input -----------------------------------------
      response = await post("functions/math#add", {
        input: { a: "x", b: 1 },
      });
      assert.equal(response.status, 400);
      const rejectedText = await response.clone().text();
      assert.deepEqual(JSON.parse(rejectedText), {
        error: { status: 400, message: "Invalid input." },
      });
      assert.doesNotMatch(
        rejectedText,
        new RegExp(functionSecret),
        "validator messages are not echoed"
      );
      await record("bad-input", response);

      response = await post("functions/math#add", {});
      assert.equal(response.status, 400, "missing required input");

      for (const [label, raw] of [
        ["proto", '{"input":{"__proto__":{"x":1},"a":1,"b":2}}'],
        ["constructor", '{"input":{"constructor":1,"a":1,"b":2}}'],
        [
          "deep",
          '{"input":' + "[".repeat(150) + "]".repeat(150) + "}",
        ],
      ]) {
        response = await post("functions/math#echo", raw);
        assert.equal(response.status, 400, label);
      }

      response = await post("functions/math#echo", {
        input: { text: "a" },
        extra: true,
      });
      assert.equal(response.status, 400, "unknown body keys");
      response = await post("functions/math#echo", "[1]");
      assert.equal(response.status, 400, "array body");
      response = await post("functions/math#echo", "{nope");
      assert.equal(response.status, 400, "invalid JSON");
      response = await post("functions/math#echo", "");
      assert.equal(response.status, 400, "empty body");
      await record("invalid-json", response);

      response = await post("functions/math#echo", "x", {
        headers: { "content-type": "text/plain" },
      });
      assert.equal(response.status, 415);

      // --- size limit ---------------------------------------------
      response = await requestWithOversizedContentLength(origin);
      assert.equal(response.status, 413);
      assert.equal(response.headers.get("connection"), "close");
      await record("too-large", response);

      // --- errors: exposed only on purpose -------------------------
      response = await post("functions/math#conflict", {});
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), {
        error: { status: 409, message: "Slot taken" },
      });

      response = await post("functions/math#boom", {});
      const boomText = await response.text();
      assert.equal(response.status, 500);
      assert.deepEqual(JSON.parse(boomText), {
        error: { status: 500, message: "Internal Server Error" },
      });
      assert.doesNotMatch(boomText, new RegExp(functionSecret));
      assert.doesNotMatch(boomText, /at |stack/i);
      snapshot.push({ label: "boom", body: boomText });

      response = await post("functions/math#badResult", {});
      assert.equal(response.status, 500, "non-JSON result");
      assert.doesNotMatch(await response.text(), /Date|JSON-compatible/);

      // --- identifier resolution -----------------------------------
      const misses = [];

      for (const id of [
        "functions/nope#add",
        "functions/math#nope",
        "functions/math#constructor",
        "functions/math#__proto__",
        "functions/math#toString",
        "functions/math",
        "#add",
        "../src/functions/math#add",
        "functions/math#add.call",
        "functions/internal#helper",
        "functions/internal#constant",
        "functions/internal#then",
      ]) {
        response = await post(id, {});
        assert.equal(response.status, 404, id);
        misses.push(await response.text());
      }

      assert.equal(
        new Set(misses).size,
        1,
        "every unresolved id answers identically"
      );
      snapshot.push({ label: "miss", body: misses[0] });

      body = await record(
        "internal-real",
        await post("functions/internal#real", {})
      );
      assert.equal(body.data, "real");

      // --- method and header guards ---------------------------------
      response = await fetch(
        origin + "/_tesselane/fn/" +
          encodeURIComponent("functions/math#ping")
      );
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("allow"), "OPTIONS, POST");
      await record("get-405", response);

      response = await fetch(
        origin + "/_tesselane/fn/" +
          encodeURIComponent("functions/math#ping"),
        { method: "OPTIONS" }
      );
      assert.equal(response.status, 204);
      assert.equal(
        response.headers.get("access-control-allow-origin"),
        null
      );

      response = await post("functions/math#ping", {}, {
        headers: { [TESSELANE_FUNCTION_HEADER]: "0" },
      });
      assert.equal(response.status, 400, "missing function header");
      await record("no-header", response);

      // --- Origin / CSRF ---------------------------------------------
      const bump = (headers) =>
        post("functions/counter#bump", {}, { headers });
      const readCount = async () => (
        await (await post("functions/counter#read", {})).json()
      ).data.count;
      const before = await readCount();

      for (const headers of [
        { origin: "https://evil.example" },
        { origin: "null" },
        { "sec-fetch-site": "cross-site" },
        { "sec-fetch-site": "same-site" },
      ]) {
        response = await bump(headers);
        assert.equal(
          response.status,
          403,
          JSON.stringify(headers)
        );
      }

      assert.equal(
        await readCount(),
        before,
        "rejected cross-origin calls must not run the function"
      );

      response = await bump({
        origin,
        "sec-fetch-site": "same-origin",
      });
      assert.equal(response.status, 200);
      assert.equal(await readCount(), before + 1);

      // --- Cookie and redirect ---------------------------------------
      response = await post("functions/session#login", {
        input: { name: "alice" },
      });
      assert.deepEqual(response.headers.getSetCookie(), [
        "session=alice; Path=/; HttpOnly; SameSite=Lax",
        "theme=dark; Path=/; SameSite=Lax",
      ]);
      body = await record("login", response);
      assert.deepEqual(body.data, { ok: true });

      body = await (await post("functions/session#whoami", {}, {
        headers: { cookie: "session=alice" },
      })).json();
      assert.deepEqual(
        body.data,
        { name: "alice" },
        "the function reads the request cookie"
      );
      body = await (await post("functions/session#whoami", {})).json();
      assert.deepEqual(body.data, { name: null });

      response = await post("functions/session#go", {
        input: { to: "/fnssr" },
      });
      body = await record("go", response);
      assert.deepEqual(body, {
        tesselane: 1,
        kind: "redirect",
        location: "/fnssr",
        status: 303,
      });
      assert.deepEqual(response.headers.getSetCookie(), [
        "went=1; Path=/; HttpOnly; SameSite=Lax",
      ]);

      response = await post("functions/session#go", {
        input: { to: "/.//evil.example/x" },
      });
      assert.equal(
        (await response.json()).location,
        "/.//evil.example/x"
      );

      for (const to of [
        "https://evil.example/",
        "//evil.example/",
      ]) {
        response = await post("functions/session#go", {
          input: { to },
        });
        assert.equal(response.status, 500, to);
        assert.deepEqual(response.headers.getSetCookie(), []);
        assert.doesNotMatch(await response.text(), /evil/);
      }

      // --- server-side calls ------------------------------------------
      response = await fetch(origin + "/api/direct", {
        headers: { cookie: "session=carol" },
      });
      assert.deepEqual(await response.json(), {
        viaRun: { name: "carol" },
        direct: { name: null },
      });

      response = await fetch(origin + "/fnssr", {
        headers: {
          accept: "text/html",
          cookie: "session=bob",
        },
      });
      assert.match(
        await response.text(),
        /data-loader-name[^>]*>bob</,
        "a Loader can run a function with its request context"
      );

      // --- pages and API Routes are unaffected ---------------------------
      response = await fetch(origin + "/_tesselane/other", {
        headers: { accept: "text/html" },
      });
      assert.equal(response.status, 404);

      response = await fetch(origin + "/fnssr", {
        headers: {
          accept: "application/json",
          "x-tesselane-data": "1",
          cookie: "session=bob",
        },
      });
      assert.equal((await response.json()).data.name, "bob");

      snapshots[name] = snapshot;
    }

    assert.deepEqual(
      snapshots.dev,
      snapshots.production,
      "Dev and production must answer function calls identically"
    );

    // The dev server must not hand the browser an implementation either.
    const fnPath = "/src/functions/math.fn.ts";
    const served = await fetch(origins.dev + fnPath, {
      headers: { accept: "*/*" },
    });
    const servedSource = await served.text();

    assert.equal(served.status, 200);
    assert.match(servedSource, /createServerFunctionStub/);
    assert.match(servedSource, /functions\/math#add/);

    // These are the URLs a browser actually requests. (Vite's `?raw`
    // query makes its dev error page quote source lines for every source
    // file, `.server.ts` included; the dev server is for localhost only.)
    for (const url of [
      origins.dev + fnPath + "?t=1",
      origins.dev + fnPath + "?import",
      origins.dev + "/@fs" + join(root, fnPath),
    ]) {
      const response = await fetch(url);
      const text = await response.text();

      assert.equal(response.status, 200, url);
      assert.match(text, /createServerFunctionStub/, url);

      for (const leaked of [
        functionSecret,
        "node:crypto",
        "createHash",
        "Slot taken",
      ]) {
        assert.ok(
          !text.includes(leaked),
          `${url} must not contain ${leaked}`
        );
      }
    }
  } catch (error) {
    console.error(output.join(""));
    throw error;
  } finally {
    await dev?.close();
    await stop(production);
  }
});

test("rejects invalid server function modules and reserved routes", async (t) => {
  const clientPage = (importLine, useLine) => [
    importLine,
    "export default function Home() {",
    `  return <h1>{String(${useLine})}</h1>;`,
    "}",
    "",
  ].join("\n");
  const cases = [
    {
      name: "plain export",
      files: {
        "src/routes/index.tsx": clientPage(
          'import { value } from "../functions/a.fn";',
          "value"
        ),
        "src/functions/a.fn.ts": 'export const value = 1;\n',
      },
      message: /must be initialized with defineServerFunction/,
    },
    {
      name: "default export",
      files: {
        "src/routes/index.tsx": clientPage(
          'import a from "../functions/a.fn";',
          "a"
        ),
        "src/functions/a.fn.ts":
          'import { defineServerFunction } from "tesselane/server";\n' +
          "export default defineServerFunction(async () => 1);\n",
      },
      message: /`export default` is not allowed/,
    },
    {
      name: "function declaration",
      files: {
        "src/routes/index.tsx": clientPage(
          'import { a } from "../functions/a.fn";',
          "a"
        ),
        "src/functions/a.fn.ts":
          "export function a() { return 1; }\n",
      },
      message: /Exports must be `export const name/,
    },
    {
      name: "re-export",
      files: {
        "src/routes/index.tsx": clientPage(
          'import { a } from "../functions/a.fn";',
          "a"
        ),
        "src/functions/a.fn.ts":
          'import { defineServerFunction } from "tesselane/server";\n' +
          "const a = defineServerFunction(async () => 1);\n" +
          "export { a };\n",
      },
      message: /Exports must be `export const name/,
    },
    {
      name: "other call",
      files: {
        "src/routes/index.tsx": clientPage(
          'import { a } from "../functions/a.fn";',
          "a"
        ),
        "src/functions/a.fn.ts":
          'import { defineServerFunction } from "tesselane/server";\n' +
          "const wrap = (f: unknown) => f;\n" +
          "export const a = wrap(defineServerFunction(async () => 1));\n",
      },
      message: /must be initialized with defineServerFunction/,
    },
    {
      name: "reserved page URL",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/_tesselane/thing.tsx":
          "export default () => <h1>x</h1>;\n",
      },
      message: /reserved \/_tesselane URL space/,
    },
    {
      name: "reserved API URL",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/routes/_tesselane/fn/[id].api.ts":
          "export const GET = () => new Response('x');\n",
      },
      message: /reserved \/_tesselane URL space/,
    },
    {
      name: "duplicate module id",
      files: {
        "src/routes/index.tsx": "export default () => <h1>x</h1>;\n",
        "src/functions/a.fn.ts":
          'import { defineServerFunction } from "tesselane/server";\n' +
          "export const a = defineServerFunction(async () => 1);\n",
        "src/functions/a.fn.js":
          'import { defineServerFunction } from "tesselane/server";\n' +
          "export const a = defineServerFunction(async () => 1);\n",
      },
      message: /Server function module conflict/,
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

test("infers Server Function input and output types", async (t) => {
  const root = await createTesselaneProject({}, { config: false });

  t.after(() => removeTesselaneProject(root));

  const write = async (file, content) => {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), content, "utf8");
  };

  await write(
    "tsconfig.json",
    JSON.stringify({
      extends: "tesselane/tsconfigs/strict",
      compilerOptions: { noEmit: true, types: [] },
      include: ["src/**/*.ts"],
    })
  );
  await write(
    "src/functions/typed.fn.ts",
    [
      'import { defineServerFunction } from "tesselane/server";',
      "export const add = defineServerFunction({",
      "  input: (value: unknown) => value as { a: number; b: number },",
      "  handler: async ({ a, b }) => ({ sum: a + b }),",
      "});",
      "export const echo = defineServerFunction(",
      "  async (input: { text: string }) => ({ text: input.text })",
      ");",
      'export const ping = defineServerFunction(async () => "pong");',
      "export const optional = defineServerFunction(",
      "  async (input?: { n: number }) => input?.n ?? 0",
      ");",
      "",
    ].join("\n")
  );
  await write(
    "src/use.ts",
    [
      'import { add, echo, optional, ping } from "./functions/typed.fn";',
      'import type { TesselaneServerFunctionInput, TesselaneServerFunctionOutput } from "tesselane/server";',
      "export async function run() {",
      "  const result = await add({ a: 1, b: 2 });",
      "  const sum: number = result.sum;",
      "  const text: string = (await echo({ text: 'x' })).text;",
      "  const pong: string = await ping();",
      "  const n: number = await optional();",
      "  const m: number = await optional({ n: 1 });",
      "  type AddInput = TesselaneServerFunctionInput<typeof add>;",
      "  type AddOutput = TesselaneServerFunctionOutput<typeof add>;",
      "  const input: AddInput = { a: 1, b: 2 };",
      "  const output: AddOutput = { sum: 3 };",
      "  // @ts-expect-error input must be an object with numbers",
      "  await add({ a: '1', b: 2 });",
      "  // @ts-expect-error a required input cannot be omitted",
      "  await echo();",
      "  // @ts-expect-error unknown input property",
      "  await echo({ text: 'x', extra: 1 });",
      "  // @ts-expect-error the result is typed",
      "  const wrong: string = result.sum;",
      "  // @ts-expect-error a function without input takes none",
      "  await ping({ a: 1 });",
      "  return { sum, text, pong, n, m, input, output, wrong };",
      "}",
      "",
    ].join("\n")
  );

  const typecheck = spawnSync(
    join(
      repositoryRoot,
      "packages",
      "tesselane",
      "node_modules",
      ".bin",
      "tsc"
    ),
    ["-p", "tsconfig.json"],
    { cwd: root, encoding: "utf8" }
  );

  assert.equal(
    typecheck.status,
    0,
    typecheck.stdout + typecheck.stderr
  );
});

test("defines, validates, and runs server functions", async () => {
  const context = {
    request: new Request("http://localhost/x", {
      headers: { cookie: "session=zed" },
    }),
    url: new URL("http://localhost/x"),
    signal: new AbortController().signal,
    response: {
      headers: new Headers(),
      cookies: { set() {}, delete() {} },
      redirect() {
        throw new Error("unused");
      },
    },
  };

  const readCookie = defineServerFunction(
    async (_input, { request }) => request.headers.get("cookie")
  );

  // A direct call has no request, so request cookies are absent.
  assert.equal(await readCookie(), null);
  // runServerFunction passes the caller's context.
  assert.equal(
    await runServerFunction(readCookie, undefined, context),
    "session=zed"
  );

  // Validators: plain function and Standard Schema.
  const plain = defineServerFunction({
    input: (value) => {
      if (typeof value !== "string") throw new Error("secret detail");
      return value.toUpperCase();
    },
    handler: async (value) => value,
  });

  assert.equal(await plain("a"), "A");
  await assert.rejects(plain(1), (error) =>
    error instanceof TesselaneHttpError &&
    error.status === 400 &&
    error.message === "Invalid input."
  );

  const schema = defineServerFunction({
    input: {
      "~standard": {
        validate: (value) =>
          typeof value === "number"
            ? { value: value * 2 }
            : { issues: [{ message: "nope" }] },
      },
    },
    handler: async (value) => value,
  });

  assert.equal(await schema(2), 4);
  await assert.rejects(schema("x"), /Invalid input/);

  // A validator may expose its own message on purpose.
  const exposing = defineServerFunction({
    input: () => {
      throw new TesselaneHttpError(422, "name is required");
    },
    handler: async () => 1,
  });

  await assert.rejects(exposing(), (error) =>
    error.status === 422 && error.message === "name is required"
  );

  assert.throws(
    () => defineServerFunction({}),
    /requires a handler/
  );
  await assert.rejects(
    runServerFunction(() => 1, undefined, context),
    /requires a function created with defineServerFunction/
  );

  // The HTTP route only resolves branded exports of registered modules.
  const routes = createServerFunctionRoutes({
    "fns/a": async () => ({
      real: readCookie,
      plain: () => "not a server function",
      value: 1,
    }),
  });
  const router = createApiRouter(routes);
  const call = async (id) => {
    const request = new Request(
      "http://localhost/_tesselane/fn/" + encodeURIComponent(id),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TESSELANE_FUNCTION_HEADER]: "1",
          cookie: "session=amy",
        },
        body: "{}",
      }
    );
    const match = router.match(
      new URL(request.url).pathname
    );

    assert.ok(match, id);
    return router.handle(request, match);
  };

  assert.equal((await (await call("fns/a#real")).json()).data, "session=amy");
  for (const id of ["fns/a#plain", "fns/a#value", "fns/a#missing", "fns/b#real"]) {
    assert.equal((await call(id)).status, 404, id);
  }
});

test("calls server functions from the browser stub", async () => {
  const json = (body, init = {}) =>
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
      ...init,
    });
  const call = (fetchImplementation, input, signal) =>
    callServerFunction("fns/a#x", input, {
      fetch: fetchImplementation,
      signal,
    });
  const failure = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return error;
    }
  };

  let seen;
  const value = await call(async (url, init) => {
    seen = { url: String(url), init };
    return json({
      tesselane: 1,
      kind: "ok",
      hasData: true,
      data: { n: 1 },
    });
  }, { a: 1 });

  assert.deepEqual(value, { n: 1 });
  assert.equal(
    seen.url,
    "http://localhost/_tesselane/fn/fns%2Fa%23x"
  );
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers[TESSELANE_FUNCTION_HEADER], "1");
  assert.equal(seen.init.credentials, "same-origin");
  assert.equal(seen.init.redirect, "manual");
  assert.equal(seen.init.cache, "no-store");
  assert.equal(seen.init.body, '{"input":{"a":1}}');

  await call(async (_url, init) => {
    seen = init;
    return json({ tesselane: 1, kind: "ok", hasData: false });
  });
  assert.equal(seen.body, "{}");
  assert.equal(
    await call(async () =>
      json({ tesselane: 1, kind: "ok", hasData: false })
    ),
    undefined
  );

  let error = await failure(call(async () => {
    throw new TypeError("Failed to fetch");
  }));
  assert.ok(error instanceof TesselaneServerFunctionError);
  assert.equal(error.code, "network");
  assert.equal(error.status, 0);

  error = await failure(call(async () =>
    json(
      { error: { status: 409, message: "Slot taken" } },
      { status: 409 }
    )
  ));
  assert.equal(error.code, "http");
  assert.equal(error.status, 409);
  assert.equal(error.message, "Slot taken");

  error = await failure(call(async () =>
    new Response("<html></html>", {
      headers: { "content-type": "text/html" },
    })
  ));
  assert.equal(error.code, "protocol");

  error = await failure(call(async () =>
    json({ tesselane: 9, kind: "ok" })
  ));
  assert.equal(error.code, "protocol");

  error = await failure(call(async () =>
    json({
      tesselane: 1,
      kind: "redirect",
      location: "https://evil.example/",
      status: 303,
    })
  ));
  assert.equal(error.code, "protocol", "cross-origin redirects");

  // A redirect hands off to the registered handler and never settles.
  const redirects = [];

  setServerFunctionRedirectHandler((location, status) => {
    redirects.push({ location, status });
  });

  const settled = await Promise.race([
    call(async () =>
      json({
        tesselane: 1,
        kind: "redirect",
        location: "/next?x=1",
        status: 303,
      })
    ).then(() => "settled"),
    new Promise((resolvePromise) =>
      setTimeout(() => resolvePromise("pending"), 100)
    ),
  ]);

  setServerFunctionRedirectHandler(undefined);
  assert.equal(settled, "pending");
  assert.deepEqual(redirects, [
    { location: "/next?x=1", status: 303 },
  ]);

  const controller = new AbortController();
  const aborted = call(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError"))
        );
      }),
    undefined,
    controller.signal
  );

  controller.abort();
  assert.equal((await failure(aborted)).name, "AbortError");
});
