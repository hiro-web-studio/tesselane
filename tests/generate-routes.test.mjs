import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  access,
  readdir,
  readFile,
} from "node:fs/promises";
import { join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  checkStaticSite,
} from "../packages/tesselane/dist/core/check.js";
import {
  generateRoutes,
} from "../packages/tesselane/dist/cli/generate-routes.js";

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

test("generates multiple React route files", async (t) => {
  const root = await createTesselaneProject();

  t.after(() => removeTesselaneProject(root));

  const generated = await generateRoutes(
    ["about", "overview", "contact"],
    { root }
  );

  assert.deepEqual(generated, [
    "src/routes/about.tsx",
    "src/routes/overview.tsx",
    "src/routes/contact.tsx",
  ]);

  assert.equal(
    await readFile(
      join(root, "src", "routes", "about.tsx"),
      "utf8"
    ),
    `export default function About() {\n` +
      `  return (\n` +
      `    <>\n` +
      `      <h1>About</h1>\n` +
      `    </>\n` +
      `  );\n` +
      `}\n`
  );
});

test("creates PascalCase component names", async (t) => {
  const root = await createTesselaneProject();

  t.after(() => removeTesselaneProject(root));

  await generateRoutes(
    ["index", "about-us", "release_2"],
    { root }
  );

  assert.match(
    await readFile(
      join(root, "src", "routes", "index.tsx"),
      "utf8"
    ),
    /function Index\(\)/
  );
  assert.match(
    await readFile(
      join(root, "src", "routes", "about-us.tsx"),
      "utf8"
    ),
    /function AboutUs\(\)/
  );
  assert.match(
    await readFile(
      join(root, "src", "routes", "release_2.tsx"),
      "utf8"
    ),
    /function Release2\(\)/
  );
});

test("rejects invalid and duplicate route names before writing", async (t) => {
  const invalidNames = [
    "../escape",
    "nested/page",
    "nested\\page",
    "about.tsx",
    "[slug]",
    "About",
    "con",
  ];

  for (const invalid of invalidNames) {
    const root = await createTesselaneProject();
    t.after(() => removeTesselaneProject(root));

    await assert.rejects(
      generateRoutes(["safe", invalid], { root }),
      /Invalid route name/
    );

    assert.deepEqual(
      await readdir(join(root, "src", "routes")),
      []
    );
  }

  const duplicateRoot = await createTesselaneProject();
  t.after(() => removeTesselaneProject(duplicateRoot));

  await assert.rejects(
    generateRoutes(
      ["about", "about"],
      { root: duplicateRoot }
    ),
    /Duplicate route name "about"/
  );

  assert.deepEqual(
    await readdir(
      join(duplicateRoot, "src", "routes")
    ),
    []
  );
});

test("preserves existing routes and avoids partial generation", async (t) => {
  const root = await createTesselaneProject({
    "src/routes/About.tsx":
      "export default function Existing() { return null; }\n",
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    generateRoutes(
      ["contact", "about"],
      { root }
    ),
    /Route file already exists/
  );

  assert.equal(
    await readFile(
      join(root, "src", "routes", "About.tsx"),
      "utf8"
    ),
    "export default function Existing() { return null; }\n"
  );

  await assert.rejects(
    access(
      join(root, "src", "routes", "contact.tsx")
    ),
    /ENOENT/
  );
});

test("CLI-generated routes build as an independent SSG project", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject();

  t.after(() => removeTesselaneProject(root));

  const generated = spawnSync(
    process.execPath,
    [
      cli,
      "generate",
      "routes",
      "index",
      "about",
      "overview",
      "contact",
    ],
    {
      cwd: root,
      encoding: "utf8",
    }
  );

  assert.equal(generated.error, undefined);
  assert.equal(generated.status, 0, generated.stderr);
  assert.match(
    generated.stdout,
    /TESSELANE: 4 route files generated\./
  );

  await inProject(root, buildStaticSite);
  await inProject(root, checkStaticSite);

  const pages = [
    ["index.html", "Index"],
    ["about/index.html", "About"],
    ["overview/index.html", "Overview"],
    ["contact/index.html", "Contact"],
  ];

  for (const [relativeFile, heading] of pages) {
    const html = await readFile(
      join(root, "dist", ...relativeFile.split("/")),
      "utf8"
    );

    assert.match(
      html,
      new RegExp(`<h1>${heading}</h1>`)
    );
  }
});

test("does not generate routes without names", async (t) => {
  const root = await createTesselaneProject();

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    generateRoutes([], { root }),
    /tesselane generate routes <route\.\.\.>/
  );
});
