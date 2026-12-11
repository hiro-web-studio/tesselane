// TESSELANE DOM Button, Link, and Table: their DOM, attribute utilities,
// HTML content models, default CSS, and SSG / SSR / Zero-JS output.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneTree, tesselane } from "@tesselane/react/dom";
import { buildTesselaneTree, parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { resolveLucideIcon } from "../packages/tesselane/dist/core/lucide-icons.js";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";

const strip = (css) => css.replace(/\/\*![\s\S]*?\*\/\n/, "").replace(/:root, :host \{[^}]*\}\n|@property[^}]*\}\n/g, "");

function compile(source) {
  const styles = new Map();
  const result = compileTesselaneTemplate(source, { styles });
  const html = renderToStaticMarkup(renderTesselaneTree(result.tree));
  const { buttons, links, lists, tables } = result.tree;
  const css = strip(generateTesselaneCss(undefined, [], { dom: true, buttons, links, lists, tables, styleSets: styles.values() }));
  return { ...result, styles, html, css };
}

/** The runtime parser; Icon needs the static compiler, so runtime checks use templates without one. */
const runtime = (source) => renderToStaticMarkup(tesselane(Object.assign([source], { raw: [source] })));
const build = (source) => buildTesselaneTree(parseTesselaneDom(source), { resolveIcon: resolveLucideIcon });
/** The markup inside the row, without style IDs and SVG shapes. */
const inner = (html) => html.replace(/^[\s\S]*?<tsl-row[^>]*>/, "").replace(/<\/tsl-row>[\s\S]*$/, "")
  .replace(/ data-tsl-(?:style|heading)="[^"]*"/g, "").replace(/<svg([^>]*)>.*?<\/svg>/g, (_, attributes) =>
    `<svg${/ class="[^"]*"/.exec(attributes)?.[0] ?? ""}${/ aria-hidden="true"/.test(attributes) ? " aria-hidden" : ""}/>`);

// ---------------------------------------------------------------- Button

test("Button: one Cmp-UI, type=button by default, icon and text in source order", () => {
  const { html, tree } = compile([
    'Section[maxWidth="1280"]',
    '  Button[] "送信"',
    '  Button[flex-row gap-2] "{Icon[]mail}Contact"',
    '  Button[] "Contact{Icon[]arrow-right}"',
    '  Button[aria-label-送信] "{Icon[]send}"',
    '  Button[flex-col] "{Icon[]mail}お問い合わせ{Icon[]arrow-right}"',
    '  Button[] "{Icon[]mail} 余白あり"',
  ].join("\n"));
  const markup = inner(html);
  assert.equal(markup.match(/class="cmp-ui"/g).length, 6, "no Cmp-UI for the inner icons");
  assert.match(markup, /<div class="cmp-ui" data-tsl-idx="1"><button class="ui ui-button" type="button">送信<\/button><\/div>/);
  assert.match(markup, /<button class="ui ui-button util-spacing" type="button"><svg class="ui ui-icon" aria-hidden\/>Contact<\/button>/);
  assert.match(markup, /<button class="ui ui-button" type="button">Contact<svg class="ui ui-icon" aria-hidden\/><\/button>/);
  assert.match(markup, /<button class="ui ui-button" aria-label="送信" type="button"><svg class="ui ui-icon" aria-hidden\/><\/button>/);
  assert.match(markup, /<button class="ui ui-button" type="button"><svg class="ui ui-icon" aria-hidden\/>お問い合わせ<svg class="ui ui-icon" aria-hidden\/><\/button>/);
  // An intentional space stays in the text.
  assert.match(markup, /<svg class="ui ui-icon" aria-hidden\/> 余白あり<\/button>/);
  assert.equal(tree.buttons, true);
  // flex-row / flex-col are utilities, not attributes.
  assert.match(html, /<button class="ui ui-button" type="button" data-tsl-style="s[a-z0-9]+"><svg[^>]*>.*?<\/svg>お問い合わせ/);
});

