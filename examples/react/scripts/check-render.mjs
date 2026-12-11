import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import {
  createServer,
  isRunnableDevEnvironment,
} from "vite";

import react from "@vitejs/plugin-react";
import {
  renderRouteToString,
} from "@tesselane/react/server";

// テストサイトのルート
const root = fileURLToPath(
  new URL("../", import.meta.url)
);

// Viteをサーバー側のTSX読み込みに利用
const vite = await createServer({
  configFile: false,
  root,
  plugins: [react()],

  ssr: {
    external: ["tesselane", "@tesselane/react"],
  },

  server: {
    middlewareMode: true,
  },

  appType: "custom",
});


try {
  const environment = vite.environments.ssr;

  if (!isRunnableDevEnvironment(environment)) {
    throw new Error("SSR environment is not runnable");
  }

  // 今回確認するルートファイル
  const files = [
    "__root.tsx",
    "__not-found.tsx",
    "index.tsx",
    "about.tsx",
    "blog/index.tsx",
    "blog/[slug].tsx",
  ];

  const modules = {};

  // Viteで各TSXファイルを読み込む
  for (const file of files) {
    modules[`./routes/${file}`] =
      await environment.runner.import(
        `/src/routes/${file}`
      );
  }

  // HTML生成を検証
  const tests = [
    ["/", "Hello TESSELANE!", 200],
    ["/about", "About TESSELANE", 200],
    ["/blog/hello-world", "hello-world", 200],
    ["/does-not-exist", "404", 404],
  ];

  for (const [path, expected, expectedStatus] of tests) {
    const result = renderRouteToString(
      modules,
      path
    );

    assert.equal(result.status, expectedStatus);
    assert.ok(
      result.html.includes(expected),
      `Expected content not found: ${path}`
    );

    console.log(`OK ${result.status} ${path}`);
    console.log(result.html.slice(0, 180) + "...\n");
  }

  console.log("TESSELANE server rendering: All tests passed!");
} finally {
  await vite.close();
}
