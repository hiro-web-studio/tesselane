// TESSELANE DOM lists: `List[]` / `List[ul]` / `List[ol]` / `List[dl]` with
// `Li[]` (`Dt[]` / `Dd[]`) items. Quoted item text is a Detail; UI and
// wrappers inside an item use the existing Cmp-UI / UI and wrapper rules.
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneTree, tesselane } from "@tesselane/react/dom";
import { buildTesselaneTree, parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { createCssContext, generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";

const strip = (css) => css.replace(/\/\*![\s\S]*?\*\/\n/, "").replace(/:root, :host \{[^}]*\}\n|@property[^}]*\}\n/g, "");

function compile(source, options = {}) {
  const styles = new Map();
  const result = compileTesselaneTemplate(source, { styles, ...options });
  const html = renderToStaticMarkup(renderTesselaneTree(result.tree));
  const css = strip(generateTesselaneCss(undefined, [], {
    dom: true, lists: result.tree.lists, styleSets: styles.values(),
  }));
  return { ...result, styles, html, css };
}

const runtime = (source) => renderToStaticMarkup(tesselane(Object.assign([source], { raw: [source] })));
/** The list markup only (inside the row). */
const lists = (html) => html.replace(/^[\s\S]*?<tsl-row[^>]*>/, "").replace(/<\/tsl-row>[\s\S]*$/, "");
const bare = (html) => html.replace(/ data-tsl-(?:style|idx)="[^"]*"/g, "");
const item = (text, index = 1) => `<div class="cmp-ui" data-tsl-idx="${index}"><p class="ui ui-detail">${text}</p></div>`;

test("List[] / List[ul] / List[ol] / List[dl]: the list element, its items, and the Detail shorthand", () => {
  const source = [
    'Section[maxWidth="1280"]',
    "  List[]",
    '    Li[] "項目1"',
    "    Li[]",
    '      Detail[] "項目2"',
    "  List[ul]",
    '    Li[] "a"',
    "  List[ol]",
    '    Li[] "手順1"',
    "  List[dl]",
    '    Dt[] "用語"',
    '    Dd[] "説明"',
  ].join("\n");
  const { html, tree } = compile(source);
  assert.equal(lists(html),
    `<ul data-tsl-list=""><li>${item("項目1")}</li><li>${item("項目2")}</li></ul>` +
    `<ul data-tsl-list=""><li>${item("a")}</li></ul>` +
    `<ol data-tsl-list=""><li>${item("手順1")}</li></ol>` +
    `<dl data-tsl-list=""><dt>${item("用語")}</dt><dd>${item("説明")}</dd></dl>`);
  // Li[] "x" is Li[] + Detail[] "x" in the AST; the kind token is not a class.
  const ast = parseTesselaneDom(source).children[0].children;
  assert.deepEqual(ast.map((node) => [node.name, node.list.tag, node.classes]),
    [["List", "ul", []], ["List", "ul", []], ["List", "ol", []], ["List", "dl", []]]);
  assert.deepEqual(ast[0].children[0].children.map((node) => [node.name, node.text]), [["Detail", "項目1"]]);
  assert.equal(ast[0].children[0].text, undefined);
  assert.equal(tree.lists, true);
  assert.equal(runtime(source), html);
});

