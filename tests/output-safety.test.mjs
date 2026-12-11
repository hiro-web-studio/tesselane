import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { checkStaticSite } from
  "../packages/tesselane/dist/core/check.js";
import { startPreviewServer } from
  "../packages/tesselane/dist/core/preview.js";

import {
  createTesselaneProject,
  inProject,
  removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

function document(content, paths = ["/", "/nested"]) {
  return (
    `<!doctype html><html><head>` +
    `<script id="tesselane-static-paths" type="application/json">` +
    `${JSON.stringify(paths)}</script>` +
    `<script src="/assets/app.js"></script>` +
    `</head><body>` +
    `<div id="root" data-tsl-ssg="true">${content}</div>` +
    `</body></html>`
  );
}

test("checks and preview never follow output symlinks", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({}, {
    config: false,
  });
  const dist = join(root, "dist");
  const assets = join(dist, "assets");
  const nested = join(dist, "nested");
  const outsideScript = join(root, "outside.js");
  const outsideHtml = join(root, "outside.html");

  t.after(() => removeTesselaneProject(root));

  await mkdir(assets, { recursive: true });
  await mkdir(nested, { recursive: true });
  await writeFile(
    join(dist, "index.html"),
    document("Home"),
    "utf8"
  );
  await writeFile(
    join(dist, "404.html"),
    document("Not found"),
    "utf8"
  );
  await writeFile(
    join(nested, "index.html"),
    document("Nested", ["/", "/nested"]),
    "utf8"
  );
  await writeFile(outsideScript, "console.log('outside');\n");
  await writeFile(outsideHtml, "Outside file\n");
  await symlink(
    outsideScript,
    join(assets, "app.js")
  );
  await symlink(
    outsideHtml,
    join(dist, "escape.html")
  );

  await assert.rejects(
    inProject(root, checkStaticSite),
    /Unsafe asset path/
  );

  const server = await inProject(
    root,
    startPreviewServer
  );

  try {
    const nestedResponse = await fetch(
      "http://localhost:4173/nested",
      { headers: { accept: "text/html" } }
    );
    const escapedResponse = await fetch(
      "http://localhost:4173/escape.html",
      { headers: { accept: "text/html" } }
    );

    assert.equal(nestedResponse.status, 200);
    assert.match(await nestedResponse.text(), /Nested/);
    assert.equal(escapedResponse.status, 404);
  } finally {
    await server.close();
  }
});

test("preview rejects an unsafe custom 404 symlink", {
  concurrency: false,
}, async (t) => {
  const root = await createTesselaneProject({}, {
    config: false,
  });
  const dist = join(root, "dist");
  const outsideHtml = join(root, "outside-404.html");

  t.after(() => removeTesselaneProject(root));

  await mkdir(dist, { recursive: true });
  await writeFile(
    join(dist, "index.html"),
    document("Home", ["/"]),
    "utf8"
  );
  await writeFile(outsideHtml, "Outside 404\n", "utf8");
  await symlink(
    outsideHtml,
    join(dist, "404.html")
  );

  await assert.rejects(
    inProject(root, startPreviewServer),
    /Unsafe 404 output path/
  );
});