test("Button attribute utilities: type, disabled, aria-label; explicit attributes stay", () => {
  const markup = inner(runtime([
    'Button[type-submit] "a"',
    'Button[type-reset disabled] "b"',
    'Button[aria-label-[メールを 送る]] "c"',
    'Button[aria-label="明示"] "d"',
    'Button[type="submit"] "e"',
  ].join("\n")));
  assert.match(markup, /<button class="ui ui-button" type="submit">a<\/button>/);
  assert.match(markup, /<button class="ui ui-button" type="reset" disabled="">b<\/button>/);
  assert.match(markup, /<button class="ui ui-button" aria-label="メールを 送る" type="button">c<\/button>/);
  assert.match(markup, /<button class="ui ui-button" aria-label="明示" type="button">d<\/button>/);
  assert.match(markup, /<button class="ui ui-button" type="submit">e<\/button>/);
  for (const [source, message] of [
    ['Button[type-submit type-reset] "a"', /type-submit and type-reset set type to different values/],
    ['Button[aria-label="a" aria-label-b] "a"', /aria-label-b conflicts with aria-label="a"/],
    ['Button[href-/a] "a"', /href-\/a is not a valid attribute on <button>/],
    ['Button[target-blank] "a"', /target-blank is not a valid attribute on <button>/],
    ['Button[aria-label-[ ]] "a"', /Invalid aria-label value/],
  ]) {
    assert.throws(() => build(source), message, source);
  }
});

test("Button text keeps the inline pipeline: br, wbr, responsive breaks, nesting, Ruby, Sup, Sub", () => {
  const markup = inner(renderToStaticMarkup(renderTesselaneTree(build([
    'Button[gap-2] "{Icon[]mail}一行目{br[]}二行目"',
    'Button[] "長い{wbr[]}単語{br[sp]}SP改行"',
    'Button[] "{Strong[]強調{Em[]入れ子}}と通常"',
    'Button[] "{Ruby[]漢字=かんじ}x{Sup[]2}H{Sub[]2}O"',
    'Button[] "{Strong[]単独}"',
  ].join("\n")))));
  // Each run of text with inline elements is one flex item (span); icons stay items of their own.
  assert.match(markup, /<button class="ui ui-button[^"]*" type="button"><svg class="ui ui-icon" aria-hidden\/><span>一行目<br\/>二行目<\/span><\/button>/);
  assert.match(markup, /<button class="ui ui-button" type="button"><span>長い<wbr\/>単語<br data-tsl-break="sp"\/>SP改行<\/span><\/button>/);
  assert.match(markup, /<span><strong>強調<em>入れ子<\/em><\/strong>と通常<\/span>/);
  assert.match(markup, /<span><ruby>漢字<rt>かんじ<\/rt><\/ruby>x<sup>2<\/sup>H<sub>2<\/sub>O<\/span>/);
  // A lone element or plain text needs no grouping.
  assert.match(markup, /<button class="ui ui-button" type="button"><strong>単独<\/strong><\/button>/);
  assert.doesNotMatch(markup, /<span class/);
});

test("Button content model: no Link, Button, or focusable descendants", () => {
  for (const [source, message] of [
    ['Button[] "a{Link[href-/x]b}"', /line 1: Button cannot contain a Link/],
    ['Button[] "{Strong[]{Link[href-/x]b}}"', /line 1: Button cannot contain a Link/],
  ]) {
    assert.throws(() => build(source), message, source);
  }
  assert.throws(() => runtime('Button[] "a"\n  Button[] "b"'), /line 2: Button: Direct child elements.*siblings/);
});