test("item text uses the shared text pipeline; items hold wrappers and several UI", () => {
  const source = [
    'Section[maxWidth="1280"]',
    "  List[]",
    '    Li[] "a {Strong[]b}{br[]}c {Icon[]check}"',
    "    Li[]",
    '      Heading2[] "タイトル"',
    "      -[]",
    '        Media[] src="/images/01.webp"',
    "        +[]",
    '          Detail[] "テキスト1"',
    '          Detail[] "テキスト{[font-bold]2}"',
    '      Button[] "押す"',
  ].join("\n");
  const { html, tree } = compile(source);
  const markup = bare(lists(html)).replace(/ data-tsl-heading="[^"]+"/g, "");
  assert.match(markup, /^<ul data-tsl-list=""><li><div class="cmp-ui"><p class="ui ui-detail">a <strong>b<\/strong><br\/>c <svg class="ui ui-icon"[^>]*>.*?<\/svg><\/p><\/div><\/li>/);
  assert.ok(markup.endsWith("<li>" +
    '<div class="cmp-ui"><h2 class="ui ui-heading" id="タイトル">タイトル</h2></div>' +
    '<div class="wrapper" data-tsl-flow="inline">' +
      '<div class="cmp-ui"><img class="ui ui-media" src="/images/01.webp" alt=""/></div>' +
      '<div class="wrapper" data-tsl-flow="stack">' +
        '<div class="cmp-ui"><p class="ui ui-detail">テキスト1</p></div>' +
        '<div class="cmp-ui"><p class="ui ui-detail">テキスト<span class="ui-inline">2</span></p></div>' +
      "</div>" +
    "</div>" +
    '<div class="cmp-ui"><button class="ui ui-button" type="button">押す</button></div>' +
    "</li></ul>"), markup);
  // Roles: the list and the item have no Cmp-UI, row, or column of their own.
  const ul = tree.children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual([ul.tag, ul.role, ul.children[1].tag, ul.children[1].role], ["ul", "list", "li", "item"]);
  assert.deepEqual(ul.children[1].children.map((child) => child.role), ["component", "wrapper", "component"]);
});

test("nesting follows HTML: ul/ol hold only li, dl holds dt/dd groups, no div between them", () => {
  const source = [
    "List[]",
    '  Li[] "親"',
    "  Li[]",
    '    Detail[] "親2"',
    "    List[ol]",
    '      Li[] "子"',
    "      Li[]",
    "        List[dl]",
    '          Dt[] "孫の用語"',
    '          Dt[] "別名"',
    '          Dd[] "説明1"',
    '          Dd[] "説明2"',
    '          Dt[] "用語2"',
    "          Dd[]",
    "            List[]",
    '              Li[] "曾孫"',
  ].join("\n");
  const html = bare(lists(runtime(source)));
  assert.equal(html.replace(/<div class="cmp-ui"><p class="ui ui-detail">([^<]*)<\/p><\/div>/g, "$1"),
    '<ul data-tsl-list=""><li>親</li><li>親2<ol data-tsl-list=""><li>子</li><li><dl data-tsl-list=""><dt>孫の用語</dt><dt>別名</dt><dd>説明1</dd><dd>説明2</dd>' +
    '<dt>用語2</dt><dd><ul data-tsl-list=""><li>曾孫</li></ul></dd></dl></li></ol></li></ul>');
  assert.doesNotMatch(html, /<(?:ul|ol) data-tsl-list="">(?!<li)|<\/li>(?!<li|<\/ul>|<\/ol>)|<dl data-tsl-list="">(?!<dt)/);
  assert.doesNotMatch(html, /<div[^>]*><(?:li|dt|dd)/);
});

test("a List coexists with wrappers in a row and in a wrapper", () => {
  const html = bare(lists(runtime([
    "+[]",
    '  Detail[] "前"',
    "List[]",
    '  Li[] "a"',
    "-[]",
    "  List[ol]",
    '    Li[] "b"',
    '  Detail[] "後"',
  ].join("\n"))));
  assert.equal(html,
    `<div class="wrapper" data-tsl-flow="stack">${bare(item("前"))}</div>` +
    `<ul data-tsl-list=""><li>${bare(item("a"))}</li></ul>` +
    `<div class="wrapper" data-tsl-flow="inline"><ol data-tsl-list=""><li>${bare(item("b"))}</li></ol>${bare(item("後"))}</div>`);
});

