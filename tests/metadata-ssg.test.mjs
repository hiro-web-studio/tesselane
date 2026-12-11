import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { buildStaticSite } from
  "../packages/tesselane/dist/build/index.js";
import { checkStaticSite } from
  "../packages/tesselane/dist/core/check.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

test("generates escaped metadata for static, dynamic, and 404 pages", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({
    "public/favicon.svg":
      `<svg xmlns="http://www.w3.org/2000/svg"></svg>\n`,
    "public/og.svg":
      `<svg xmlns="http://www.w3.org/2000/svg"></svg>\n`,
    "src/routes/index.tsx":
      `export const metadata = {\n` +
      `  title: "Home & TESSELANE",\n` +
      `  canonical: "/",\n` +
      `};\n` +
      `export default function Home() {\n` +
      `  return <h1>Metadata home</h1>;\n` +
      `}\n`,
    "src/routes/about.tsx":
      `export const metadata = {\n` +
      `  title: "About <TESSELANE>",\n` +
      `  description: "Quotes \\\" & <safe>",\n` +
      `};\n` +
      `export default function About() {\n` +
      `  return <h1>About metadata</h1>;\n` +
      `}\n`,
    "src/routes/blog/[slug].tsx":
      `import { useParams } from "@tesselane/react";\n` +
      `export function generateMetadata({ params, pathname }) {\n` +
      `  return {\n` +
      `    title: \`Post \${params.slug}\`,\n` +
      `    description: \`Dynamic \${params.slug}\`,\n` +
      `    canonical: pathname,\n` +
      `    openGraph: { type: "article" },\n` +
      `    twitter: { creator: "@author" },\n` +
      `  };\n` +
      `}\n` +
      `export default function Post() {\n` +
      `  const { slug } = useParams();\n` +
      `  return <h1>Post {slug}</h1>;\n` +
      `}\n`,
    "src/routes/blog/[slug].server.ts":
      `export function generateStaticParams() {\n` +
      `  return [{ slug: "hello-world" }];\n` +
      `}\n`,
    "src/routes/__not-found.tsx":
      `export const metadata = {\n` +
      `  title: "Not Found",\n` +
      `  robots: { index: false, follow: false },\n` +
      `};\n` +
      `export default function NotFound() {\n` +
      `  return <h1>Metadata 404</h1>;\n` +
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
      `      description: "Common description",\n` +
      `      htmlLang: "en",\n` +
      `      favicon: "/favicon.svg",\n` +
      `      robots: { index: true, follow: true },\n` +
      `      openGraph: {\n` +
      `        siteName: "TESSELANE Site",\n` +
      `        images: ["/og.svg"],\n` +
      `      },\n` +
      `      twitter: { card: "summary_large_image" },\n` +
      `    },\n` +
      `  },\n` +
      `});\n`,
  });

  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);
  await inProject(root, checkStaticSite);

  const home = await readFile(
    join(root, "dist", "index.html"),
    "utf8"
  );
  const about = await readFile(
    join(root, "dist", "about", "index.html"),
    "utf8"
  );
  const post = await readFile(
    join(
      root,
      "dist",
      "blog",
      "hello-world",
      "index.html"
    ),
    "utf8"
  );
  const notFound = await readFile(
    join(root, "dist", "404.html"),
    "utf8"
  );

  assert.match(home, /<html lang="en">/);
  assert.match(home, /<title[^>]*>Home &amp; TESSELANE<\/title>/);
  assert.match(
    home,
    /rel="canonical" href="https:\/\/example\.com\/"/
  );
  assert.match(home, /property="og:title" content="Home &amp; TESSELANE"/);
  assert.match(home, /property="og:site_name" content="TESSELANE Site"/);
  assert.match(home, /property="og:image" content="https:\/\/example\.com\/og\.svg"/);
  assert.match(home, /name="twitter:card" content="summary_large_image"/);
  assert.match(home, /rel="icon" href="\/favicon\.svg"/);
  assert.equal((home.match(/<title\b/g) ?? []).length, 1);

  assert.match(about, /<title[^>]*>About &lt;TESSELANE&gt;<\/title>/);
  assert.match(
    about,
    /name="description" content="Quotes &quot; &amp; &lt;safe&gt;"/
  );
  assert.doesNotMatch(about, /<safe>/);

  assert.match(post, /<title[^>]*>Post hello-world<\/title>/);
  assert.match(post, /name="description" content="Dynamic hello-world"/);
  assert.match(
    post,
    /rel="canonical" href="https:\/\/example\.com\/blog\/hello-world"/
  );
  assert.match(post, /property="og:type" content="article"/);
  assert.match(post, /name="twitter:creator" content="@author"/);

  assert.match(notFound, /<title[^>]*>Not Found<\/title>/);
  assert.match(notFound, /name="robots" content="noindex, nofollow"/);
});
