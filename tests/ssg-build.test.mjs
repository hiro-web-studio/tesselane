import test from "node:test";
import assert from "node:assert/strict";
import {
  access,
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { buildStaticSite } from
  "../packages/tesselane/dist/build/index.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

const homeRoute =
  `export default function Home() {\n` +
  `  return <h1>Home fixture</h1>;\n` +
  `}\n`;

const notFoundRoute =
  `export default function NotFound() {\n` +
  `  return <h1>Fixture 404</h1>;\n` +
  `}\n`;

async function buildFixture(files) {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": homeRoute,
    "src/routes/__not-found.tsx": notFoundRoute,
    ...files,
  });

  await inProject(root, buildStaticSite);

  return root;
}

test("builds static and dynamic SSG routes", {
  concurrency: false,
}, async (t) => {
  const root = await buildFixture({
    "src/routes/about.tsx":
      `export default function About() {\n` +
      `  return <h1>About fixture</h1>;\n` +
      `}\n`,
    "src/routes/blog/[slug].tsx":
      `import { useParams } from "@tesselane/react";\n` +
      `export default function Post() {\n` +
      `  const { slug } = useParams();\n` +
      `  return <h1>Post {slug}</h1>;\n` +
      `}\n`,
    "src/routes/blog/[slug].server.ts":
      `export function generateStaticParams() {\n` +
      `  return [{ slug: "hello world" }, { slug: "%2F" }];\n` +
      `}\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await access(join(root, "dist", "index.html"));
  await access(join(root, "dist", "about", "index.html"));
  await access(
    join(root, "dist", "blog", "hello world", "index.html")
  );
  await access(
    join(root, "dist", "blog", "%2F", "index.html")
  );
  await access(join(root, "dist", "404.html"));

  const encodedPage = await readFile(
    join(root, "dist", "blog", "%2F", "index.html"),
    "utf8"
  );

  assert.match(encodedPage, /Post .*%2F/);
});

test("rejects duplicate output URLs", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": homeRoute,
    "src/routes/about.tsx": homeRoute,
    "src/routes/about/index.tsx": homeRoute,
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, buildStaticSite),
    /Duplicate static path: \/about/
  );
});

test("rejects unsafe and invalid static parameters", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": homeRoute,
    "src/routes/[slug].tsx": homeRoute,
    "src/routes/[slug].server.ts":
      `export function generateStaticParams() {\n` +
      `  return [{ slug: "../escape" }];\n` +
      `}\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, buildStaticSite),
    /Invalid static parameter: slug/
  );

  await assert.rejects(
    access(join(root, "escape"))
  );
});

test("rejects duplicate dynamic URLs", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": homeRoute,
    "src/routes/posts/[slug].tsx": homeRoute,
    "src/routes/posts/[slug].server.ts":
      `export function generateStaticParams() {\n` +
      `  return [{ slug: "same" }, { slug: "same" }];\n` +
      `}\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, buildStaticSite),
    /Duplicate static path: \/posts\/same/
  );
});

test("rejects missing, extra, and non-string parameter values", {
  concurrency: false,
}, async (t) => {
  const cases = [
    ["missing", `{}`],
    ["extra", `{ slug: "post", extra: "value" }`],
    ["non-string", `{ slug: 123 }`],
  ];

  for (const [name, value] of cases) {
    await t.test(name, async (subtest) => {
      const root = await createTesselaneProject({
        "src/routes/index.tsx": homeRoute,
        "src/routes/posts/[slug].tsx": homeRoute,
        "src/routes/posts/[slug].server.ts":
          `export function generateStaticParams() {\n` +
          `  return [${value}];\n` +
          `}\n`,
      });

      subtest.after(() => removeTesselaneProject(root));

      await assert.rejects(
        inProject(root, buildStaticSite),
        /Invalid parameter keys|Invalid static parameter/
      );
    });
  }
});

test("rejects server-only imports from client routes", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx":
      `import { secret } from "./secret.server";\n` +
      `export default function Home() {\n` +
      `  return <h1>{secret}</h1>;\n` +
      `}\n`,
    "src/routes/secret.server.ts":
      `export const secret = "server value";\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, buildStaticSite),
    /Server-only module cannot be imported/
  );
});

test("a failed render removes stale build output", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx":
      `export default function Broken() {\n` +
      `  throw new Error("intentional render failure");\n` +
      `}\n`,
  });

  t.after(() => removeTesselaneProject(root));

  const staleFile = join(root, "dist", "stale.txt");

  await mkdir(join(root, "dist"), {
    recursive: true,
  });
  await writeFile(staleFile, "stale", "utf8");

  await assert.rejects(
    inProject(root, buildStaticSite),
    /intentional render failure/
  );

  await assert.rejects(access(staleFile));
});

test("reports a clear error when no page routes exist", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject();

  t.after(() => removeTesselaneProject(root));

  await assert.rejects(
    inProject(root, buildStaticSite),
    /No routes found/
  );
});
