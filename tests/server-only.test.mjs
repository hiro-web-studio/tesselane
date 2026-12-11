import test from "node:test";
import assert from "node:assert/strict";

import { fileURLToPath } from "node:url";

import {
  createTesselaneVitePlugin,
} from "../packages/tesselane/dist/core/vite-plugin.js";

const root = fileURLToPath(
  new URL(
    "../examples/react/",
    import.meta.url
  )
);

function createPlugin() {
  return createTesselaneVitePlugin({
    root,
    routeExtensions: [".tsx"],
    virtualEntryId: "virtual:test-entry",
  });
}

// ---------------------------------------------
// 1. クライアント側では.server.tsを禁止
// ---------------------------------------------

test(
  "Server-only modules are rejected in client",
  () => {
    const plugin = createPlugin();

    assert.equal(
      typeof plugin.transform,
      "function"
    );

    assert.throws(
      () => {
        plugin.transform.call(
          {
            environment: {
              name: "client",
            },
          },
          "export const secret = 'test';",
          "/src/routes/secret.server.ts"
        );
      },
      /Server-only module cannot be imported/
    );
  }
);

// ---------------------------------------------
// 2. SSR側では.server.tsを許可
// ---------------------------------------------

test(
  "Server-only modules are allowed in SSR",
  () => {
    const plugin = createPlugin();

    assert.doesNotThrow(() => {
      plugin.transform.call(
        {
          environment: {
            name: "ssr",
          },
        },
        "export const value = 123;",
        "/src/routes/data.server.ts"
      );
    });
  }
);
