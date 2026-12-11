// TESSELANE DOM foundation: inline utility text, utilities and attributes on
// the UI element (the Cmp-UI is a bare hydration-boundary div), and attribute
// utilities.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneTree, tesselane } from "@tesselane/react/dom";
import {
  acceptsAttribute,
  applyAttributeUtilities,
  attributeUtilities,
  buildTesselaneTree,
  parseTesselaneDom,
} from "../packages/tesselane/dist/dom/index.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { createCssContext, generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { checkStaticSite } from "../packages/tesselane/dist/core/check.js";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";

const strip = (css) => css.replace(/\/\*![\s\S]*?\*\/\n/, "").replace(/:root, :host \{[^}]*\}\n|@property[^}]*\}\n/g, "");

function compile(source, options = {}) {
  const styles = new Map();
  const result = compileTesselaneTemplate(source, { styles, ...options });
  const html = renderToStaticMarkup(renderTesselaneTree(result.tree));
  const css = strip(generateTesselaneCss(options.config, [], { dom: true, styleSets: styles.values() }));
  return { ...result, html, css };
}

/** The runtime parser (no aggregation). */
const runtime = (source) => renderToStaticMarkup(tesselane(Object.assign([source], { raw: [source] })));

/** Rules of one style id: `selector { body }` pairs (base rules). */
const rulesOf = (css, id) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .filter(([, selector]) => selector.includes(`"${id}"`)).map(([, selector, body]) => [selector.trim(), body.trim()]);

// --- inline utility text -----------------------------------------------------

