import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneDom, renderTesselaneTree } from "@tesselane/react/dom";
import { assignPageHeadingIds } from "../packages/react/dist/render/heading-ids.js";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";
import { headingSlug } from "../packages/tesselane/dist/dom/heading.js";
import { headingIds, headingLevels, headingProject } from "./helpers/heading-fixture.mjs";
import { inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";

const tags = ["Strong", "Em", "Mark", "Code", "Small", "Del", "Ins", "S", "B", "I", "U"];
const allLevels = [1, 2, 3, 4, 5, 6];

test("parses and renders exactly the six numbered heading levels", () => {
  const source = allLevels.map(level => `Heading${level}[] "Heading ${level}"`).join("\n");
  const document = parseTesselaneDom(source);
  assert.deepEqual(document.children.map(node => node.headingLevel), allLevels);
  const html = renderToStaticMarkup(renderTesselaneDom(document));
  const headings = [...html.matchAll(/<h([1-6]) class="ui ui-heading" id="([^"]+)"/g)];
  assert.deepEqual(headings.map(match => Number(match[1])), allLevels);
  assert.deepEqual(headings.map(match => match[2]), allLevels.map(level => `heading-${level}`));
  assert.equal((html.match(/class="cmp-ui"/g) ?? []).length, 6);
  assert.doesNotMatch(html, /ui-heading[1-6]|<span/);
  for (const invalid of ["Heading0", "Heading7", "Heading16", "Heading01"]) {
    assert.throws(() => parseTesselaneDom(`${invalid}[] "Invalid"`), /Heading.*1.*6/);
  }
});

test("renders eleven semantic inline tags and all break forms through the common text tree", () => {
  const embeds = tags.map(tag => `{${tag}[]x}`).join("");
  const source = `Detail[] "${embeds}A {br[sp]} B{br[pc]}C{br[]}D"\nButton[] "{Small[]<x>&}{br[pc]}Go"`;
  const runtime = renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom(source)));
  assert.equal(runtime, renderToStaticMarkup(renderTesselaneTree(compileTesselaneTemplate(source).tree)));
  assert.ok(runtime.includes(tags.map(tag => `<${tag.toLowerCase()}>x</${tag.toLowerCase()}>`).join("")));
  assert.ok(runtime.includes('A <br data-tsl-break="sp"/> B<br data-tsl-break="pc"/>C<br/>D'));
  assert.ok(runtime.includes('<small>&lt;x&gt;&amp;</small><br data-tsl-break="pc"/>Go'));
  assert.equal((runtime.match(/class="cmp-ui"/g) ?? []).length, 2);
  for (const broken of ["{br[pc sp]}", "{br[tablet]}", "{Em[]{B[]nested}", "{Wbr[]}"]) {
    assert.throws(() => parseTesselaneDom(`Heading3[] "${broken}"`), /line 1/);
  }
});

