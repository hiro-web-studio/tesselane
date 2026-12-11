import assert from "node:assert/strict";
import { createServer } from "node:net";
import {
  readFile,
  readdir,
} from "node:fs/promises";
import { join } from "node:path";

import { buildStaticSite } from
  "../packages/tesselane/dist/build/index.js";
import { checkProject } from
  "../packages/tesselane/dist/core/project-check.js";
import { startPreviewServer } from
  "../packages/tesselane/dist/core/preview.js";
import { startDevServer } from
  "../packages/tesselane/dist/core/vite.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
} from "../tests/helpers/project-fixture.mjs";

function getFreePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "localhost", () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Cannot allocate a static asset test port"));
        return;
      }

      server.close(() => resolvePromise(address.port));
    });
  });
}

async function expectResponse(
  baseUrl,
  pathname,
  expectedContent
) {
  const response = await fetch(
    new URL(pathname, baseUrl)
  );

  assert.equal(
    response.status,
    200,
    `${pathname} should be served successfully`
  );

  const actual = Buffer.from(
    await response.arrayBuffer()
  );

  assert.deepEqual(
    actual,
    Buffer.from(expectedContent),
    `${pathname} should preserve its contents`
  );
}

const image = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">` +
    `<rect width="32" height="32" fill="#654ff0"/>` +
    `</svg>\n`
);
const font = Buffer.from([
  0x77, 0x4f, 0x46, 0x32,
  0x00, 0x01, 0x00, 0x00,
  0x4d, 0x41, 0x54, 0x52,
  0x49, 0x58,
]);
const favicon = Buffer.from([
  0x00, 0x00, 0x01, 0x00,
  0x00, 0x00,
]);
const download = Buffer.from(
  "TESSELANE public download fixture\n"
);

const devPort = await getFreePort();
const root = await createTesselaneProject({
  "tsconfig.json":
    `{\n` +
    `  "extends": "@tesselane/react/tsconfigs/react",\n` +
    `  "include": ["src", "tesselane.config.ts"]\n` +
    `}\n`,
  "src/styles.css":
    `@font-face {\n` +
    `  font-family: "TESSELANE Test";\n` +
    `  src: url("/fonts/tesselane-test.woff2") format("woff2");\n` +
    `}\n`,
  "src/routes/__root.tsx":
    `import type { ReactNode } from "react";\n` +
    `import "../styles.css";\n` +
    `export default function Root({ children }: { children: ReactNode }) {\n` +
    `  return <main style={{ fontFamily: "TESSELANE Test" }}>{children}</main>;\n` +
    `}\n`,
  "src/routes/index.tsx":
    `export default function Home() {\n` +
    `  return <h1>Static asset home</h1>;\n` +
    `}\n`,
  "src/routes/guides/setup.tsx":
    `export default function Setup() {\n` +
    `  return (\n` +
    `    <section>\n` +
    `      <h1>Static asset guide</h1>\n` +
    `      <img src="/images/tesselane-mark.svg" alt="TESSELANE" />\n` +
    `      <a href="/downloads/guide.txt">Download guide</a>\n` +
    `    </section>\n` +
    `  );\n` +
    `}\n`,
  "src/routes/__not-found.tsx":
    `export default function NotFound() {\n` +
    `  return <h1>Static asset 404</h1>;\n` +
    `}\n`,
  "public/images/tesselane-mark.svg": image,
  "public/fonts/tesselane-test.woff2": font,
  "public/favicon.ico": favicon,
  "public/downloads/guide.txt": download,
}, {
  config:
    `import { defineTesselaneConfig } from "tesselane/config";\n` +
    `import react from "@tesselane/react";\n` +
    `export default defineTesselaneConfig({\n` +
    `  integrations: [react()],\n` +
    `  server: { port: ${devPort}, strictPort: true },\n` +
    `});\n`,
});

const assets = [
  ["/images/tesselane-mark.svg", image],
  ["/fonts/tesselane-test.woff2", font],
  ["/favicon.ico", favicon],
  ["/downloads/guide.txt", download],
];

let devServer;
let previewServer;

try {
  devServer = await inProject(
    root,
    startDevServer
  );

  const devUrl = `http://localhost:${devPort}`;
  const devNestedPage = await fetch(
    `${devUrl}/guides/setup`,
    { headers: { accept: "text/html" } }
  );

  assert.equal(devNestedPage.status, 200);

  const devCssResponse = await fetch(
    `${devUrl}/src/styles.css`
  );

  assert.equal(devCssResponse.status, 200);
  assert.match(
    await devCssResponse.text(),
    /\/fonts\/tesselane-test\.woff2/
  );

  for (const [pathname, content] of assets) {
    await expectResponse(
      devUrl,
      pathname,
      content
    );
  }

  await devServer.close();
  devServer = undefined;

  await inProject(root, buildStaticSite);

  for (const [pathname, content] of assets) {
    const output = await readFile(
      join(root, "dist", pathname.slice(1))
    );

    assert.deepEqual(
      output,
      content,
      `${pathname} should be copied to dist without changes`
    );
  }

  const nestedHtml = await readFile(
    join(
      root,
      "dist",
      "guides",
      "setup",
      "index.html"
    ),
    "utf8"
  );

  assert.match(
    nestedHtml,
    /src="\/images\/tesselane-mark\.svg"/
  );
  assert.match(
    nestedHtml,
    /href="\/downloads\/guide\.txt"/
  );

  const builtAssets = await readdir(
    join(root, "dist", "assets")
  );
  const cssFile = builtAssets.find(
    (file) => file.endsWith(".css")
  );

  assert.ok(cssFile, "The public font reference should produce CSS");

  const css = await readFile(
    join(root, "dist", "assets", cssFile),
    "utf8"
  );

  assert.match(
    css,
    /\/fonts\/tesselane-test\.woff2/
  );

  await inProject(root, checkProject);

  previewServer = await inProject(
    root,
    startPreviewServer
  );

  const previewUrl = "http://localhost:4173";
  const previewNestedPage = await fetch(
    `${previewUrl}/guides/setup`,
    { headers: { accept: "text/html" } }
  );

  assert.equal(previewNestedPage.status, 200);

  const previewHtml = await previewNestedPage.text();
  assert.match(
    previewHtml,
    /src="\/images\/tesselane-mark\.svg"/
  );
  assert.match(
    previewHtml,
    /href="\/downloads\/guide\.txt"/
  );

  for (const [pathname, content] of assets) {
    await expectResponse(
      previewUrl,
      pathname,
      content
    );
  }

  console.log(
    "TESSELANE static assets: dev/build/check/preview OK"
  );
  console.log(
    "TESSELANE static assets: nested absolute references OK"
  );
  console.log(
    "TESSELANE static assets: image/font/favicon/download contents preserved"
  );
} finally {
  await previewServer?.close();
  await devServer?.close();
  await removeTesselaneProject(root);
}