test("inline utility text: structure, aggregation, and the runtime parser", () => {
  const source = 'Section[maxWidth="1280"]\n  Detail[text-base] "ここに{[font-bold text-red-500]テキスト}と{[text-blue-500]文章}が入る"';
  const { html, css, tree } = compile(source);
  const inline = [...html.matchAll(/<span class="ui-inline" data-tsl-style="(s[a-z0-9]+)">([^<]+)<\/span>/g)];
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail" data-tsl-style="s[a-z0-9]+">ここに<span class="ui-inline" data-tsl-style="s[a-z0-9]+">テキスト<\/span>と<span class="ui-inline" data-tsl-style="s[a-z0-9]+">文章<\/span>が入る<\/p><\/div>/);
  assert.deepEqual(inline.map((match) => match[2]), ["テキスト", "文章"]);
  assert.deepEqual(rulesOf(css, inline[0][1]), [[`.ui-inline:where([data-tsl-style="${inline[0][1]}"])`,
    "--tsl-text-color: var(--color-red-500);\n  color: var(--tsl-text-color);\n  font-weight: 700;"]]);
  // The tree keeps the pieces in order; nothing structural is added.
  const ui = tree.children[0].children[0].children[0].children[0].children[0].children[0].children[0];
  assert.equal(ui.tag, "p");
  assert.equal(ui.role, "ui");
  assert.deepEqual(ui.content.map((piece) => typeof piece === "string" ? piece : piece.tag + "." + piece.role), ["ここに", "span.inline", "と", "span.inline", "が入る"]);
  assert.equal(ui.text, undefined);
  assert.equal(html.match(/<(?:tsl-column|tsl-row|div)\b/g).length, 4, "column, row, wrapper, and Cmp-UI: nothing added for inline text");
  // The runtime parser builds the same structure with the written classes.
  assert.match(runtime(source), /<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail text-base">ここに<span class="ui-inline font-bold text-red-500">テキスト<\/span>と<span class="ui-inline text-blue-500">文章<\/span>が入る<\/p><\/div>/);
});

test("inline text shares style sets and follows the column, SP:PC, and arbitrary values", () => {
  const { html, css } = compile([
    "Section[]",
    "  Layout1[]",
    '    "1 2",',
    '    R1[maxWidth="1280"]',
    '      Detail[] "a{[font-bold]b}c{[font-bold]d}"',
    '      Heading2[] "{[text-xl:2xl p-[calc(1rem_+_2px)] ps-2]x}"',
    '    R2[maxWidth="1408"]',
    '      Button[] "{[text-xl]y}{[font-bold]z}"',
  ].join("\n"));
  const ids = [...html.matchAll(/class="ui-inline[^"]*" data-tsl-style="(s[a-z0-9]+)">(.)</g)].map((match) => [match[2], match[1]]);
  const id = Object.fromEntries(ids);
  assert.equal(id.b, id.d, "same classes, one style set");
  assert.equal(id.b, id.z, "width-independent sets are shared across columns");
  assert.match(css, new RegExp(`\\.ui-inline:where\\(\\[data-tsl-style="${id.x}"\\]\\) \\{\\s+font-size: 1\\.5625cqi;`));
  assert.match(css, new RegExp(`\\.ui-inline:where\\(\\[data-tsl-style="${id.y}"\\]\\) \\{\\s+font-size: 1\\.420455cqi;`));
  assert.match(css, new RegExp(`@container body \\(inline-size >= 64rem\\) \\{[\\s\\S]*\\.ui-inline:where\\(\\[data-tsl-style="${id.x}"\\]\\) \\{\\s+font-size: 1\\.875cqi;`));
  assert.match(css, new RegExp(`\\.util-spacing:where\\([^)]*"${id.x}"[^)]*\\) \\{\\s+padding: calc\\(1rem \\+ 2px\\);\\s+padding-inline-start: 0\\.625cqi;`));
  assert.match(html, /class="ui-inline util-spacing" data-tsl-style/);
});

test("inline text keeps text, whitespace, symbols, and escaping", () => {
  const { html } = compile('Section[maxWidth="1280"]\n  Detail[] "  a {b} } {  \\u007b[not markup]\\u007d  <b>&amp;</b>\\n{[font-bold]\\"q\\"}  "');
  assert.match(html, /<p class="ui ui-detail"> {2}a \{b\} \} \{ {2}\{\[not markup\]\} {2}&lt;b&gt;&amp;amp;&lt;\/b&gt;\n<span class="ui-inline" data-tsl-style="s[a-z0-9]+">&quot;q&quot;<\/span> {2}<\/p>/);
  // A text without inline markup keeps its single text node.
  const plain = parseTesselaneDom('Detail[] "a {b} c"').children[0];
  assert.deepEqual([plain.text, plain.inline], ["a {b} c", undefined]);
  const tree = buildTesselaneTree(parseTesselaneDom('Detail[] "plain"'));
  assert.equal(JSON.stringify(tree).includes('"content"'), false);
});

test("invalid inline text is diagnosed", () => {
  for (const [text, message] of [
    ['x{[font-bold]y', /Inline text needs a closing }/],
    ['x{[font-bold y}', /needs a closing \] after its classes/],
    ['{[a]{[b]c}', /Inline text needs a closing }/],
    ['{[]x}', /needs at least one class/],
    ['{[a]}', /cannot be empty/],
    ['{[id=\\"x\\"]y}', /takes classes only/],
    ['{[disabled]y}', /attribute utility; inline text takes CSS classes only/],
    ['{[p-[1px]x}', /Invalid attribute or class token/],
  ]) {
    assert.throws(() => parseTesselaneDom(`Detail[] "${text}"`) && buildTesselaneTree(parseTesselaneDom(`Detail[] "${text}"`)), message, text);
  }
  assert.throws(() => parseTesselaneDom('Media[] "{[a]b}"'), /Inline text is supported in Heading, Detail, and Button/);
});

// --- utilities on the UI element ------------------------------------------------------

test("Media: default object-fit / object-position, overrides on the image", () => {
  const { html, css } = compile('Section[maxWidth="1280"]\n  Media[p-4 object-contain object-top rounded-lg] src="/images/01.webp"\n  Media[] src="/images/02.webp"');
  assert.match(css, /:where\(tesselane-dom \.ui-media\) \{\n {2}display: block;\n {2}inline-size: 100%;\n\}/);
  assert.match(css, /:where\(tesselane-dom :is\(img, video\)\.ui-media\) \{\n {2}block-size: auto;\n {2}object-fit: cover;\n {2}object-position: 50% 50%;\n\}/);
  // Every utility, padding and radius included, is written on the image itself.
  const [, id] = /<div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media util-spacing util-radius" src="\/images\/01.webp" alt="" data-tsl-style="(s[a-z0-9]+)"\/><\/div>/.exec(html);
  assert.deepEqual(rulesOf(css, id), [
    [`.util-spacing:where([data-tsl-style="${id}"])`, "padding: 1.25cqi;"],
    [`.util-radius:where([data-tsl-style="${id}"])`, "border-radius: 0.5rem;"],
    [`.ui:where([data-tsl-style="${id}"])`, "object-fit: contain;\n  object-position: top;"],
  ]);
  // The override (0,1,0) beats the zero-specificity default without !important.
  assert.doesNotMatch(css, /!important/);
  assert.match(html, /<img class="ui ui-media" src="\/images\/02.webp" alt=""\/>/);
});

