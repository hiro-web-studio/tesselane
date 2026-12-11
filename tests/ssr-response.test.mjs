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
        reject(new Error("Cannot allocate a response test port"));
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
    description + " timed out" +
    (
      lastError instanceof Error
        ? ": " + lastError.message
        : ""
    )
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

function getSetCookies(response) {
  assert.equal(
    typeof response.headers.getSetCookie,
    "function",
    "The supported Node.js runtime must expose getSetCookie()"
  );

  return response.headers.getSetCookie();
}

async function readControlledResponse(origin, method = "GET") {
  const response = await fetch(
    origin + "/control?message=Response%20Control",
    {
      method,
      headers: { accept: "text/html" },
    }
  );
  const body = await response.text();

  return {
    status: response.status,
    control: response.headers.get("x-response-control"),
    cacheControl: response.headers.get("cache-control"),
    rendered: response.headers.get("x-tesselane-rendered"),
    cookies: getSetCookies(response),
    body,
  };
}

test("controls SSR responses consistently in dev and production", {
  concurrency: false,
}, async (t) => {
  const devPort = await getFreePort();
  const productionPort = await getFreePort();
  const root = await createTesselaneProject({
    "src/routes/index.tsx": [
      "export default function Home() {",
      "  return <h1>Static response fixture</h1>;",
      "}",
      "",
    ].join("\n"),
    "src/routes/target.tsx": [
      "export default function Target() {",
      "  return <h1>Redirect target</h1>;",
      "}",
      "",
    ].join("\n"),
    "src/routes/control.tsx": [
      "import { useLoaderData } from \"@tesselane/react\";",
      "import type { load } from \"./control.server\";",
      "export const metadata = { title: \"Response control fixture\" };",
      "export default function Control() {",
      "  const data = useLoaderData<typeof load>();",
      "  return <h1>{data.message}</h1>;",
      "}",
      "",
    ].join("\n"),
    "src/routes/control.server.ts": [
      "import { defineLoader } from \"tesselane/server\";",
      "export const render = \"server\";",
      "const serverOnlySecret = \"SERVER_RESPONSE_SECRET_84\";",
      "export const load = defineLoader(async ({ response, url }) => {",
      "  const mode = url.searchParams.get(\"mode\");",
      "  if (mode === \"redirect\") {",
      "    response.cookies.set(\"redirected\", \"yes\");",
      "    response.redirect(\"/target?source=loader\", 307);",
      "  }",
      "  if (mode === \"external\") response.redirect(\"https://example.com/\");",
      "  if (mode === \"protocol-relative\") response.redirect(\"/.//example.com/path?x=1\");",
      "  if (mode === \"injection\") response.headers.set(\"x-injected\", \"safe\\r\\nunsafe\");",
      "  if (mode === \"reserved\") response.headers.set(\"content-length\", \"7\");",
      "  if (mode === \"reserved-redirect\") {",
      "    response.headers.set(\"content-length\", \"7\");",
      "    response.redirect(\"/target\");",
      "  }",
      "  if (mode === \"cookie\") response.cookies.set(\"bad\", \"value\", { sameSite: \"none\" });",
      "  if (mode === \"domain\") response.cookies.set(\"bad\", \"value\", { domain: \"example.com\" });",
      "  if (mode === \"status\") response.setStatus(204);",
      "  if (mode === \"secret\") throw new Error(serverOnlySecret);",
      "  response.setStatus(202);",
      "  response.headers.set(\"x-response-control\", \"active\");",
      "  response.headers.set(\"cache-control\", \"private, no-store\");",
      "  response.cookies.set(\"session\", \"secret value\", {",
      "    maxAge: 60,",
      "  });",
      "  response.cookies.set(\"theme\", \"dark\", {",
      "    httpOnly: false,",
      "    sameSite: \"strict\",",
      "  });",
      "  response.cookies.set(\"__Host-secure\", \"yes\", {",
      "    sameSite: \"none\",",
      "    secure: true,",
      "  });",
      "  response.cookies.delete(\"legacy\");",
      "  return {",
      "    message: url.searchParams.get(\"message\") ?? \"Controlled\",",
      "  };",
      "});",
      "",
    ].join("\n"),
  }, {
    config: [
      "import { defineTesselaneConfig } from \"tesselane/config\";",
      "import react from \"@tesselane/react\";",
      "export default defineTesselaneConfig({",
      "  integrations: [react()],",
      "  server: { port: " + devPort + ", strictPort: true },",
      "});",
      "",
    ].join("\n"),
  });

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

  assert.doesNotMatch(clientSource, /SERVER_RESPONSE_SECRET_84/);
  assert.doesNotMatch(clientSource, /control\.server/);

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

    const productionOrigin =
      "http://127.0.0.1:" + productionPort;
    const devOrigin = "http://localhost:" + devPort;

    await waitFor(async () => {
      const response = await fetch(
        productionOrigin + "/control"
      );
      return response.status === 202;
    }, "production response-control server");

    const [productionResult, devResult] =
      await Promise.all([
        readControlledResponse(productionOrigin),
        readControlledResponse(devOrigin),
      ]);

    const {
      body: productionBody,
      ...productionResponse
    } = productionResult;
    const {
      body: devBody,
      ...devResponse
    } = devResult;

    assert.deepEqual(devResponse, productionResponse);
    assert.equal(productionResult.status, 202);
    assert.equal(productionResult.control, "active");
    assert.equal(
      productionResult.cacheControl,
      "private, no-store"
    );
    assert.equal(productionResult.rendered, "server");
    assert.match(
      productionBody,
      /<title[^>]*>Response control fixture<\/title>/
    );
    assert.match(
      productionBody,
      /<h1>Response Control<\/h1>/
    );
    assert.match(
      productionBody,
      /tesselane-loader-data/
    );
    assert.match(devBody, /<h1>Response Control<\/h1>/);
    assert.match(devBody, /tesselane-loader-data/);
    assert.deepEqual(productionResult.cookies, [
      "session=secret%20value; Path=/; Max-Age=60; HttpOnly; SameSite=Lax",
      "theme=dark; Path=/; SameSite=Strict",
      "__Host-secure=yes; Path=/; HttpOnly; Secure; SameSite=None",
      "legacy=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax",
    ]);

    const [productionHead, devHead] =
      await Promise.all([
        readControlledResponse(productionOrigin, "HEAD"),
        readControlledResponse(devOrigin, "HEAD"),
      ]);

    assert.deepEqual(devHead, productionHead);
    assert.equal(productionHead.status, 202);
    assert.equal(productionHead.body, "");
    assert.equal(productionHead.cookies.length, 4);

    for (const origin of [productionOrigin, devOrigin]) {
      const redirect = await fetch(
        origin + "/control?mode=redirect",
        {
          redirect: "manual",
          headers: { accept: "text/html" },
        }
      );

      assert.equal(redirect.status, 307);
      assert.equal(
        redirect.headers.get("location"),
        "/target?source=loader"
      );
      assert.equal(
        redirect.headers.get("cache-control"),
        "no-store"
      );
      assert.deepEqual(getSetCookies(redirect), [
        "redirected=yes; Path=/; HttpOnly; SameSite=Lax",
      ]);
      assert.equal(await redirect.text(), "");

      const protocolRelative = await fetch(
        origin + "/control?mode=protocol-relative",
        {
          redirect: "manual",
          headers: { accept: "text/html" },
        }
      );
      const protocolRelativeLocation =
        protocolRelative.headers.get("location");

      assert.equal(protocolRelative.status, 302);
      assert.equal(
        protocolRelativeLocation,
        "/.//example.com/path?x=1"
      );
      assert.equal(
        new URL(protocolRelativeLocation, origin).origin,
        origin
      );

      const method = await fetch(origin + "/control", {
        method: "POST",
        headers: { accept: "*/*" },
      });

      assert.equal(method.status, 405);
      assert.equal(method.headers.get("allow"), "GET, HEAD");

      for (const mode of [
        "external",
        "injection",
        "reserved",
        "reserved-redirect",
        "cookie",
        "domain",
        "status",
        "secret",
      ]) {
        const invalid = await fetch(
          origin + "/control?mode=" + mode,
          { headers: { accept: "text/html" } }
        );
        const body = await invalid.text();

        assert.equal(invalid.status, 500, mode);
        assert.equal(body, "Internal Server Error");
        assert.doesNotMatch(body, /SERVER_RESPONSE_SECRET_84/);
        assert.deepEqual(getSetCookies(invalid), []);
      }

      const missing = await fetch(origin + "/missing", {
        headers: { accept: "text/html" },
      });

      assert.equal(missing.status, 404);
      assert.equal(
        missing.headers.get("cache-control"),
        "no-store"
      );
    }
  } catch (error) {
    console.error(output.join(""));
    throw error;
  } finally {
    await dev?.close();
    await stop(production);
  }
});
