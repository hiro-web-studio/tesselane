import test from "node:test";
import assert from "node:assert/strict";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  checkProject,
} from "../packages/tesselane/dist/core/project-check.js";
import {
  startDevServer,
} from "../packages/tesselane/dist/core/vite.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

test("dev, build, and check reject the same invalid config", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx":
      `export default function Home() {\n` +
      `  return <h1>Config test</h1>;\n` +
      `}\n`,
  }, {
    config:
      `import react from "@tesselane/react";\n` +
      `export default {\n` +
      `  integrations: [react()],\n` +
      `  server: null,\n` +
      `};\n`,
  });

  t.after(() => removeTesselaneProject(root));

  for (const command of [
    startDevServer,
    buildStaticSite,
    checkProject,
  ]) {
    await assert.rejects(
      inProject(root, command),
      /server must be an object/
    );
  }
});

test("check requires a valid UI integration like dev and build", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx":
      `export default function Home() {\n` +
      `  return <h1>Config test</h1>;\n` +
      `}\n`,
  }, {
    config: `export default {};\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, checkProject),
    /No UI integration is configured/
  );
});