test("Media targets with SP:PC and on other UIs", () => {
  const { html, css } = compile('Section[maxWidth="1280"]\n  Media[object-contain:cover object-top:center p-2:4] src="/a.webp"\n  Detail[object-contain] "x"');
  const [, image] = /<img class="ui ui-media util-spacing" src="\/a.webp" alt="" data-tsl-style="(s[a-z0-9]+)"/.exec(html);
  const detail = /<p class="ui ui-detail" data-tsl-style="(s[a-z0-9]+)"/.exec(html)[1];
  const pc = css.slice(css.indexOf("@container body"));
  assert.match(pc, new RegExp(`\\.ui:where\\(\\[data-tsl-style="${image}"\\]\\) \\{\\s+object-fit: cover;\\s+object-position: center;`));
  assert.match(pc, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${image}"\\]\\) \\{\\s+padding: 1\\.25cqi;`));
  // Other UIs take the same utility on their own element.
  assert.deepEqual(rulesOf(css, detail), [[`.ui:where([data-tsl-style="${detail}"])`, "object-fit: contain;"]]);
});

// --- attribute utilities ----------------------------------------------------------

test("attribute utilities become attributes on the element that accepts them", () => {
  const { html, css, tree } = compile('Section[maxWidth="1280"]\n  Button[p-4 type-submit disabled] "送信"\n  Media[loading-lazy decoding-async] src="/images/01.webp"\n  Button[type-reset] "r"');
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><button class="ui ui-button util-spacing" type="submit" disabled="" data-tsl-style="s[a-z0-9]+">送信<\/button><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="2"><img class="ui ui-media" src="\/images\/01.webp" alt="" loading="lazy" decoding="async"\/><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="3"><button class="ui ui-button" type="reset">/);
  // Not classes, no CSS.
  assert.doesNotMatch(html, /class="[^"]*(?:type-|disabled|loading-|decoding-)/);
  assert.doesNotMatch(css, /type-submit|disabled|loading-lazy|decoding-async/);
  // A boolean attribute is an empty string in the tree, `true` for React.
  const button = tree.children[0].children[0].children[0].children[0].children[0].children[0].children[0];
  assert.equal(button.tag, "button");
  assert.equal(button.attributes.disabled, "");
  // The runtime parser writes the same attributes.
  assert.match(runtime('Button[p-4 type-submit disabled] "送信"'), /<div class="cmp-ui" data-tsl-idx="1"><button class="ui ui-button p-4" type="submit" disabled="">/);
});

test("attribute utility conflicts, targets, and explicit attributes", () => {
  const build = (source) => buildTesselaneTree(parseTesselaneDom(source));
  for (const [source, message] of [
    ['Button[type-submit type-button] "x"', /Button: type-submit and type-button set type to different values/],
    ['Button[type-reset type="submit"] "x"', /Button: type-reset conflicts with type="submit"/],
    ['Media[loading-lazy loading-eager] src="a"', /loading-lazy and loading-eager set loading/],
    ['Media[decoding-sync decoding="async"] src="a"', /decoding-sync conflicts with decoding="async"/],
    ['Detail[disabled] "x"', /line 1: Detail: disabled is not a valid attribute on <p>\./],
    ['Button[target-blank] "x"', /target-blank is not a valid attribute on <button>/],
    ['Button[type-text] "x"', /type-text is not a valid attribute on <button>/],
    ['Heading2[loading-lazy] "x"', /loading-lazy is not a valid attribute on <h2>/],
    ['Media[disabled] src="a"', /disabled is not a valid attribute on <img>/],
  ]) {
    assert.throws(() => build(source), message, source);
  }
  // Repeated and agreeing declarations are one attribute.
  assert.match(JSON.stringify(build('Button[type-submit type-submit type="submit"] "x"')), /"type":"submit"/);
  // Unknown values and variants are ordinary classes, as before.
  assert.match(runtime('Button[type-checkbox md:disabled] "x"'), /class="ui ui-button type-checkbox md:disabled"/);
  // Structural elements keep such tokens as classes.
  assert.match(runtime('Section[disabled]\n  Detail[] "x"'), /<section class="disabled">/);
  // A css.rules class of the same name stays a class.
  const config = { rules: { disabled: { opacity: "0.5" } } };
  const { html } = compile('Section[maxWidth="1280"]\n  Detail[disabled] "x"\n  Button[disabled type-button] "y"', { config, resolve: createCssContext(config).resolve });
  assert.match(html, /<p class="ui ui-detail disabled"/);
  assert.match(html, /<button class="ui ui-button disabled" type="button"/);
});