test("start-N, reversed, and value-N are attributes, not classes or style sets", () => {
  const { html, styles } = compile([
    'Section[maxWidth="1280"]',
    "  List[ol start-3 reversed gap-4]",
    '    Li[value-10 p-2] "a"',
    '    Li[value-[-1]] "b"',
  ].join("\n"));
  assert.match(lists(html), /^<ol class="util-spacing" start="3" reversed="" data-tsl-list="" data-tsl-style="s[a-z0-9]+"><li class="util-spacing" value="10" data-tsl-style="s[a-z0-9]+">/);
  assert.match(lists(html), /<li value="-1">/);
  assert.equal(styles.size, 2);
  for (const set of styles.values()) assert.doesNotMatch(JSON.stringify(set), /start|reversed|value/);
  // The runtime parser writes the same attributes.
  assert.match(runtime('List[ol start-3 reversed]\n  Li[value-10] "a"'), /<ol start="3" reversed="" data-tsl-list=""><li value="10">/);
  // A project's own css.rules class keeps its name.
  const { resolve } = createCssContext({ rules: { "start-2": { color: "red" } } });
  const kept = compile('List[ol start-2]\n  Li[] "a"', { resolve });
  assert.match(kept.html, /<ol class="start-2" data-tsl-list="">/);
});

test("invalid list syntax is diagnosed with its line", () => {
  for (const [source, message] of [
    ['+list[]\n  +[]\n    Detail[] "a"', /line 1: \+list\[\] was removed\. Write List\[\][\s\S]*Li\[\]/],
    ['-list[gap-4]\n  +[]\n    Detail[] "a"', /line 1: -list\[\] was removed[\s\S]*List\[flex flex-row gap-4\]/],
    ["List[ul ol]", /line 1: List takes one kind \(ul, ol, or dl\), not ul and ol/],
    ['List[]\n  Detail[] "a"', /line 2: List\[ul\] contains only Li\[\] items/],
    ['List[ol]\n  +[]\n    Detail[] "a"', /line 2: List\[ol\] contains only Li\[\] items/],
    ['List[]\n  Dt[] "a"', /line 2: Dt must be a direct child of List\[dl\]/],
    ['List[dl]\n  Li[] "a"', /line 2: Li must be a direct child of List\[\] \(ul\) or List\[ol\]/],
    ['List[dl]\n  Detail[] "a"', /line 2: List\[dl\] contains only Dt\[\] and Dd\[\]/],
    ['List[dl]\n  Dd[] "a"', /line 2: List\[dl\] must start with a Dt\[\]/],
    ['List[dl]\n  Dt[] "a"\n  Dd[] "b"\n  Dt[] "c"', /line 4: Each Dt\[\] in List\[dl\] needs a following Dd\[\]/],
    ["List[]\n  List[]", /line 2: List\[ul\] contains only Li\[\] items/],
    ['Li[] "a"', /line 1: Li must be a direct child of List/],
    ['List[] "text"', /line 1: List cannot contain text; write its items as Li\[\]/],
    ['List[dl] "text"', /line 1: List cannot contain text; write its terms and descriptions as Dt\[\] and Dd\[\]/],
    ['Detail[] "a"\n  List[]\n    Li[] "b"', /line 2: Detail: Direct child elements.*siblings/],
    ['List[dl]\n  Dt[]\n    Heading2[] "a"\n  Dd[] "b"', /line 3: Dt cannot contain a heading/],
    ['List[dl]\n  Dt[]\n    +nav[]\n      Detail[] "a"\n  Dd[] "b"', /line 3: Dt cannot contain sectioning content/],
    ['List[]\n  Li[start-2] "a"', /line 2: Li: start-2 is not a valid attribute on <li>/],
    ['List[]\n  Li[value-2] "a"', /line 2: Li: value-N is valid only on an Li in List\[ol\]/],
    ['List[reversed]\n  Li[] "a"', /line 1: List: reversed is not a valid attribute on <ul>/],
    ['List[ol start-x]\n  Li[] "a"', /line 1: List: Invalid start value "x"/],
    ['List[ol start-2 start-3]\n  Li[] "a"', /start-2 and start-3 set start to different values/],
    ['List[ol]\n  Li[value-1.5] "a"', /Invalid value value "1\.5"/],
    ['List[data-tsl-flow="x"]', /reserved by TESSELANE/],
  ]) {
    assert.throws(() => buildTesselaneTree(parseTesselaneDom(source)), message, source);
  }
  // Empty lists and items are valid HTML and allowed, like empty wrappers.
  assert.match(runtime("List[]"), /<ul data-tsl-list=""><\/ul>/);
  assert.match(runtime("List[ol]\n  Li[]"), /<ol data-tsl-list=""><li><\/li><\/ol>/);
  assert.match(runtime("List[dl]"), /<dl data-tsl-list=""><\/dl>/);
});

