import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { checkStaticSite } from "../packages/tesselane/dist/core/check.js";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";
import { staticDocumentFiles } from "./helpers/static-document-fixture.mjs";

const config = `import react from "@tesselane/react";
const integration = react();
export default {
  site: { url: "https://example.com" },
  integrations: [{ ...integration, createVitePlugins(context) {
    return [...integration.createVitePlugins(context), {
      name: "fixture:user-html",
      transformIndexHtml() {
        return [{ tag: "script", attrs: { src: "/author.js" }, injectTo: "body" }];
      },
    }];
  }}],
};`;

test("builds script-free framework documents alongside hydrated SSG and SSR", async (t) => {
  const root = await createTesselaneProject({ ...staticDocumentFiles, "public/author.js": "void 0;" }, { config });
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  const read = (file) => readFile(join(root, "dist", file), "utf8");
  const full = await read("index.html");
  const document = await read("document/index.html");
  const note = await read("notes/blue/index.html");
  assert.match(full, /<script[^>]+type="module"/);
  assert.match(full, /id="tesselane-static-paths"[^>]+>\["\/","\/interactive"\]/);
  assert.match(full, /id="tesselane-document-routes"[^>]+>\{"paths":\["\/document","\/notes\/blue","\/notes\/green","\/plain"\]\}/);
  for (const html of [document, note]) {
    assert.match(html, /<script src="\/author.js"><\/script>/);
    assert.doesNotMatch(html, /type="module"|modulepreload|tesselane-static-paths|tesselane-loader-data|data-tsl-ssg/);
    assert.match(html, /rel="stylesheet"/);
  }
  assert.match(document, /util-spacing util-radius/);
  assert.match(note.replaceAll("<!-- -->", ""), /blue \/notes\/blue \/ false/);
  assert.match(note, /<title[^>]*>Note blue<\/title>/);
  assert.match(note, /https:\/\/example.com\/notes\/blue/);
  assert.doesNotMatch(note, /not rendered anywhere/);
  assert.match(await read("sitemap.xml"), /https:\/\/example.com\/document/);
  assert.match(await read("404.html"), /Missing document fixture/);
  assert.ok(!(await readdir(join(root, "dist"))).some(file => file.startsWith("tesselane-document-")));
  assert.equal(await read("author.js"), "void 0;");
  await inProject(root, checkStaticSite);
});

test("keeps a static document at the site root", async (t) => {
  const root = await createTesselaneProject({
    "src/routes/index.tsx": "export default () => <h1>Static home</h1>;",
    "src/routes/index.server.ts": 'export const hydration = "none";',
  });
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  const html = await readFile(join(root, "dist/index.html"), "utf8");
  assert.match(html, /Static home/);
  assert.doesNotMatch(html, /<script|modulepreload/);
  await inProject(root, checkStaticSite);
});

test("validates hydration and rejects SSR document mode or Loader response mutations", async (t) => {
  const root = await createTesselaneProject({ "src/routes/index.tsx": "export default () => <h1>Home</h1>;" });
  t.after(() => removeTesselaneProject(root));
  const sidecar = join(root, "src/routes/index.server.ts");
  for (const [source, error] of [
    ['export const hydration = null;', /hydration must be "full" or "none"/],
    ['export const hydration = "none"; export const render = "server";', /requires SSG/],
    ['export const hydration = "none"; export const load = 1;', /load must be a function/],
    ['export const hydration = "none"; export function load({ response }) { response.headers.set("X-Example", "value"); }', /cannot control the HTTP response/],
  ]) {
    await writeFile(sidecar, source);
    await assert.rejects(inProject(root, buildStaticSite), error);
  }
});