test("the attribute resolver serves future UIs only where HTML allows", () => {
  assert.equal(attributeUtilities.get("target-blank").value, "_blank");
  assert.deepEqual(attributeUtilities.get("required"), { attribute: "required", value: "", boolean: true });
  const accepts = (tag, token) => acceptsAttribute(tag, attributeUtilities.get(token));
  for (const [tag, token] of [["input", "type-text"], ["input", "type-email"], ["input", "type-password"], ["input", "type-number"],
    ["input", "required"], ["input", "readonly"], ["input", "multiple"], ["select", "multiple"], ["textarea", "readonly"],
    ["a", "target-blank"], ["a", "target-self"], ["a", "target-parent"], ["a", "target-top"], ["button", "disabled"]]) {
    assert.ok(accepts(tag, token), `${token} on <${tag}>`);
  }
  for (const [tag, token] of [["button", "target-blank"], ["div", "target-blank"], ["button", "type-text"], ["img", "disabled"],
    ["a", "disabled"], ["span", "required"], ["textarea", "multiple"]]) {
    assert.ok(!accepts(tag, token), `${token} not on <${tag}>`);
  }
  assert.deepEqual(applyAttributeUtilities(["p-4", "target-blank", "x"], ["a"]), { attributes: [{ target: "_blank" }], classes: ["p-4", "x"] });
  assert.deepEqual(applyAttributeUtilities(["required", "type-email"], ["div", "input"]).attributes, [{}, { required: "", type: "email" }]);
  // No event handlers, values, or reserved names can be produced.
  for (const token of ["onclick-alert", "href-x", "data-tsl-style-x", "src-a", "style-x"]) assert.equal(attributeUtilities.has(token), false);
});

// --- framework ----------------------------------------------------------------------

test("SSG, SSR, hydration markup, and Zero-JS pages share the new output", async (t) => {
  const template = [
    'import { tesselane } from "@tesselane/react/dom";',
    "export default function Page() {",
    "  return tesselane`",
    '    Section[maxWidth="1280"]',
    '      Detail[] "a {[font-bold text-red-500]b} \\\\u007b[c]\\\\u007d"',
    '      Media[object-contain loading-lazy] src="/a.webp"',
    '      Button[type-submit disabled p-2:4] "send"',
    "  `;",
    "}",
  ].join("\n");
  const root = await createTesselaneProject({
    "src/routes/index.tsx": template,
    "src/routes/live.tsx": template,
    "src/routes/live.server.ts": 'export const render = "server";',
    "src/routes/document.tsx": template,
    "src/routes/document.server.ts": 'export const hydration = "none";',
  });
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  const read = (file) => readFile(join(root, "dist", file), "utf8");
  const ssg = await read("index.html");
  const zero = await read("document/index.html");
  const { handler } = await import(pathToFileURL(join(root, "dist/server/entry.mjs")).href);
  const ssr = await (await handler(new Request("http://tesselane.local/live"))).text();
  const body = (html) => /<section[\s\S]*<\/section>/.exec(html)[0];
  assert.equal(body(ssr), body(ssg));
  assert.equal(body(zero), body(ssg));
  for (const pattern of [
    /a <span class="ui-inline" data-tsl-style="s[a-z0-9]+">b<\/span> \{\[c\]\}/,
    /<img class="ui ui-media" src="\/a.webp" alt="" loading="lazy" data-tsl-style="s[a-z0-9]+"\/>/,
    /<div class="cmp-ui" data-tsl-idx="3"><button class="ui ui-button util-spacing" type="submit" disabled="" data-tsl-style="s[a-z0-9]+"/,
  ]) {
    assert.match(ssg, pattern);
  }
  assert.doesNotMatch(zero, /<script|modulepreload/);
  const asset = /href="(\/assets\/[^"]+\.css)"/.exec(ssg)[1];
  const css = (await read(asset.slice(1))).replace(/\s+/g, "");
  assert.match(css, /\.ui-inline:where\(\[data-tsl-style=s[a-z0-9]+\]\)\{[^}]*font-weight:700/);
  assert.match(css, /\.ui:where\(\[data-tsl-style=s[a-z0-9]+\]\)\{object-fit:contain\}/);
  assert.match(css, /\.cmp-ui(?:,[^)]*)?\)\{display:contents\}/);
  assert.match(css, /object-fit:cover;object-position:50%50%/);
  await inProject(root, checkStaticSite);
});