test("Button default CSS: overridable flex row, no surface, no width, focus and disabled kept", () => {
  const { css } = compile('Button[] "a"');
  assert.match(css, /:where\(tesselane-dom button\.ui-button\) \{\n {2}display: inline-flex;\n {2}flex-direction: row;\n {2}align-items: center;\n {2}justify-content: center;\n {2}gap: 0;\n {2}padding-block: 0;\n {2}padding-inline: 0;\n {2}border: 0;\n {2}font: inherit;\n\}/);
  // Color and background are the shared .ui rule (inherit / transparent).
  assert.match(css, /:where\(tesselane-dom \.ui\) \{\n {2}color: var\(--color, inherit\);\n {2}background-color: var\(--bg-color, transparent\);/);
  assert.doesNotMatch(css, /button[^{]*\{[^}]*(?:inline-size|outline|:disabled|appearance)/);
  assert.doesNotMatch(css, /\.cmp-ui[^{]*\{[^}]*(?:color|padding|border)/, "no design CSS on the Cmp-UI");
  assert.doesNotMatch(compile('Detail[] "a"').css, /button/);
});

// ---------------------------------------------------------------- Link

test("Link: text, icon, anchor, external, and target forms", () => {
  const markup = inner(renderToStaticMarkup(renderTesselaneTree(build([
    'Link[href-/about] "会社概要"',
    'Link[href-/contact] "{Icon[]mail}お問い合わせ"',
    'Link[href-#service] "サービス"',
    'Link[href-[https://example.com] target-blank] "外部"',
    'Link[href-[https://example.com/?q=1&x=2#top] target-blank rel-[noreferrer external]] "外部2"',
    'Link[href-mailto:info@example.com] "メール"',
    'Link[href-tel:0312345678] "電話"',
    'Link[href-[../docs/a%20b.html]] "相対"',
    'Link[href-[?page=2] target-self rel-next] "次へ"',
  ].join("\n")))));
  const anchors = [...markup.matchAll(/<div class="cmp-ui" data-tsl-idx="\d+">(<a [^>]*>)/g)].map((match) => match[1]);
  assert.deepEqual(anchors, [
    '<a class="ui ui-link" href="/about">',
    '<a class="ui ui-link" href="/contact">',
    '<a class="ui ui-link" href="#service">',
    '<a class="ui ui-link" href="https://example.com" target="_blank" rel="noopener">',
    '<a class="ui ui-link" href="https://example.com/?q=1&amp;x=2#top" target="_blank" rel="noreferrer external noopener">',
    '<a class="ui ui-link" href="mailto:info@example.com">',
    '<a class="ui ui-link" href="tel:0312345678">',
    '<a class="ui ui-link" href="../docs/a%20b.html">',
    '<a class="ui ui-link" href="?page=2" target="_self" rel="next">',
  ]);
  assert.match(markup, /<a class="ui ui-link" href="\/contact"><svg class="ui ui-icon" aria-hidden\/>お問い合わせ<\/a>/);
});

test("inline Link inside braces: an a in the paragraph, no Cmp-UI or wrapper, Heading IDs use its text", () => {
  const source = [
    'Section[maxWidth="1280"]',
    '  Detail[] "詳しくは{Link[href-/about]こちら}をご覧ください。"',
    '  Detail[] "{Link[href-/contact]{Icon[]mail}お問い合わせ}"',
    '  Detail[] "{Strong[]{Link[href-/about text-red-500]強調リンク}}"',
    '  Heading2[] "{Link[href-/news target-blank]最新}情報"',
  ].join("\n");
  const markup = inner(renderToStaticMarkup(renderTesselaneTree(build(source))));
  assert.match(markup, /<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">詳しくは<a class="ui ui-link" href="\/about">こちら<\/a>をご覧ください。<\/p><\/div>/);
  assert.match(markup, /<p class="ui ui-detail"><a class="ui ui-link" href="\/contact"><svg class="ui ui-icon" aria-hidden\/>お問い合わせ<\/a><\/p>/);
  assert.match(markup, /<p class="ui ui-detail"><strong><a class="ui ui-link text-red-500" href="\/about">強調リンク<\/a><\/strong><\/p>/);
  // The visible link text is part of the heading ID; href, target, and utilities are not.
  assert.match(markup, /<h2 class="ui ui-heading" id="最新情報"><a class="ui ui-link" href="\/news" target="_blank" rel="noopener">最新<\/a>情報<\/h2>/);
  assert.equal(markup.match(/class="cmp-ui"/g).length, 4);
  // The aggregated build classifies the inline link like other inline elements.
  const { html, styles } = compile('Section[maxWidth="1280"]\n  Detail[] "{Link[href-/a text-red-500 hover:text-blue-500]x}"');
  assert.match(html, /<a class="ui ui-link" href="\/a" data-tsl-style="s[a-z0-9]+">x<\/a>/);
  assert.equal(styles.size, 1);
  for (const set of styles.values()) assert.doesNotMatch(JSON.stringify(set), /href/);
});

test("composite Link: one a around the wrapper, inner Cmp-UIs kept, cqi reference unchanged", () => {
  const source = [
    'Section[maxWidth="1280"]',
    "  Link[href-/works/01]",
    "    +[gap-4]",
    '      Media[] "/work.webp"',
    '      Heading3[] "制作実績"',
    '      Detail[p-4] "説明"',
    '  Detail[p-4] "外"',
  ].join("\n");
  const { html, tree } = compile(source);
  const markup = inner(html);
  assert.equal(markup.match(/<a /g).length, 1);
  assert.match(markup, new RegExp('^<div class="wrapper" data-tsl-implicit="" data-tsl-flow="stack">' +
    '<div class="cmp-ui" data-tsl-idx="1"><a class="ui ui-link" href="/works/01" data-tsl-link="block">' +
    '<div class="wrapper util-spacing" data-tsl-flow="stack">' +
    '<div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media" src="/work.webp" alt=""/></div>' +
    '<div class="cmp-ui" data-tsl-idx="2"><h3 class="ui ui-heading" id="制作実績">制作実績</h3></div>' +
    '<div class="cmp-ui" data-tsl-idx="3"><p class="ui ui-detail util-spacing">説明</p></div>' +
    "</div></a></div>"));
  // The Detail inside the link and the one outside share one style set (same column cqi).
  const ids = [...html.matchAll(/<p class="ui ui-detail util-spacing" data-tsl-style="(s[a-z0-9]+)"/g)].map((match) => match[1]);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(tree.links, true);
  // UI written directly under a Link are numbered after the Link's index.
  assert.match(runtime('Link[href-/a]\n  Heading2[] "x"\n  Detail[] "y"'), /<a class="ui ui-link" href="\/a" data-tsl-link="block"><div class="cmp-ui" data-tsl-idx="1\/1"><h2[^>]*>x<\/h2><\/div><div class="cmp-ui" data-tsl-idx="1\/2"><p class="ui ui-detail">y<\/p><\/div><\/a>/);
});

test("Link content model and URL safety are diagnosed with the line", () => {
  for (const [source, message] of [
    ['Link[] "x"', /line 1: Link requires href-/],
    ['Link[href-[javascript:alert(1)]] "x"', /line 1: Link: Invalid href value "javascript:alert\(1\)"/],
    ['Link[href-[JaVaScRiPt:alert(1)]] "x"', /Invalid href value/],
    ['Link[href-[vbscript:x]] "x"', /Invalid href value/],
    ['Link[href-[data:text/html,x]] "x"', /Invalid href value/],
    ['Detail[] "{Link[href-[javascript:void(0)]]x}"', /line 1: Invalid href value/],
    ['Detail[] "{Link[]x}"', /line 1: Link requires href-/],
    ['Link[href-/a href-/b] "x"', /href-\/a and href-\/b set href to different values/],
    ['Link[href-/a target-new] "x"', /line 1: Link: Invalid target utility target-new/],
    ['Detail[] "{Link[href-/a target-new]x}"', /line 1: Invalid target utility target-new/],
    ['Link[href-/a type-submit] "x"', /type-submit is not a valid attribute on <a>/],
    ['Link[href-/a rel-[a"b]] "x"', /Invalid rel value|Missing closing bracket/],
    ['Link[href-/a] "{Link[href-/b]x}"', /line 1: Link cannot contain a Link descendant|Link cannot contain a Link/],
    ['Detail[] "{Link[href-/a]{Em[]{Link[href-/b]x}}}"', /line 1: Link cannot contain a Link descendant/],
    ['Link[href-/a] "x"\n  Detail[] "y"', /line 2: A Link with text cannot also have children/],
    ['Link[href-/a]\n  Button[] "x"', /line 2: Link cannot contain a Button/],
    ['Link[href-/a]\n  Link[href-/b] "x"', /line 2: Link cannot contain a Link/],
    ['Link[href-/a]\n  +[]\n    +[]\n      Detail[] "{Strong[]{Link[href-/b]x}}"', /line 4: Link cannot contain a Link/],
    ['Link[href-/a]\n  +[]\n    Detail[tabIndex="0"] "x"', /line 3: Link cannot contain an element with tabindex/],
    ['Link[href-/a]\n  +[tabIndex="-1"]\n    Detail[] "x"', /line 2: Link cannot contain an element with tabindex/],
    ['Link[href-/a]\n  Media[] "/clip.mp4"', /line 2: Link cannot contain <video controls>/],
    ['Link[href-/a]\n  Media[] "/clip.mp3"', /line 2: Link cannot contain <audio controls>/],
    ['Link[href-/a]\n  List[]\n    Li[]\n      Button[] "x"', /line 4: Link cannot contain a Button/],
  ]) {
    assert.throws(() => build(source), message, source);
  }
  // Players without controls are not interactive content.
  assert.match(runtime('Link[href-/a]\n  Media[controls-off muted autoplay loop playsinline] "/clip.mp4"'), /<a class="ui ui-link" href="\/a" data-tsl-link="block"><div class="cmp-ui" data-tsl-idx="1\/1"><video/);
});

test("Link default CSS: inherited color, no underline, a composite Link is a block", () => {
  const { css } = compile('Link[href-/a] "a"');
  assert.match(css, /:where\(tesselane-dom a\.ui-link\) \{\n {2}color: inherit;\n {2}text-decoration: none;\n\}/);
  assert.match(css, /:where\(tesselane-dom a\.ui-link\[data-tsl-link="block"\]\) \{\n {2}display: block;\n\}/);
  assert.doesNotMatch(css, /a\.ui-link[^{]*\{[^}]*outline/, "the focus indicator stays");
  assert.doesNotMatch(compile('Detail[] "a"').css, /ui-link/);
  // An inline Link alone also brings the rule.
  assert.match(compile('Detail[] "{Link[href-/a]x}"').css, /a\.ui-link/);
});

// ---------------------------------------------------------------- Table

test("Table: HTML table elements, no Cmp-UI or div between them, the Detail shorthand in cells", () => {
  const source = [
    'Section[maxWidth="1280"]',
    "  Table[]",
    '    Caption[] "料金表"',
    "    Colgroup[]",
    "      Col[span-2]",
    "      Col[]",
    "    Thead[]",
    "      Tr[]",
    '        Th[scope-col] "プラン"',
    '        Th[scope-col colspan-2] "料金"',
    "    Tbody[]",
    "      Tr[]",
    '        Th[scope-row] "ライト"',
    '        Td[] "{Strong[]1,000}円"',
    '        Td[rowspan-0 headers-[a b]] "月額"',
    "    Tfoot[]",
    "      Tr[]",
    '        Td[colspan-3] "税込"',
  ].join("\n");
  const { html, tree } = compile(source);
  const cell = (text) => `<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">${text}</p></div>`;
  assert.equal(inner(html),
    '<table data-tsl-table="">' +
    `<caption>${cell("料金表")}</caption>` +
    '<colgroup><col span="2"/><col/></colgroup>' +
    `<thead><tr><th scope="col">${cell("プラン")}</th><th scope="col" colSpan="2">${cell("料金")}</th></tr></thead>` +
    `<tbody><tr><th scope="row">${cell("ライト")}</th><td>${cell("<strong>1,000</strong>円")}</td>` +
    `<td rowSpan="0" headers="a b">${cell("月額")}</td></tr></tbody>` +
    `<tfoot><tr><td colSpan="3">${cell("税込")}</td></tr></tfoot>` +
    "</table>");
  assert.equal(tree.tables, true);
  assert.equal(runtime(source), html);
  // Th[] "x" is Th[] + Detail[] "x" in the AST.
  const th = parseTesselaneDom(source).children[0].children[0].children[2].children[0].children[0];
  assert.deepEqual([th.name, th.text, th.children.map((child) => [child.name, child.text])], ["Th", undefined, [["Detail", "プラン"]]]);
});

test("rows directly under Table get an explicit tbody in the tree (SSG, SSR, React agree)", () => {
  const source = 'Table[]\n  Caption[] "c"\n  Tr[]\n    Td[] "1"\n  Tr[]\n    Td[] "2"';
  const tree = build(source);
  const table = tree.children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual(table.children.map((child) => [child.tag, child.implicit ?? false, child.children.length]),
    [["caption", false, 1], ["tbody", true, 2]]);
  const markup = inner(runtime(source));
  assert.match(markup, /^<table data-tsl-table=""><caption>.*?<\/caption><tbody><tr><td>.*?<\/td><\/tr><tr><td>.*?<\/td><\/tr><\/tbody><\/table>$/);
  assert.doesNotMatch(markup, /data-tsl-implicit=""><tr|<tbody [^>]/);
});

test("cells hold wrappers, several UI, inline Strong / Icon / Link, and a Button with an icon", () => {
  const markup = inner(renderToStaticMarkup(renderTesselaneTree(build([
    "Table[]",
    "  Tr[]",
    '    Th[] "{Icon[]mail}{Strong[]窓口}"',
    "    Td[]",
    "      -[gap-2]",
    '        Detail[] "{Link[href-/contact]問い合わせ}"',
    '        Button[gap-2] "{Icon[]mail}送信"',
    '      Detail[] "補足"',
  ].join("\n")))));
  assert.match(markup, /<th><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail"><svg class="ui ui-icon" aria-hidden\/><strong>窓口<\/strong><\/p><\/div><\/th>/);
  assert.match(markup, /<td><div class="wrapper gap-2" data-tsl-flow="inline"><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail"><a class="ui ui-link" href="\/contact">問い合わせ<\/a><\/p><\/div><div class="cmp-ui" data-tsl-idx="2"><button class="ui ui-button gap-2" type="button"><svg class="ui ui-icon" aria-hidden\/>送信<\/button><\/div><\/div><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">補足<\/p><\/div><\/td>/);
});

test("table structure, order, counts, and attribute targets are diagnosed with the line", () => {
  for (const [source, message] of [
    ['Table[] "x"', /line 1: Table cannot contain text/],
    ['Table[]\n  Detail[] "x"', /line 2: Table contains only Caption\[\], Colgroup\[\], Thead\[\], Tbody\[\], Tr\[\], and Tfoot\[\]/],
    ['Table[]\n  +[]\n    Detail[] "x"', /line 2: Table contains only/],
    ['Table[]\n  Tr[]\n    Detail[] "x"', /line 3: Tr contains only Th\[\] and Td\[\]/],
    ['Table[]\n  Tbody[]\n    Td[] "x"', /line 3: Td must be a direct child of Tr\[\]/],
    ['Table[]\n  Colgroup[]\n    Detail[] "x"', /line 3: Colgroup contains only Col\[\]/],
    ['Table[]\n  Colgroup[]\n    Col[]\n      Detail[] "x"', /line 4: Col cannot have children/],
    ['Table[]\n  Colgroup[]\n    Col[] "x"', /line 3: Col cannot contain text/],
    ['Tr[]\n  Td[] "x"', /line 1: Tr must be a direct child of Table\[\], Thead\[\], Tbody\[\] or Tfoot\[\]/],
    ['Td[] "x"', /line 1: Td must be a direct child of Tr\[\]/],
    ['Caption[] "x"', /line 1: Caption must be a direct child of Table\[\]/],
    ['Table[]\n  Tr[]\n    Td[] "x"\n  Tbody[]', /line 4: Do not mix Tbody\[\] with Tr\[\]/],
    ['Table[]\n  Tbody[]\n  Tr[]\n    Td[] "x"', /line 3: Do not mix Tbody\[\] with Tr\[\]/],
    ['Table[]\n  Tr[]\n    Td[] "x"\n  Caption[] "c"', /line 4: Caption\[\] is out of order/],
    ['Table[]\n  Tfoot[]\n  Thead[]', /line 3: Thead\[\] is out of order/],
    ['Table[]\n  Thead[]\n  Colgroup[]', /line 3: Colgroup\[\] is out of order/],
    ['Table[]\n  Caption[] "a"\n  Caption[] "b"', /line 3: A Table has at most one Caption\[\]/],
    ['Table[]\n  Thead[]\n  Thead[]', /line 3: A Table has at most one Thead\[\]/],
    ['Table[]\n  Tbody[]\n  Tfoot[]\n  Tfoot[]', /line 4: A Table has at most one Tfoot\[\]/],
    ['Table[]\n  Tr[]\n    Th[]\n      Heading2[] "x"', /line 4: Th cannot contain a heading/],
    ['Table[]\n  Tr[]\n    Th[]\n      +[]\n        Heading3[] "x"', /line 5: Th cannot contain a heading/],
    ['Table[]\n  Tr[]\n    Th[]\n      +article[]\n        Detail[] "x"', /line 4: Th cannot contain sectioning content/],
    ['Table[]\n  Caption[]\n    Table[]', /line 3: Caption cannot contain a Table/],
    ['Table[]\n  Colgroup[span-2]\n    Col[]', /line 2: Colgroup: a Colgroup with span-N cannot contain Col\[\]/],
    ['Table[]\n  Tr[]\n    Td[colspan-0] "x"', /line 3: Td: Invalid colspan value "0"/],
    ['Table[]\n  Tr[]\n    Td[colspan-1001] "x"', /Invalid colspan value "1001"/],
    ['Table[]\n  Tr[]\n    Td[rowspan-65535] "x"', /Invalid rowspan value "65535"/],
    ['Table[]\n  Tr[]\n    Td[scope-col] "x"', /line 3: Td: scope-col is not a valid attribute on <td>/],
    ['Table[]\n  Tr[]\n    Th[scope-all] "x"', /Invalid scope value "all"/],
    ['Table[]\n  Tr[]\n    Th[colspan-2 colspan-3] "x"', /colspan-2 and colspan-3 set colspan to different values/],
    ['Table[]\n  Tr[colspan-2]\n    Td[] "x"', /line 2: Tr: colspan-2 is not a valid attribute on <tr>/],
    ['Table[span-2]', /line 1: Table: span-2 is not a valid attribute on <table>/],
    ['Detail[] "x"\n  Table[]', /line 2: Detail: Direct child elements.*siblings/],
  ]) {
    assert.throws(() => build(source), message, source);
  }
});

test("table utilities: classes and style sets on table elements, attributes excluded, no grid or container", () => {
  const { html, css, styles } = compile([
    'Section[maxWidth="1280"]',
    "  +[overflow-x-auto]",
    "    Table[text-sm]",
    "      Thead[bg-gray-100]",
    "        Tr[]",
    '          Th[p-2 colspan-2 scope-col text-start] "a"',
    "      Tr[]",
    '        Td[p-2 rowspan-2] "b"',
    '        Td[p-2] "c"',
  ].join("\n"));
  // React writes colSpan / rowSpan; HTML attribute names are case-insensitive.
  assert.match(html, /<div class="wrapper" data-tsl-flow="stack" data-tsl-style="s[a-z0-9]+"><table data-tsl-table="" data-tsl-style="s[a-z0-9]+"><thead data-tsl-style="s[a-z0-9]+"><tr><th class="util-spacing" colSpan="2" scope="col" data-tsl-style="s[a-z0-9]+">/);
  assert.match(html, /<td class="util-spacing" rowSpan="2" data-tsl-style="(s[a-z0-9]+)">[\s\S]*<td class="util-spacing" data-tsl-style="\1">/, "attribute values do not split style sets");
  assert.match(css, /table:where\(\[data-tsl-style="s[a-z0-9]+"\]\) \{\n {2}font-size:/);
  assert.match(css, /:where\(\[data-tsl-style="s[a-z0-9]+"\]\) \{\n {2}overflow-inline: auto;/);
  assert.match(css, /thead:where\(\[data-tsl-style="s[a-z0-9]+"\]\) \{\n {2}--tsl-bg-color: var\(--color-gray-100\);/);
  for (const set of styles.values()) assert.doesNotMatch(JSON.stringify(set), /colspan|rowspan|scope/);
  assert.doesNotMatch(css, /(?:table|th|td|tr)[^{]*\{[^}]*(?:display: grid|container-type)/);
});

test("table default CSS: full width, collapsed borders, reset cells, native table layout", () => {
  const { css } = compile('Table[]\n  Tr[]\n    Td[] "a"');
  assert.match(css, /:where\(tesselane-dom table\[data-tsl-table\]\) \{\n {2}inline-size: 100%;\n {2}border-collapse: collapse;\n\}/);
  assert.match(css, /:where\(tesselane-dom table\[data-tsl-table\] > :is\(thead, tbody, tfoot\) > tr > :is\(th, td\)\) \{\n {2}padding-block: 0;\n {2}padding-inline: 0;\n {2}text-align: start;\n {2}vertical-align: middle;\n\}/);
  assert.match(css, /:where\(tesselane-dom table\[data-tsl-table\] > :is\(thead, tbody, tfoot\) > tr > th\) \{\n {2}font-weight: inherit;\n\}/);
  assert.doesNotMatch(css, /:where\(tesselane-dom (?:table|:is\(th, td\)|th)\) \{[^}]*(?:table-layout|overflow|display)/);
  assert.doesNotMatch(compile('Detail[] "a"').css, /border-collapse|:is\(th, td\)/);
});

// ---------------------------------------------------------------- Integration

test("SSG, SSR, and Zero-JS share the markup; Zero-JS adds no script; CSS only for used UIs", async (t) => {
  const template = [
    'import { tesselane } from "@tesselane/react/dom";',
    "export default function Page() {",
    "  return tesselane`",
    '    Section[maxWidth="1280"]',
    "      List[flex flex-col:row gap-4 list-none]",
    "        Li[]",
    "          Link[href-/works/01]",
    "            +[gap-2]",
    '              Heading3[] "実績1"',
    '              Detail[] "説明"',
    "      Table[]",
    "        Tr[]",
    '          Th[scope-row] "窓口"',
    "          Td[]",
    '            Button[gap-2] "{Icon[]mail}送信"',
    '      Detail[] "詳しくは{Link[href-/about]こちら}"',
    "  `;",
    "}",
  ].join("\n");
  const plain = 'import { tesselane } from "@tesselane/react/dom"; export default function Page() { return tesselane`Detail[] "plain"`; }';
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
  assert.match(ssg, /<ul class="util-spacing" data-tsl-list="" data-tsl-style="s[a-z0-9]+"><li><div class="cmp-ui" data-tsl-idx="1"><a class="ui ui-link" href="\/works\/01" data-tsl-link="block"><div class="wrapper util-spacing"/);
  assert.match(ssg, /<table data-tsl-table=""><tbody><tr><th scope="row"><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">窓口<\/p><\/div><\/th><td><div class="cmp-ui" data-tsl-idx="1"><button class="ui ui-button util-spacing" type="button" data-tsl-style="s[a-z0-9]+"><svg/);
  assert.match(ssg, /詳しくは<a class="ui ui-link" href="\/about">こちら<\/a>/);
  assert.doesNotMatch(zero, /<script|modulepreload/);
  const asset = /href="(\/assets\/[^"]+\.css)"/.exec(ssg)[1];
  const css = (await read(asset.slice(1))).replace(/\s+/g, "");
  // The minifier may reorder declarations: check each rule's selector and a declaration.
  for (const [selector, declaration] of [
    [":where(tesselane-dombutton.ui-button){", "display:inline-flex"],
    [":where(tesselane-doma.ui-link){", "text-decoration:none"],
    [":where(tesselane-domul[data-tsl-list]){", "list-style-type:disc"],
    [":where(tesselane-domtable[data-tsl-table]){", "border-collapse:collapse"],
  ]) assert.ok(css.split(selector)[1]?.split("}")[0].includes(declaration), selector);

  // A project without these UIs gets none of their rules.
  const bare = await createTesselaneProject({ "src/routes/index.tsx": plain });
  t.after(() => removeTesselaneProject(bare));
  await inProject(bare, buildStaticSite);
  const bareHtml = await readFile(join(bare, "dist/index.html"), "utf8");
  const bareCss = await readFile(join(bare, "dist", /href="(\/assets\/[^"]+\.css)"/.exec(bareHtml)[1]), "utf8");
  assert.doesNotMatch(bareCss, /ui-button|ui-link|list-style|border-collapse/);
});
