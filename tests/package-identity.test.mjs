import test from "node:test";
import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  getFrameworkPackageName,
} from "../packages/tesselane/dist/core/package-identity.js";

import {
  tesselaneReactRoutesPlugin,
} from "../packages/react/dist/plugin/index.js";

const packageJsonUrl = new URL(
  "../packages/tesselane/package.json",
  import.meta.url
);

const reactPackageJsonUrl = new URL(
  "../packages/react/package.json",
  import.meta.url
);

const metadata = JSON.parse(
  await readFile(
    packageJsonUrl,
    "utf8"
  )
);

const reactMetadata = JSON.parse(
  await readFile(
    reactPackageJsonUrl,
    "utf8"
  )
);

// ---------------------------------------------
// 1. npmパッケージ名取得テスト
// ---------------------------------------------

test(
  "Framework package name matches package.json",
  () => {
    const name = getFrameworkPackageName();

    assert.equal(
      name,
      metadata.name
    );

    assert.ok(
      name.length > 0
    );
  }
);

// ---------------------------------------------
// 2. Viteの起動コード生成テスト
// ---------------------------------------------

test(
  "Vite entry imports the current package name",
  () => {
    const root = fileURLToPath(
      new URL(
        "../examples/react/",
        import.meta.url
      )
    );

    const plugin = tesselaneReactRoutesPlugin(root);

    assert.equal(
      typeof plugin.load,
      "function"
    );

    const generated = plugin.load(
      "\0virtual:tesselane-react-entry"
    );

    assert.equal(
      typeof generated,
      "string"
    );

    assert.ok(
      generated.includes(
        `from ${JSON.stringify(reactMetadata.name)}`
      )
    );

    assert.match(
      generated,
      /import \* as special\d+ from "\/src\/routes\/__root\.tsx";/
    );
    assert.ok(
      generated.includes(
        `"./routes/about.tsx": () => import("/src/routes/about.tsx")`
      )
    );
    assert.doesNotMatch(
      generated,
      /import \* as route\d+ from "\/src\/routes\/about\.tsx";/
    );
    assert.ok(
      generated.includes(
        "await routeLoaders[initialMatch.file]()"
      )
    );
  }
);
