import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { loadTesselaneConfig } from
  "../packages/tesselane/dist/core/config.js";

import {
  createTesselaneProject,
  removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

test("returns an empty config when the file is absent", async (t) => {
  const root = await createTesselaneProject({}, {
    config: false,
  });

  t.after(() => removeTesselaneProject(root));

  assert.deepEqual(
    await loadTesselaneConfig(root),
    {}
  );
});

test("loads a TypeScript config with the React integration", async (t) => {
  const root = await createTesselaneProject({}, {
    config:
      `import { defineTesselaneConfig } from "tesselane/config";\n` +
      `import react from "@tesselane/react";\n` +
      `export default defineTesselaneConfig({\n` +
      `  integrations: [react()],\n` +
      `  site: {\n` +
      `    url: "https://example.com",\n` +
      `    metadata: { title: "Example", htmlLang: "en" },\n` +
      `  },\n` +
      `  server: { port: 4321, strictPort: true },\n` +
      `});\n`,
  });

  t.after(() => removeTesselaneProject(root));

  const config = await loadTesselaneConfig(root, {
    command: "build",
    mode: "production",
  });

  assert.equal(config.integrations?.[0]?.name, "react");
  assert.equal(config.server?.port, 4321);
  assert.equal(config.server?.strictPort, true);
  assert.equal(config.site?.url, "https://example.com");
  assert.equal(config.site?.metadata?.title, "Example");
});

test("rejects invalid config values", async (t) => {
  const root = await createTesselaneProject({}, {
    config: false,
  });

  t.after(() => removeTesselaneProject(root));

  const configFile = join(root, "tesselane.config.ts");

  const invalidConfigs = [
    [
      "integrations",
      `export default { integrations: {} };\n`,
      /integrations must be an array/,
    ],
    [
      "integrations-null",
      `export default { integrations: null };\n`,
      /integrations must be an array/,
    ],
    [
      "integrations-empty",
      `export default { integrations: [] };\n`,
      /No UI integration is configured/,
    ],
    [
      "integration-null",
      `export default { integrations: [null] };\n`,
      /integrations\[0\].*expected an Integration object/,
    ],
    [
      "port",
      `export default { server: { port: 0 } };\n`,
      /server\.port must be an integer between/,
    ],
    [
      "port-upper-bound",
      `export default { server: { port: 65536 } };\n`,
      /server\.port must be an integer between/,
    ],
    [
      "port-fraction",
      `export default { server: { port: 3000.5 } };\n`,
      /server\.port must be an integer between/,
    ],
    [
      "port-string",
      `export default { server: { port: "3000" } };\n`,
      /server\.port must be an integer between/,
    ],
    [
      "strictPort",
      `export default { server: { strictPort: "yes" } };\n`,
      /server\.strictPort must be a boolean/,
    ],
    [
      "server-null",
      `export default { server: null };\n`,
      /server must be an object/,
    ],
    [
      "server-array",
      `export default { server: [] };\n`,
      /server must be an object/,
    ],
    [
      "server-unknown",
      `export default { server: { host: "localhost" } };\n`,
      /Unknown server option "host"/,
    ],
    [
      "top-level-array",
      `export default [];\n`,
      /must default export an object/,
    ],
    [
      "top-level-unknown",
      `export default { integrations: undefined, sever: {} };\n`,
      /Unknown top-level config option "sever"/,
    ],
    [
      "site-null",
      `export default { site: null };\n`,
      /site must be an object/,
    ],
    [
      "site-array",
      `export default { site: [] };\n`,
      /site must be an object/,
    ],
    [
      "site-unknown",
      `export default { site: { baseUrl: "https://example.com" } };\n`,
      /site\.baseUrl is not supported/,
    ],
    [
      "site-url",
      `export default { site: { url: "/relative" } };\n`,
      /site\.url must be an absolute HTTP\(S\) URL/,
    ],
    [
      "site-metadata",
      `export default { site: { metadata: { title: 42 } } };\n`,
      /site\.metadata\.title must be a non-empty string/,
    ],
    [
      "site-metadata-unknown",
      `export default { site: { metadata: { descrption: "typo" } } };\n`,
      /site\.metadata\.descrption is not supported/,
    ],
    [
      "twitter-card",
      `export default { site: { metadata: { twitter: { card: "large" } } } };\n`,
      /twitter\.card must be summary/,
    ],
  ];

  for (const [name, source, pattern] of invalidConfigs) {
    await writeFile(configFile, source, "utf8");

    await assert.rejects(
      loadTesselaneConfig(root, {
        mode: `invalid-${name}`,
      }),
      pattern
    );
  }
});

test("reports config loading failures with the config filename", async (t) => {
  const root = await createTesselaneProject({}, {
    config: false,
  });

  t.after(() => removeTesselaneProject(root));

  await writeFile(
    join(root, "tesselane.config.ts"),
    `throw new Error("config exploded");\n` +
      `export default {};\n`,
    "utf8"
  );

  await assert.rejects(
    loadTesselaneConfig(root),
    (error) => {
      assert.match(
        error.message,
        /TESSELANE: Failed to load tesselane\.config\.ts/
      );
      assert.match(error.message, /config exploded/);
      return true;
    }
  );
});
