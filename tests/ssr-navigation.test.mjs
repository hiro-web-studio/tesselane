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
  TESSELANE_DATA_HEADER,
  TesselaneRouteDataError,
  fetchTesselaneRouteData,
  parseTesselaneRouteDataEnvelope,
} from "../packages/tesselane/dist/router.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
  repositoryRoot,
} from "./helpers/project-fixture.mjs";
import {
  navigationConfig,
  navigationFiles,
  navigationSecret,
} from "./helpers/ssr-navigation-fixture.mjs";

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

function dataRequest(origin, path, init = {}) {
  return fetch(origin + path, {
    redirect: "manual",
    ...init,
    headers: {
      accept: "application/json",
      [TESSELANE_DATA_HEADER]: "1",
      ...init.headers,
    },
  });
}

test("serves route data for SSR SPA navigation in dev and production", {
  concurrency: false,
}, async (t) => {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const root = await createTesselaneProject(
    navigationFiles,
    { config: navigationConfig(devPort) }
  );

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  const clientSource = (
    await Promise.all(
      (await readdir(join(root, "dist", "assets")))
        .filter((file) => file.endsWith(".js"))
        .map((file) =>
          readFile(join(root, "dist", "assets", file), "utf8")
        )
    )
  ).join("\n");

  assert.doesNotMatch(clientSource, new RegExp(navigationSecret));
  assert.doesNotMatch(clientSource, /\.server["'`]/);

  // SSR documents carry the server route manifest; static ones do not.
  const staticHome = await readFile(
    join(root, "dist", "index.html"),
    "utf8"
  );

  assert.doesNotMatch(staticHome, /tesselane-server-routes/);

  const output = [];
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
      const response = await fetch(origins.production + "/nav/1");
      return response.status === 200;
    }, "production navigation server");

    const normalized = {};

    for (const [name, origin] of Object.entries(origins)) {
      // --- page envelope -------------------------------------
      const page = await dataRequest(origin, "/nav/7?q=a");
      const pageBody = await page.json();

      assert.equal(page.status, 200, name);
      assert.match(
        page.headers.get("content-type"),
        /^application\/json/
      );
      assert.equal(page.headers.get("cache-control"), "no-store");
      assert.match(page.headers.get("vary"), /x-tesselane-data/);
      assert.equal(page.headers.get("x-tesselane-rendered"), "data");
      assert.equal(
        page.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.equal(page.headers.get("x-nav-id"), "7");
      assert.deepEqual(page.headers.getSetCookie(), [
        "visited=1; Path=/; HttpOnly; SameSite=Lax",
        "last-id=7; Path=/; HttpOnly; SameSite=Lax",
      ]);
      assert.equal(pageBody.tesselane, 1);
      assert.equal(pageBody.kind, "page");
      assert.equal(pageBody.route, "./routes/nav/[id].tsx");
      assert.equal(pageBody.status, 200);
      assert.equal(pageBody.hasData, true);
      assert.equal(pageBody.data.id, "7");
      assert.equal(pageBody.data.q, "a");
      assert.equal(typeof pageBody.data.run, "number");
      assert.deepEqual(
        Object.keys(pageBody.data).sort(),
        ["hasNavCookie", "id", "q", "run"],
        "Loader data must contain only what the Loader returns"
      );

      // Each request re-runs the Loader.
      const again = await (await dataRequest(
        origin,
        "/nav/7?q=a"
      )).json();

      assert.equal(again.data.run, pageBody.data.run + 1);

      // --- direct URL access still returns SSR HTML ----------
      const html = await fetch(origin + "/nav/7?q=a", {
        headers: { accept: "text/html" },
      });
      const htmlBody = await html.text();

      assert.equal(html.headers.get("x-tesselane-rendered"), "server");
      assert.match(html.headers.get("content-type"), /text\/html/);
      assert.match(html.headers.get("vary"), /x-tesselane-data/);
      assert.match(htmlBody, /data-tsl-ssr="true"/);
      assert.match(htmlBody, /id="tesselane-server-routes"/);
      assert.match(htmlBody, /<title[^>]*>Item 7<\/title>/);

      // --- redirect envelope keeps cookies and headers -------
      const redirect = await dataRequest(origin, "/go?to=/nav/9");
      const redirectBody = await redirect.json();

      assert.equal(redirect.status, 200);
      assert.deepEqual(redirectBody, {
        tesselane: 1,
        kind: "redirect",
        location: "/nav/9",
        status: 303,
      });
      assert.equal(redirect.headers.get("x-nav-go"), "1");
      assert.deepEqual(redirect.headers.getSetCookie(), [
        "nav-go=1; Path=/; HttpOnly; SameSite=Lax",
      ]);

      const htmlRedirect = await fetch(origin + "/go?to=/nav/9", {
        redirect: "manual",
        headers: { accept: "text/html" },
      });

      assert.equal(htmlRedirect.status, 303);
      assert.equal(htmlRedirect.headers.get("location"), "/nav/9");

      // --- redirect safety is unchanged ----------------------
      for (const target of [
        "https://example.com/",
        "//example.com/",
      ]) {
        const external = await dataRequest(
          origin,
          "/go?to=" + encodeURIComponent(target)
        );
        const externalBody = await external.json();

        assert.equal(external.status, 500, target);
        assert.deepEqual(externalBody, {
          tesselane: 1,
          kind: "error",
        });
        assert.deepEqual(external.headers.getSetCookie(), []);
      }

      const sneaky = await (await dataRequest(
        origin,
        "/go?to=" + encodeURIComponent("/.//example.com/")
      )).json();

      assert.equal(sneaky.location, "/.//example.com/");

      // --- Loader failure is generic JSON --------------------
      const failure = await dataRequest(origin, "/boom");
      const failureText = await failure.text();

      assert.equal(failure.status, 500);
      assert.deepEqual(JSON.parse(failureText), {
        tesselane: 1,
        kind: "error",
      });
      assert.doesNotMatch(failureText, new RegExp(navigationSecret));
      assert.equal(failure.headers.get("cache-control"), "no-store");

      // --- unknown route -------------------------------------
      const missing = await dataRequest(origin, "/nope");

      assert.equal(missing.status, 404);
      assert.deepEqual(await missing.json(), {
        tesselane: 1,
        kind: "not-found",
      });

      // --- guards --------------------------------------------
      const crossSite = await dataRequest(origin, "/nav/1", {
        headers: { "sec-fetch-site": "cross-site" },
      });

      assert.equal(crossSite.status, 403);
      assert.equal(crossSite.headers.get("cache-control"), "no-store");

      const sameOrigin = await dataRequest(origin, "/nav/1", {
        headers: { "sec-fetch-site": "same-origin" },
      });

      assert.equal(sameOrigin.status, 200);

      const post = await dataRequest(origin, "/nav/1", {
        method: "POST",
      });

      assert.equal(post.status, 405);

      const head = await dataRequest(origin, "/nav/1", {
        method: "HEAD",
      });

      assert.equal(head.status, 200);
      assert.equal(await head.text(), "");

      // Without the header an unrelated Accept never yields JSON.
      const jsonAccept = await fetch(origin + "/nav/1", {
        headers: { accept: "application/json" },
      });

      assert.doesNotMatch(
        jsonAccept.headers.get("content-type") ?? "",
        /json/
      );

      normalized[name] = {
        status: page.status,
        headers: [
          "cache-control",
          "content-type",
          "vary",
          "x-tesselane-rendered",
          "x-nav-id",
        ].map((header) => page.headers.get(header)),
        cookies: page.headers.getSetCookie(),
        body: { ...pageBody, data: { ...pageBody.data, run: 0 } },
      };
    }

    assert.deepEqual(
      normalized.dev,
      normalized.production,
      "Dev and production must serve the same route data"
    );
  } catch (error) {
    console.error(output.join(""));
    throw error;
  } finally {
    await dev?.close();
    await stop(production);
  }
});