// --- Cmp-UI as a hydration boundary ------------------------------------------

test("the Cmp-UI is a bare div: utilities, attributes, and style sets go to the UI", () => {
  const source = [
    'Section[maxWidth="1280"]',
    '  Heading2[p-4 text-xl id="h" role="doc-subtitle" aria-level="2"] "見出し"',
    '  Detail[m-2 bg-red-500 data-k="d"] "本文"',
    '  Media[p-4 rounded-lg aspect-square loading-lazy] src="/a.webp" alt="写真"',
    '  Button[p-4 hover:bg-blue-500 focus:ring-2 type-submit disabled tabIndex="0" aria-label="送る"] "送信"',
  ].join("\n");
  const { html, styles } = compile(source);
  const cmp = [...html.matchAll(/<div class="cmp-ui"([^>]*)>/g)].map((match) => match[1]);
  assert.deepEqual(cmp, [' data-tsl-idx="1"', ' data-tsl-idx="2"', ' data-tsl-idx="3"', ' data-tsl-idx="4"'], "only the structural index");
  assert.doesNotMatch(html, /cmp-ui-|class="cmp-ui [^"]/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading util-spacing" id="h" role="doc-subtitle" aria-level="2" data-tsl-style="s[a-z0-9]+">見出し<\/h2><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="2"><p class="ui ui-detail util-spacing" data-k="d" data-tsl-style="s[a-z0-9]+">本文<\/p><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="3"><img class="ui ui-media util-spacing util-radius" src="\/a.webp" alt="写真" loading="lazy" data-tsl-style="s[a-z0-9]+"\/><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="4"><button class="ui ui-button util-spacing" tabindex="0" aria-label="送る" type="submit" disabled="" data-tsl-style="s[a-z0-9]+">送信<\/button><\/div>/);
  assert.equal(styles.size, 4);
  // The runtime parser builds the same elements with the written classes.
  const live = runtime(source);
  assert.deepEqual([...live.matchAll(/<div class="cmp-ui"([^>]*)>/g)].map((match) => match[1]), cmp);
  assert.match(live, /<button class="ui ui-button p-4 hover:bg-blue-500 focus:ring-2" tabindex="0" aria-label="送る" type="submit" disabled="">送信<\/button>/);
  assert.equal(live.replace(/ class="[^"]*"| data-tsl-style="[^"]*"/g, ""), html.replace(/ class="[^"]*"| data-tsl-style="[^"]*"/g, ""));
});

test("base CSS: display: contents on the Cmp-UI, UA styles kept on the UI", () => {
  const { css } = compile('Section[]\n  Detail[] "x"');
  assert.match(css, /:where\(tesselane-dom \.cmp-ui, tesselane-dom picture\[data-tsl-media\]\) \{\n {2}display: contents;\n\}/);
  // The Button default rule ships only with templates that use a Button.
  assert.doesNotMatch(css, /button/);
  assert.match(strip(generateTesselaneCss(undefined, [], { dom: true, buttons: true })),
    /:where\(tesselane-dom button\.ui-button\) \{\n {2}display: inline-flex;\n {2}flex-direction: row;\n {2}align-items: center;\n {2}justify-content: center;\n {2}gap: 0;\n {2}padding-block: 0;\n {2}padding-inline: 0;\n {2}border: 0;\n {2}font: inherit;\n\}/);
  assert.match(css, /:where\(tesselane-dom\.tesselane, tesselane-dom :is\(\.row, \.wrapper, \.ui\)\) \{\n {2}box-sizing: border-box;/);
  assert.doesNotMatch(css, /cmp-ui-|\.cmp-ui[^)]*\) \{\n {2}(?!display)/);
});

