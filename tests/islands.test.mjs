import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { checkStaticSite } from "../packages/tesselane/dist/core/check.js";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";
import { islandFiles, publicLabel } from "./helpers/islands-fixture.mjs";

test("builds isolated island entries and only serializes explicitly selected props", async (t) => {
  const root = await createTesselaneProject(islandFiles);
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  const read = path => readFile(join(root, "dist", path, "index.html"), "utf8");
  const mixed = await read("both");
  const manifest = JSON.parse(/id="tesselane-islands"[^>]*>([^<]+)<\/script>/.exec(mixed)[1]);
  assert.equal(manifest.length, 3);
  assert.equal(new Set(manifest.map(item => item.id)).size, 3);
  assert.equal(manifest[0].props.label, publicLabel);
  assert.deepEqual(manifest[2].props.options, [true, null, { step: 1 }]);
  assert.match(mixed, /data-tsl-islands-entry[^>]*src="\/assets\//);
  assert.match(mixed, /util-spacing util-radius/);
  assert.doesNotMatch(mixed, /FIXTURE_LOADER_PRIVATE|tesselane-static-paths|data-tsl-ssg/);
  for (const file of ["plain", "empty"]) assert.doesNotMatch(await read(file), /<script|modulepreload/);
  assert.match(await read("full"), /tesselane-static-paths/);
  const assets = join(root, "dist/assets");
  const scripts = await Promise.all((await readdir(assets)).filter(file => file.endsWith(".js")).map(file => readFile(join(assets, file), "utf8")));
  assert.doesNotMatch(scripts.join(" "), /FIXTURE_LOADER_PRIVATE|UNUSED_ISLAND_CHUNK_PROBE/);
  await inProject(root, checkStaticSite);
  const mixedFile = join(root, "dist/both/index.html");
  await writeFile(mixedFile, mixed.replace('data-tsl-island="tsl-island-2"', 'data-tsl-island="tsl-island-0"'));
  await assert.rejects(inProject(root, checkStaticSite), /duplicate island/);
  await writeFile(mixedFile, mixed.replace(/(<script data-tsl-islands-entry[^>]+src=")[^"]+/, "$1/assets/missing.js"));
  await assert.rejects(inProject(root, checkStaticSite), /Asset not found/);
});

test("rejects invalid props, mismatched registration, nesting and SSR", async (t) => {
  const root = await createTesselaneProject({
    "src/islands/Counter.tsx": "export default () => <p>Counter</p>;",
    "src/islands/Nested.tsx": `import { ExperimentalIsland } from "@tesselane/react/experimental-island";
      import Counter from "./Counter"; export default () => <ExperimentalIsland source="/src/islands/Counter.tsx" component={Counter} props={{}} />;`,
  });
  t.after(() => removeTesselaneProject(root));
  const sidecar = join(root, "src/routes/index.server.ts");
  const route = join(root, "src/routes/index.tsx");
  await writeFile(sidecar, 'export const hydration = "islands";');
  for (const [source, module, props, error] of [
    ["Counter", "Counter", "{action: () => {}}", /Invalid island props/],
    ["Counter", "Counter", "{node: <span/>}", /Invalid island props/],
    ["Counter", "Counter", "cycle", /Invalid island props/],
    ["Counter", "Counter", '{ values: Object.defineProperty([0], "0", { get() { throw new Error("unexpected getter"); } }) }', /Invalid island props/],
    ["Counter", "Nested", "{}", /Unregistered island/],
    ["Nested", "Nested", "{}", /cannot be nested/],
  ]) {
    await writeFile(route, `
      import { ExperimentalIsland } from "@tesselane/react/experimental-island";
      import Component from "../islands/${source}";
      const cycle = {}; cycle.self = cycle;
      export default () => <ExperimentalIsland source="/src/islands/${module}.tsx" component={Component} props={${props}} />;
    `);
    await assert.rejects(inProject(root, buildStaticSite), error);
  }
  await writeFile(sidecar, 'export const hydration = "islands"; export const render = "server";');
  await assert.rejects(inProject(root, buildStaticSite), /requires SSG/);

  await writeFile(sidecar, 'export const hydration = "islands";');
  await writeFile(route, `
    import { ExperimentalIsland } from "@tesselane/react/experimental-island";
    import Counter from "../islands/Counter";
    export default () => <ExperimentalIsland source="/src/islands/Counter.tsx" component={Counter} props={{}} />;
  `);
  await writeFile(join(root, "src/islands/private.server.ts"), 'export const value = "server only";');
  await writeFile(join(root, "src/islands/Counter.tsx"), `
    import { value } from "./private.server";
    export default () => <p>{value}</p>;
  `);
  await assert.rejects(inProject(root, buildStaticSite), /Server-only module/);
});
