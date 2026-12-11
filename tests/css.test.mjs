import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { loadTesselaneConfig } from "../packages/tesselane/dist/core/config.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import {
  createTesselaneProject, inProject, removeTesselaneProject,
} from "./helpers/project-fixture.mjs";

test("generates declarations and escapes class names from explicit definitions", () => {
  const css = generateTesselaneCss({
    rules: {
      "demo/spacing:card": { padding: "8px", fontSize: "24px", "--accentColor": "blue" },
      "-2xl": { WebkitAppearance: "none", msOverflowStyle: "none", lineHeight: 1.5 },
    },
  });

  assert.match(css, /\.demo\\\/spacing\\:card \{/);
  assert.match(css, /padding: 8px;[\s\S]+font-size: 24px;[\s\S]+--accentColor: blue;/);
  assert.match(css, /\.-\\32 xl \{/);
  assert.match(css, /-webkit-appearance: none;[\s\S]+-ms-overflow-style: none;[\s\S]+line-height: 1\.5;/);
  assert.doesNotMatch(css, /c\/s\/c|text-base/);
  assert.equal(generateTesselaneCss(), "");
});

test("loads CSS rules from TypeScript config and identifies invalid fields", async (t) => {
  const root = await createTesselaneProject({}, { config: false });
  t.after(() => removeTesselaneProject(root));
  const file = join(root, "tesselane.config.ts");

  await writeFile(file, 'export default { css: { rules: { demo: { padding: "1px" } } } };');
  assert.deepEqual((await loadTesselaneConfig(root)).css, { rules: { demo: { padding: "1px" } } });

  for (const [css, message] of [
    ["null", /css\.rules must be an object/],
    ["{ rules: [] }", /css\.rules must be an object/],
    ["{ rules: {}, preset: true }", /Unknown css option "preset"/],
    ['{ rules: { "two tokens": {} } }', /"two tokens".*single.*class name/],
    ['{ rules: { demo: [] } }', /"demo".*object of CSS declarations/],
    ['{ rules: { demo: { "bad:property": "1px" } } }', /"bad:property".*valid CSS property/],
    ['{ rules: { demo: { padding: false } } }', /"padding".*single CSS value/],
    ['{ rules: { demo: { padding: "1px; color: red" } } }', /"padding".*single CSS value/],
  ]) {
    await writeFile(file, "export default { css: " + css + " };");
    await assert.rejects(loadTesselaneConfig(root), message);
  }
});

test("links Vite-built CSS from both SSG and the production SSR response", async (t) => {
  const page = `
    import { tesselane } from "@tesselane/react/dom";
    export default function Page() {
      return <main><p className="demo/spacing:card">JSX</p>{tesselane\`
        Section[demo/spacing:card undefined-token]
          Heading2[p-[16px] mx-auto rounded-lg] "TESSELANE DOM"
      \`}</main>;
    }
  `;
  const baseConfig = 'import react from "@tesselane/react";\n';
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/live.tsx": page,
    "src/routes/live.server.ts": 'export const render = "server";',
  }, {
    config: baseConfig + `export default {
      integrations: [react()],
      css: { rules: {
        "demo/spacing:card": { padding: "8px" },
        "unused-defined": { color: "red" },
      } },
    };`,
  });
  t.after(() => removeTesselaneProject(root));

  await inProject(root, buildStaticSite);
  const ssg = await readFile(join(root, "dist/index.html"), "utf8");
  const entry = pathToFileURL(join(root, "dist/server/entry.mjs")).href;
  const { handler } = await import(entry);
  const response = await handler(new Request("http://tesselane.local/live"));
  assert.equal(response.status, 200);
  const ssr = await response.text();
  const href = /<link\b[^>]*rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"/;
  const asset = href.exec(ssg)?.[1];
  assert.ok(asset);
  assert.equal(href.exec(ssr)?.[1], asset);
  const heading = /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading util-spacing util-radius" data-tsl-style="(s[a-z0-9]+)" id="tesselane-dom" data-tsl-heading="[^"]+">TESSELANE DOM<\/h2><\/div>/;
  const style = heading.exec(ssg)?.[1];
  assert.ok(style, "SSG heading uses aggregated utilities");
  for (const html of [ssg, ssr]) {
    assert.match(html, /<section class="demo\/spacing:card undefined-token"/);
    assert.match(html, /<p class="demo\/spacing:card">JSX/);
    assert.equal(heading.exec(html)?.[1], style, "SSG and SSR share the style identifier");
  }
  const css = await readFile(join(root, "dist", asset), "utf8");
  assert.match(css, /\.demo\\\/spacing\\:card[\s\S]+padding:\s*8px/);
  assert.match(css, /\.unused-defined/);
  // The production stylesheet is minified.
  const rule = (group) => new RegExp(`\\.util-${group}:where\\(\\[data-tsl-style="?${style}"?\\]\\)\\s*\\{([^}]*)\\}`).exec(css)?.[1]?.replace(/\\s+/g, "");
  assert.deepEqual(rule("spacing")?.split(";").filter(Boolean).sort(), ["margin-inline:auto", "padding:16px"], css);
  assert.match(rule("radius") ?? "", /^border-radius:\.?0?\.5rem;?$/);
  // Template utilities are no longer emitted as one rule per class.
  assert.doesNotMatch(css, /\.p-\\\[16px\\\]|\.rounded-lg/);
  assert.doesNotMatch(css, /undefined-token/);
  const clientJs = (await Promise.all((await readdir(join(root, "dist/assets")))
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFile(join(root, "dist/assets", file), "utf8")))).join("\n");
  assert.ok(clientJs.includes(style), "the browser bundle carries the compiled tree");
  assert.doesNotMatch(clientJs, /oklch\(63\.7% 0\.237 25\.331\)|matchProperty/,
    "the utility resolver and palette stay out of the browser bundle");
  await writeFile(join(root, "tesselane.config.ts"),
    baseConfig + "export default { integrations: [react()] };");
  await inProject(root, buildStaticSite);
  const unconfigured = await readFile(join(root, "dist/index.html"), "utf8");
  assert.match(unconfigured, /TESSELANE DOM/);
  const standardAsset = href.exec(unconfigured)?.[1];
  assert.ok(standardAsset);
  assert.doesNotMatch(await readFile(join(root, "dist", standardAsset), "utf8"), /unused-defined/);
});
