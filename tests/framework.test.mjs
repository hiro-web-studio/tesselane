import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { createElement } from "react";

import {
  TesselaneRouter,
  Link,
  useParams,
} from "@tesselane/react";

import react from "@tesselane/react";

import { defineTesselaneConfig } from "tesselane/config";

import {
  renderRouteToString,
} from "@tesselane/react/server";

// ---------------------------------------------
// テスト用Reactコンポーネント
// ---------------------------------------------

function RootLayout({ children }) {
  return createElement(
    "main",
    { "data-test": "root-layout" },
    children
  );
}

function Home() {
  return createElement(
    "h1",
    null,
    "TESSELANE Home Test"
  );
}

function About() {
  return createElement(
    "h1",
    null,
    "TESSELANE About Test"
  );
}

function BlogPost() {
  const { slug } = useParams();

  return createElement(
    "h1",
    null,
    `Slug: ${slug}`
  );
}

function NotFound() {
  return createElement(
    "h1",
    null,
    "TESSELANE Custom 404"
  );
}

// ---------------------------------------------
// テスト用ルート定義
// ---------------------------------------------

const modules = {
  "./routes/__root.tsx": {
    default: RootLayout,
  },

  "./routes/index.tsx": {
    default: Home,
  },

  "./routes/about.tsx": {
    default: About,
  },

  "./routes/blog/[slug].tsx": {
    default: BlogPost,
  },

  "./routes/__not-found.tsx": {
    default: NotFound,
  },
};

// ---------------------------------------------
// 1. 公開APIの確認
// ---------------------------------------------

test("TESSELANE public APIs are available", () => {
  assert.equal(typeof TesselaneRouter, "function");
  assert.equal(typeof Link, "function");
  assert.equal(typeof useParams, "function");
  assert.equal(typeof defineTesselaneConfig, "function");
  assert.equal(
    typeof renderRouteToString,
    "function"
  );
});

// ---------------------------------------------
// 2. 設定APIの確認
// ---------------------------------------------

test("defineTesselaneConfig accepts configuration", () => {
  const config = defineTesselaneConfig({
    integrations: [react()],
    server: {
      port: 3100,
      strictPort: true,
    },
  });

  assert.equal(config.server.port, 3100);
  assert.equal(config.server.strictPort, true);
  assert.equal(config.integrations.length, 1);
});

// ---------------------------------------------
// 3. トップページのSSG描画
// ---------------------------------------------

test("renders the home page", () => {
  const result = renderRouteToString(
    modules,
    "/"
  );

  assert.equal(result.status, 200);
  assert.match(
    result.html,
    /TESSELANE Home Test/
  );
  assert.match(
    result.html,
    /data-test="root-layout"/
  );
});

// ---------------------------------------------
// 4. 固定ページのSSG描画
// ---------------------------------------------

test("renders a static route", () => {
  const result = renderRouteToString(
    modules,
    "/about"
  );

  assert.equal(result.status, 200);
  assert.match(
    result.html,
    /TESSELANE About Test/
  );
});

// ---------------------------------------------
// 5. 動的ルートとパラメータ
// ---------------------------------------------

test("renders a dynamic route with params", () => {
  const result = renderRouteToString(
    modules,
    "/blog/hello-world"
  );

  assert.equal(result.status, 200);
  assert.match(result.html, /Slug:/);
  assert.match(result.html, /hello-world/);
});

// ---------------------------------------------
// 6. 存在しないページ
// ---------------------------------------------

test("returns custom 404 for unknown route", () => {
  const result = renderRouteToString(
    modules,
    "/does-not-exist"
  );

  assert.equal(result.status, 404);
  assert.match(
    result.html,
    /TESSELANE Custom 404/
  );
});

// ---------------------------------------------
// 7. 強制404描画
// ---------------------------------------------

test("supports forced 404 rendering", () => {
  const result = renderRouteToString(
    modules,
    "/",
    { forceNotFound: true }
  );

  assert.equal(result.status, 404);
  assert.match(
    result.html,
    /TESSELANE Custom 404/
  );
});

// ---------------------------------------------
// 8. npmパッケージの基本設定
// ---------------------------------------------

test("package metadata is ready for packing", async () => {
  const packageJson = JSON.parse(
    await readFile(
      new URL(
        "../packages/tesselane/package.json",
        import.meta.url
      ),
      "utf8"
    )
  );

  assert.equal(packageJson.type, "module");

  assert.equal(
    packageJson.bin.tesselane,
    "./dist/cli/index.js"
  );

  assert.ok(
    packageJson.files.includes("dist")
  );

  assert.ok(packageJson.dependencies.typescript);
  assert.equal(packageJson.peerDependencies, undefined);

  assert.equal(packageJson.name, "tesselane");
  assert.match(packageJson.version, /^\d+\.\d+\.\d+$/);
  assert.notEqual(packageJson.private, true);
  assert.equal(packageJson.license, "MIT");
  assert.deepEqual(packageJson.publishConfig, {
    access: "public",
    registry: "https://registry.npmjs.org/",
  });
});