test("attributes and utilities go to the list, the item, and the UI element", () => {
  const { html, css } = compile([
    'Section[maxWidth="1280"]',
    '  List[p-8 gap-4 id="news" aria-label="お知らせ" class="mine"]',
    '    Li[p-4 bg-gray-100 data-k="item"]',
    '      Detail[text-lg] "テキスト"',
    '    Li[] "b"',
  ].join("\n"));
  const [, ulId] = /<ul class="util-spacing mine" id="news" aria-label="お知らせ" data-tsl-list="" data-tsl-style="(s[a-z0-9]+)">/.exec(html);
  const [, liId] = /<li class="util-spacing" data-k="item" data-tsl-style="(s[a-z0-9]+)">/.exec(html);
  const [, uiId] = /<p class="ui ui-detail" data-tsl-style="(s[a-z0-9]+)">テキスト/.exec(html);
  assert.match(html, /<li><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">b<\/p>/, "no data-tsl-style without utilities");
  assert.match(css, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${ulId}"\\]\\) \\{\\n {2}gap: 1\\.25cqi;\\n {2}padding: 2\\.5cqi;\\n\\}`));
  assert.match(css, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${liId}"\\]\\) \\{\\n {2}padding: 1\\.25cqi;\\n\\}`));
  assert.match(css, new RegExp(`li:where\\(\\[data-tsl-style="${liId}"\\]\\) \\{\\n {2}--tsl-bg-color: var\\(--color-gray-100\\);\\n {2}background-color: var\\(--tsl-bg-color\\);`));
  assert.match(css, new RegExp(`\\.ui:where\\(\\[data-tsl-style="${uiId}"\\]\\) \\{\\n {2}font-size: 1\\.40625cqi;`));
  assert.doesNotMatch(html, /class="cmp-ui [^"]|<div class="cmp-ui"[^>]*data-tsl-style/);
  // The tag of a dl or a dt is its color base, like ul and li.
  const terms = compile('Section[maxWidth="1280"]\n  List[dl hover:bg-gray-100]\n    Dt[bg-gray-100] "a"\n    Dd[] "b"').css;
  assert.match(terms, /dl:where\(\[data-tsl-style="s[a-z0-9]+"\]\):hover \{/);
  assert.match(terms, /dt:where\(\[data-tsl-style="s[a-z0-9]+"\]\) \{\n {2}--tsl-bg-color/);
});

test("horizontal lists: flex, flex-row, gap, list-none, SP:PC, and the column cqi", () => {
  const { html, css, styles } = compile([
    "Section[]",
    "  Layout1[]",
    '    "1 2",',
    '    R1[maxWidth="1280"]',
    "      List[flex flex-col:row gap-2:8 list-none ps-4 hover:bg-gray-100]",
    "        Li[p-[calc(1rem_+_2px)] rounded-lg dark:bg-black]",
    '          Detail[] "a"',
    "        Li[rounded-lg p-[calc(1rem_+_2px)] dark:bg-black]",
    '          Detail[] "b"',
    '    R2[maxWidth="640"]',
    "      List[flex flex-col:row gap-2:8 list-none ps-4 hover:bg-gray-100]",
    "        Li[p-[calc(1rem_+_2px)] rounded-lg dark:bg-black]",
    '          Detail[] "c"',
  ].join("\n"));
  const ul = [...html.matchAll(/<ul[^>]* data-tsl-style="(s[a-z0-9]+)"/g)].map((match) => match[1]);
  const li = [...html.matchAll(/<li[^>]* data-tsl-style="(s[a-z0-9]+)"/g)].map((match) => match[1]);
  assert.notEqual(ul[0], ul[1], "gap in cqi depends on the column");
  assert.equal(new Set(li).size, 1, "fixed values: one item set across items and columns, order-independent");
  assert.equal(styles.size, 3);
  assert.match(css, /display: flex;\n {2}flex-direction: column;/);
  assert.match(css, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${ul[0]}"\\]\\) \\{\\n {2}gap: 0\\.625cqi;\\n {2}padding-inline-start: 1\\.25cqi;`));
  assert.match(css, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${ul[1]}"\\]\\) \\{\\n {2}gap: 1\\.25cqi;\\n {2}padding-inline-start: 2\\.5cqi;`));
  assert.match(css, /list-style-type: none;/);
  assert.match(css, new RegExp(`@container body \\(inline-size >= 64rem\\) \\{[\\s\\S]*ul:where\\([^{]*"${ul[0]}"[^{]*\\) \\{\\n {2}flex-direction: row;`));
  assert.match(css, new RegExp(`@container body \\(inline-size >= 64rem\\) \\{[\\s\\S]*\\.util-spacing:where\\(\\[data-tsl-style="${ul[0]}"\\]\\) \\{\\n {2}gap: 2\\.5cqi;`));
  assert.match(css, new RegExp(`@media \\(hover: hover\\) \\{\\nul:where\\([^{]*"${ul[0]}"[^{]*\\):hover \\{\\n {2}--tsl-bg-color: var\\(--color-gray-100\\);`));
  assert.match(css, new RegExp(`@media \\(prefers-color-scheme: dark\\) \\{\\nli:where\\(\\[data-tsl-style="${li[0]}"\\]\\) \\{\\n {2}--tsl-bg-color: var\\(--color-black\\);`));
  assert.match(css, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${li[0]}"\\]\\) \\{\\n {2}padding: calc\\(1rem \\+ 2px\\);`));
  // No query container on lists; a UI inside an item keeps its column's cqi reference.
  assert.doesNotMatch(css, /:where\([^)]*(?:ul|li)[^)]*\) \{[^}]*container-type/);
  const ui = compile('Section[]\n  Layout1[]\n    "1",\n    R1[maxWidth="640"]\n      List[]\n        Li[]\n          Detail[p-4] "x"').css;
  assert.match(ui, /\.util-spacing:where\(\[data-tsl-style="s[a-z0-9]+"\]\) \{\n {2}padding: 2\.5cqi;/);
});

test("default CSS: inside markers, no reserved margin or padding, simple items keep the marker on the text line", () => {
  const { css } = compile('List[]\n  Li[] "a"');
  assert.match(css, /:where\(tesselane-dom :is\(ul, ol, dl\)\[data-tsl-list\]\) \{\n {2}margin-block: 0;\n {2}margin-inline: 0;\n {2}padding-block: 0;\n {2}padding-inline: 0;\n\}/);
  assert.match(css, /:where\(tesselane-dom :is\(ul, ol\)\[data-tsl-list\]\) \{\n {2}list-style-position: inside;\n\}/);
  assert.match(css, /:where\(tesselane-dom ul\[data-tsl-list\]\) \{\n {2}list-style-type: disc;\n\}/);
  assert.match(css, /:where\(tesselane-dom ol\[data-tsl-list\]\) \{\n {2}list-style-type: decimal;\n\}/);
  assert.match(css, /:where\(tesselane-dom dl\[data-tsl-list\] > dd\) \{\n {2}margin-inline-start: 0;\n\}/);
  assert.match(css, /:where\(tesselane-dom \[data-tsl-list\] > li > \.cmp-ui:only-child > \.ui-detail:only-child\) \{\n {2}display: inline;\n\}/);
  assert.doesNotMatch(css, /::marker|::before|list-style-position: outside|:where\(tesselane-dom \.ui-detail\) \{/, "no pseudo-element markers, no global Detail change");
  assert.doesNotMatch(css, /:where\((?:ul|ol|li)\b|(?:^|\n)(?:ul|li) \{/, "plain lists outside TESSELANE DOM are untouched");
  // Templates without a list get none of these rules.
  assert.doesNotMatch(compile('Detail[] "a"').css, /list-style|:is\(ul, ol/);
});