test("parses and validates route data envelopes", () => {
  const url = new URL("http://localhost/nav/1");
  const parse = (value, status = 200) =>
    parseTesselaneRouteDataEnvelope(value, url, status);

  assert.deepEqual(
    parse({
      tesselane: 1,
      kind: "page",
      route: "./routes/a.tsx",
      status: 200,
      hasData: true,
      data: { ok: true },
    }),
    {
      kind: "page",
      route: "./routes/a.tsx",
      status: 200,
      hasData: true,
      data: { ok: true },
    }
  );
  assert.deepEqual(
    parse({
      tesselane: 1,
      kind: "page",
      route: "./routes/a.tsx",
      status: 202,
      hasData: false,
    }),
    {
      kind: "page",
      route: "./routes/a.tsx",
      status: 202,
      hasData: false,
    }
  );
  assert.deepEqual(
    parse({
      tesselane: 1,
      kind: "redirect",
      location: "/next?x=1#h",
      status: 303,
    }),
    { kind: "redirect", location: "/next?x=1#h", status: 303 }
  );
  assert.deepEqual(parse({ tesselane: 1, kind: "not-found" }), {
    kind: "not-found",
  });

  for (const invalid of [
    null,
    [],
    "page",
    { tesselane: 2, kind: "page" },
    { tesselane: 1 },
    { tesselane: 1, kind: "other" },
    { tesselane: 1, kind: "page", route: 1 },
    {
      tesselane: 1,
      kind: "page",
      route: "./a.tsx",
      status: 200,
      hasData: true,
    },
    { tesselane: 1, kind: "redirect", location: 1, status: 302 },
    {
      tesselane: 1,
      kind: "redirect",
      location: "https://example.com/",
      status: 302,
    },
    {
      tesselane: 1,
      kind: "redirect",
      location: "//example.com/x",
      status: 302,
    },
  ]) {
    assert.throws(
      () => parse(invalid),
      (error) =>
        error instanceof TesselaneRouteDataError &&
        error.reason === "protocol",
      JSON.stringify(invalid)
    );
  }

  assert.throws(
    () => parse({ tesselane: 1, kind: "error" }, 500),
    (error) =>
      error instanceof TesselaneRouteDataError &&
      error.reason === "server" &&
      error.status === 500
  );
});