test("UI style sets are shared across UI types and stay deterministic", () => {
  const { html, css, styles } = compile([
    'Section[maxWidth="1280"]',
    '  Heading2[p-4 rounded-lg] "a"',
    '  Detail[rounded-lg p-4 p-4] "b"',
    '  Media[p-4 rounded-lg] src="/1.webp"',
    '  Button[p-4 rounded-lg] "c"',
    '  Detail[aspect-square] "d"',
    '  Media[aspect-square] src="/2.webp"',
  ].join("\n"));
  const ids = [...html.matchAll(/data-tsl-style="(s[a-z0-9]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids.slice(0, 4)).size, 1, "one set for the same utilities on any UI");
  // An image aspect ratio needs its sizing declarations, so it is its own set.
  assert.notEqual(ids[4], ids[5]);
  assert.equal(styles.size, 3);
  assert.deepEqual(rulesOf(css, ids[5]), [[`.ui:where([data-tsl-style="${ids[5]}"])`, "aspect-ratio: 1 / 1;\n  inline-size: 100%;\n  block-size: auto;"]]);
  assert.deepEqual(rulesOf(css, ids[4]), [[`.ui:where([data-tsl-style="${ids[4]}"])`, "aspect-ratio: 1 / 1;"]]);
  assert.equal(css.match(/padding: 1\.25cqi;/g).length, 1, "no duplicate CSS per UI type");
  assert.equal(compile('Section[maxWidth="1280"]\n  Button[rounded-lg p-4] "z"').html.match(/data-tsl-style="(s[a-z0-9]+)"/)[1], ids[0]);
});

test("UI sets follow variants, SP:PC, column cqi, and arbitrary values", () => {
  const { html, css } = compile([
    "Section[]",
    "  Layout1[]",
    '    "1 2",',
    '    R1[maxWidth="1280"]',
    '      Media[p-4 hover:object-cover dark:object-top object-contain:fill object-[25%_75%] aspect-[3/2]] src="/1.webp"',
    '      Button[focus:ring-2 hover:bg-blue-500] "b"',
    '    R2[maxWidth="1408"]',
    '      Media[p-4 hover:object-cover dark:object-top object-contain:fill object-[25%_75%] aspect-[3/2]] src="/2.webp"',
    '      Media[hover:object-cover dark:object-top object-contain:fill object-[25%_75%] aspect-[3/2]] src="/3.webp"',
  ].join("\n"));
  const ids = [...html.matchAll(/<img[^>]* data-tsl-style="(s[a-z0-9]+)"/g)].map((match) => match[1]);
  assert.notEqual(ids[0], ids[1], "the padding depends on the column");
  const ui = ids[2];
  assert.match(css, new RegExp(`\\.ui:where\\([^{]*"${ui}"[^{]*\\) \\{\\s+aspect-ratio: 3/2;\\s+object-fit: contain;\\s+object-position: 25% 75%;\\s+inline-size: 100%;\\s+block-size: auto;`));
  // hover and focus refer to the UI element itself.
  assert.match(css, new RegExp(`@media \\(hover: hover\\) \\{\\n\\.ui:where\\([^{]*"${ui}"[^{]*\\):hover \\{\\s+object-fit: cover;`));
  assert.match(css, /\.ui:where\(\[data-tsl-style="s[a-z0-9]+"\]\):focus \{\s+--tsl-ring-shadow/);
  assert.doesNotMatch(css, /\.cmp-ui[^{]*:(?:hover|focus)|cmp-ui-/, "no state through the Cmp-UI");
  assert.match(css, new RegExp(`@media \\(prefers-color-scheme: dark\\) \\{\\n\\.ui:where\\([^{]*"${ui}"[^{]*\\) \\{\\s+object-position: top;`));
  assert.match(css, new RegExp(`@container body[^{]+\\{\\n\\.ui:where\\([^{]*"${ui}"[^{]*\\) \\{\\s+object-fit: fill;`));
  // The runtime parser writes every utility on the image.
  assert.match(runtime('Media[p-4 object-contain md:object-top aspect-square:video] src="/1.webp"'),
    /<div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media p-4 object-contain md:object-top aspect-square:video"/);
});
