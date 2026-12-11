import test from "node:test";
import assert from "node:assert/strict";
import {
  access,
  readFile,
} from "node:fs/promises";
import { join } from "node:path";

import {
  buildStaticSite,
} from "../packages/tesselane/dist/build/index.js";
import {
  createRobotsText,
  createSitemapXml,
} from "../packages/tesselane/dist/build/seo-files.js";
import {
  checkProject,
} from "../packages/tesselane/dist/core/project-check.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

const page =
  `export default function Page() {\n` +
  `  return <h1>SEO page</h1>;\n` +
  `}\n`;

test("creates escaped, sorted, and unique SEO files", () => {
  const sitemap = createSitemapXml(
    "https://example.com",
    [
      { pathname: "/z?first=1&second=2" },
      { pathname: "/about" },
      { pathname: "/about" },
      {
        pathname: "/private",
        metadata: { robots: "noindex, follow" },
      },
      {
        pathname: "/none",
        metadata: { robots: "none" },
      },
    ]
  );

  assert.equal(
    sitemap,
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `  <url>\n` +
      `    <loc>https://example.com/about</loc>\n` +
      `  </url>\n` +
      `  <url>\n` +
      `    <loc>https://example.com/z?first=1&amp;second=2</loc>\n` +
      `  </url>\n` +
      `</urlset>\n`
  );

  assert.equal(
    createRobotsText("https://example.com"),
    `User-agent: *\n` +
      `Allow: /\n\n` +
      `Sitemap: https://example.com/sitemap.xml\n`
  );
});

test("build generates sitemap and robots from static and dynamic pages", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "tsconfig.json":
      `{\n` +
      `  "extends": "@tesselane/react/tsconfigs/react",\n` +
      `  "include": ["src", "tesselane.config.ts"]\n` +
      `}\n`,
    "src/routes/index.tsx":
      `export const metadata = { canonical: "/" };\n` +
      page,
    "src/routes/about.tsx":
      `export const metadata = { canonical: "/about" };\n` +
      page,
    "src/routes/private.tsx":
      `export const metadata = {\n` +
      `  robots: { index: false, follow: true },\n` +
      `};\n` +
      page,
    "src/routes/blog/[slug].tsx":
      `import type { TesselaneMetadataContext } from "tesselane";\n` +
      `export function generateMetadata({ params, pathname }: TesselaneMetadataContext) {\n` +
      `  return {\n` +
      `    canonical: pathname,\n` +
      `    robots: { index: params.slug !== "draft" },\n` +
      `  };\n` +
      `}\n` +
      page,
    "src/routes/blog/[slug].server.ts":
      `export function generateStaticParams() {\n` +
      `  return [\n` +
      `    { slug: "hello world" },\n` +
      `    { slug: "draft" },\n` +
      `  ];\n` +
      `}\n`,
    "src/routes/__not-found.tsx":
      `export const metadata = {\n` +
      `  robots: { index: true, follow: true },\n` +
      `};\n` +
      `export default function NotFound() {\n` +
      `  return <h1>Missing</h1>;\n` +
      `}\n`,
  }, {
    config:
      `import { defineTesselaneConfig } from "tesselane/config";\n` +
      `import react from "@tesselane/react";\n` +
      `export default defineTesselaneConfig({\n` +
      `  integrations: [react()],\n` +
      `  site: {\n` +
      `    url: "https://example.com",\n` +
      `    metadata: {\n` +
      `      robots: { index: true, follow: true },\n` +
      `    },\n` +
      `  },\n` +
      `});\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);
  await inProject(root, checkProject);

  const sitemap = await readFile(
    join(root, "dist", "sitemap.xml"),
    "utf8"
  );
  const robots = await readFile(
    join(root, "dist", "robots.txt"),
    "utf8"
  );

  assert.equal(
    sitemap,
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `  <url>\n` +
      `    <loc>https://example.com/</loc>\n` +
      `  </url>\n` +
      `  <url>\n` +
      `    <loc>https://example.com/about</loc>\n` +
      `  </url>\n` +
      `  <url>\n` +
      `    <loc>https://example.com/blog/hello%20world</loc>\n` +
      `  </url>\n` +
      `</urlset>\n`
  );

  assert.equal(
    robots,
    `User-agent: *\n` +
      `Allow: /\n\n` +
      `Sitemap: https://example.com/sitemap.xml\n`
  );

  assert.doesNotMatch(sitemap, /private|draft|404/);
});

test("build preserves user-provided sitemap and robots files", {
  concurrency: false,
}, async (t) => {
  const customSitemap =
    `<?xml version="1.0"?>\n<custom-sitemap />\n`;
  const customRobots =
    `User-agent: *\nDisallow: /private\n`;

  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "public/sitemap.xml": customSitemap,
    "public/robots.txt": customRobots,
  }, {
    config:
      `import { defineTesselaneConfig } from "tesselane/config";\n` +
      `import react from "@tesselane/react";\n` +
      `export default defineTesselaneConfig({\n` +
      `  integrations: [react()],\n` +
      `  site: { url: "https://example.com" },\n` +
      `});\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  assert.equal(
    await readFile(
      join(root, "dist", "sitemap.xml"),
      "utf8"
    ),
    customSitemap
  );
  assert.equal(
    await readFile(
      join(root, "dist", "robots.txt"),
      "utf8"
    ),
    customRobots
  );
});

test("build without site.url skips automatic SEO files", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);

  await assert.rejects(
    access(join(root, "dist", "sitemap.xml"))
  );
  await assert.rejects(
    access(join(root, "dist", "robots.txt"))
  );
});