test("classifies route data fetch failures", async () => {
  const json = (body, init = {}) =>
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
      ...init,
    });
  const run = (fetchImplementation, signal) =>
    fetchTesselaneRouteData("http://localhost/nav/1", {
      fetch: fetchImplementation,
      signal,
    });
  const reason = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return error instanceof TesselaneRouteDataError
        ? error.reason
        : error.name;
    }

    return "none";
  };

  let request;
  const result = await run(async (input, init) => {
    request = { input: String(input), init };
    return json({
      tesselane: 1,
      kind: "page",
      route: "./routes/a.tsx",
      status: 200,
      hasData: false,
    });
  });

  assert.equal(result.kind, "page");
  assert.equal(request.input, "http://localhost/nav/1");
  assert.equal(request.init.headers[TESSELANE_DATA_HEADER], "1");
  assert.equal(request.init.cache, "no-store");
  assert.equal(request.init.redirect, "manual");
  assert.equal(request.init.credentials, "same-origin");

  assert.equal(
    await reason(run(async () => {
      throw new TypeError("Failed to fetch");
    })),
    "network"
  );
  assert.equal(
    await reason(run(async () =>
      new Response("<html>Bad Gateway</html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      })
    )),
    "server"
  );
  assert.equal(
    await reason(run(async () =>
      new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      })
    )),
    "protocol"
  );
  assert.equal(
    await reason(run(async () =>
      new Response("{", {
        headers: { "content-type": "application/json" },
      })
    )),
    "protocol"
  );
  assert.equal(
    await reason(run(async () =>
      json({ tesselane: 1, kind: "error" }, { status: 500 })
    )),
    "server"
  );

  const controller = new AbortController();
  const aborted = run(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError"))
        );
      }),
    controller.signal
  );

  controller.abort();

  assert.equal(await reason(aborted), "AbortError");
});
