import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { createElement, Fragment } from "react";
import { tesselane } from "@tesselane/react/dom";
import { Island } from "../packages/react/dist/island.js";
import { renderIslandDocument } from "../packages/react/dist/render/islands.js";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { formalFiles } from "./helpers/formal-islands-fixture.mjs";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";

function element(component, props = {}) {
  return createElement(Island, { source: "/src/islands/Example.tsx", component, props });
}
test("formal Island reuses a single compiler Cmp-UI and rejects ambiguous hosts", () => {
  const good = () => tesselane.fragment`Button[] "Count"`;
  const html = renderIslandDocument(createElement(Fragment, null, element(good), element(good))).html;
  assert.match(html, /^<div class="cmp-ui" data-tsl-idx="1" data-tsl-island="tsl-island-0"><button[^>]*>Count<\/button><\/div><div[^>]+data-tsl-island="tsl-island-1">/);
  assert.doesNotMatch(html, /island-candidate/);
  assert.throws(() => renderIslandDocument(element(() => tesselane.fragment`+[]
    Button[] "Wrong root"`)), /must render one TESSELANE Cmp-UI/);
  assert.throws(() => renderIslandDocument(element(() => createElement("div", null, good()))), /must render one TESSELANE Cmp-UI/);
  assert.throws(() => renderIslandDocument(element(good, { onClick: () => {} })), /Invalid island props/);
  assert.throws(() => renderIslandDocument(element(() => element(good))), /cannot be nested/);
});

test("one fragment style set uses the CSS reference supplied by a real column", () => {
  const { styles } = compileTesselaneTemplate('Detail[p-4:8 text-lg basis-1] "Reused"', { fragment: true });
  const css = generateTesselaneCss(undefined, [], { fragments: true, styleSets: styles.values() });
  assert.match(css, /--tesselane-column-reference: initial/);
  assert.match(css, /padding: calc\(1600cqi \/ var\(--tesselane-column-reference\)\)/);
  assert.match(css, /padding: calc\(3200cqi \/ var\(--tesselane-column-reference\)\)/);
  assert.match(css, /@container body/);
  assert.equal(styles.size, 1);
});

test("formal Islands build as SSG with explicit manifest boundaries and inactive routes stay Zero-JS", async t => {
  const root = await createTesselaneProject(formalFiles);
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  const html = await readFile(join(root, "dist/both/index.html"), "utf8");
  assert.match(html, /--tesselane-column-reference:1280/);
  assert.match(html, /--tesselane-column-reference:640/);
  assert.equal(html.match(/class="cmp-ui"[^>]+data-tsl-island/g)?.length, 2);
  const manifest = JSON.parse(/id="tesselane-islands"[^>]*>([^<]+)<\/script>/.exec(html)[1]);
  assert.deepEqual(manifest.map(island => island.boundary), ["cmp-ui", "cmp-ui"]);
  assert.match(html, /id="[^"]*tsl-island-0/);
  assert.match(html, /id="[^"]*tsl-island-1/);
  for (const route of ["zero", "plain"]) {
    assert.doesNotMatch(await readFile(join(root, "dist", route, "index.html"), "utf8"), /<script|modulepreload/);
  }
});