test("generates scoped resets, reuses style sets, and emits responsive-break CSS only when used", () => {
  const config = { responsive: { container: "page", pc: "900px", bodyContainer: "auto" } };
  const breakCss = generateTesselaneCss(config, [], { dom: true, responsiveBreaks: true });
  assert.match(breakCss, /:where\(tesselane-dom[^\n]*\.ui-heading:is\(h1,h2,h3,h4,h5,h6\)\)\s*\{\s*margin-block: 0;\s*font-size: inherit;\s*font-weight: inherit;/);
  assert.equal([...breakCss.matchAll(/\.ui-heading:is/g)].length, 1);
  assert.match(breakCss, /container-name: page/);
  assert.match(breakCss, /@container page \(inline-size >= 900px\)/);
  assert.match(breakCss, /br\[data-tsl-break="sp"\]\) \{ display: none; \}/);
  const noBreaks = generateTesselaneCss(config, [], { dom: true });
  assert.doesNotMatch(noBreaks, /data-tsl-break|container-name: page/);
  const ownContainer = generateTesselaneCss({ responsive: { ...config.responsive, bodyContainer: "never" } }, [],
    { dom: true, responsiveBreaks: true });
  assert.doesNotMatch(ownContainer, /container-name: page/);
  assert.match(ownContainer, /@container page \(inline-size >= 900px\)/);
  assert.match(generateTesselaneCss({ responsive: { bodyContainer: "always" } }, []), /container-name: body/);

  const { tree, styles } = compileTesselaneTemplate([
    "Section[]", "  Layout1[]", '    "1",', '    R1[maxWidth="1280"]',
    '      Heading1[text-sm font-normal] "Title"',
    '      Detail[] "{Strong[text-red-500]x}{Mark[text-red-500]y}{Code[text-sm:lg ps-[2px] hover:text-blue-500]const}"',
  ].join("\n"));
  assert.ok([...styles.values()].some(style => style.bases.has("strong") && style.bases.has("mark")));
  assert.match(renderToStaticMarkup(renderTesselaneTree(tree)), /<code class="util-spacing" data-tsl-style="s\w+">const<\/code>/);
  const css = generateTesselaneCss(config, [], { dom: true, styleSets: styles.values() });
  for (const expected of [/font-size: [\d.]+cqi/, /padding-inline-start: 2px/, /:hover/, /@container page/]) {
    assert.match(css, expected);
  }
});

test("normalizes heading text and resolves cross-template collisions without editing HTML structure", () => {
  for (const [input, slug] of [
    [" About   US ", "about-us"], ["私たちについて", "私たちについて"], ["Ｗｅｂ＆１２", "web-12"],
    ["Café—No. 4", "café-no-4"], ["Cafe\u0301", "café"], ["!?💡", "heading"], ["  ", "heading"],
  ]) assert.equal(headingSlug(input), slug);

  const fragment = '<h2 class="ui-heading" id="service" data-tsl-heading="a service">A<!-- -->B</h2>' +
    '<h3 class="ui-heading" id="service-2" data-tsl-heading="b service-2">Service 2</h3>' +
    '<script>let text = \'<h2 id="service-3">fake</h2>\';</script>' +
    '<span aria-label=\'id="service-3"\' id="service">Manual</span>';
  assert.equal(assignPageHeadingIds(fragment), fragment.replace('id="service" data-', 'id="service-3" data-'));
  assert.throws(() => assignPageHeadingIds('<h1 class="ui-heading" id="same"></h1><p id="same"></p>'), /Duplicate explicit heading ID "same"/);
  assert.throws(() => compileTesselaneTemplate('Heading1[id="same"] "A"\nHeading2[id="same"] "B"'), /line 2.*Duplicate explicit heading ID/);
});

test("reserves manual IDs in actual SSG and Zero-JS output across templates and shared layout", async () => {
  const root = await headingProject(5173);
  try {
    await inProject(root, buildStaticSite);
    for (const file of ["index.html", "zero/index.html"]) {
      const html = await readFile(join(root, "dist", file), "utf8");
      const headings = [...html.matchAll(/<h([1-6]) class="ui ui-heading"[^>]* id="([^"]+)"/g)];
      assert.deepEqual(headings.map(match => Number(match[1])), headingLevels);
      assert.deepEqual(headings.map(match => match[2]), headingIds);
      if (file.includes("zero")) assert.doesNotMatch(html, /<script|modulepreload|data-tsl-ssg/);
    }
    const dir = join(root, "dist/assets");
    const files = await readdir(dir);
    const css = (await Promise.all(files.filter(name => name.endsWith(".css")).map(file => readFile(join(dir, file), "utf8")))).join("");
    assert.match(css, /@container page\s*\(inline-size\s*>=\s*900px\)/);
    const js = (await Promise.all(files.filter(name => name.endsWith(".js")).map(file => readFile(join(dir, file), "utf8")))).join("");
    assert.doesNotMatch(js, /sourceCodeLocationInfo|Unsupported inline function/);
  } finally {
    await removeTesselaneProject(root);
  }
});
