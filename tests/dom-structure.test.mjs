import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import {
  buildTesselaneTree,
  parseTesselaneDom,
  tesselaneStructure,
} from "../packages/tesselane/dist/dom/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { renderTesselaneTree, tesselane } from "@tesselane/react/dom";

function template(source) {
  const strings = [source];
  strings.raw = [source];
  return strings;
}

const render = (source) => renderToStaticMarkup(tesselane(template(source)));

test("generates the TESSELANE element structure (snapshot)", () => {
  const html = render([
    "Section[]",
    "  Layout1[]",
    '    "1",',
    "    R1[2/3]",
    "      +[s/c]",
    '        Heading2[] "タイトル"',
    '        Detail[] "テキスト"',
  ].join("\n"));

  assert.equal(
    html.replace(/ data-tsl-heading="[^"]+"/g, ""),
    "<section>" +
      '<tesselane-dom class="tesselane" style="grid-template-areas:&quot;tsl-area-1&quot;">' +
      '<tsl-column class="column column-2/3" data-tsl-idx="1" style="grid-area:tsl-area-1">' +
      '<tsl-row class="row" data-tsl-idx="1/1">' +
      '<div class="wrapper row-s/c" data-tsl-flow="stack">' +
      '<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading" id="タイトル">タイトル</h2></div>' +
      '<div class="cmp-ui" data-tsl-idx="2"><p class="ui ui-detail">テキスト</p></div>' +
      "</div></tsl-row></tsl-column></tesselane-dom></section>"
  );
});

test("adds an implicit root and column when a Section has no Layout", () => {
  const html = render([
    'Section[demo maxWidth="960" data-kind="intro"]',
    "  +[]",
    '    Detail[] "本文"',
  ].join("\n"));

  assert.equal(
    html,
    '<section class="demo" data-kind="intro" style="max-width:960px">' +
      '<tesselane-dom class="tesselane" data-tsl-implicit="" data-tsl-grid="standard">' +
      '<tsl-column class="column column-2/3" data-tsl-idx="1" data-tsl-implicit="">' +
      '<tsl-row class="row" data-tsl-idx="1/1">' +
      '<div class="wrapper" data-tsl-flow="stack">' +
      '<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">本文</p></div>' +
      "</div></tsl-row></tsl-column></tesselane-dom></section>"
  );

  // Loose top-level content gets a section so a surrounding main has section children.
  assert.equal(
    render('Detail[] "A"'),
    '<section data-tsl-implicit=""><tesselane-dom class="tesselane" data-tsl-implicit="" data-tsl-grid="standard">' +
      '<tsl-column class="column column-2/3" data-tsl-idx="1" data-tsl-implicit="">' +
      '<tsl-row class="row" data-tsl-idx="1/1"><div class="wrapper" data-tsl-implicit="" data-tsl-flow="stack">' +
      '<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">A</p></div>' +
      "</div></tsl-row></tsl-column></tesselane-dom></section>"
  );
});

test("distinguishes one wrapper of several UI from wrappers side by side", () => {
  // A signed wrapper contains its UI directly.
  const together = render([
    "-[]",
    '  Heading2[] "A"',
    '  Detail[] "B"',
  ].join("\n"));

  assert.equal((together.match(/class="wrapper"/g) ?? []).length, 1);

  // Explicit Wrapper groups are separate placement units.
  const apart = render([
    "-[]",
    "  +[p-4]",
    '    Heading2[] "A"',
    '    Detail[] "B"',
    "  +[card]",
    '    Media[] src="/a.webp" alt="A"',
  ].join("\n"));

  assert.match(apart, /<div class="wrapper p-4" data-tsl-flow="stack"><div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading" id="a" data-tsl-heading="[^"]+">/);
  assert.match(apart, /<div class="cmp-ui" data-tsl-idx="2"><p class="ui ui-detail">/);
  assert.match(apart, /<div class="wrapper card" data-tsl-flow="stack"><div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media" src="\/a.webp" alt="A"\/><\/div><\/div>/);
  assert.doesNotMatch(apart, /data-tsl-implicit="">\s*<h2/);

  // Mixed direct children preserve source order without extra rows.
  const mixed = render([
    "+[]",
    '  Heading2[] "A"',
    "  +[]",
    '    Detail[] "B"',
    '  Button[] "C"',
    "  -[]",
    '    Detail[] "D"',
  ].join("\n"));

  assert.equal((mixed.match(/<div class="wrapper"/g) ?? []).length, 3);
  assert.equal(mixed.match(/<tsl-row/g).length, 1);
  assert.match(mixed, /<div class="wrapper" data-tsl-flow="inline">/);
});

test("numbers columns, rows, and components with data-tsl-idx", () => {
  const html = render([
    "Section[]",
    "  Layout1[]",
    '    "1 2",',
    "    R1[]",
    "      +[]",
    '        Heading2[] "1"',
    "      +[]",
    "        -[]",
    '          Detail[] "2"',
    '          Detail[] "3"',
    "    R2[]",
    "      Layout2[]",
    "        +[]",
    '          Button[] "4"',
  ].join("\n"));
  const indexes = [...html.matchAll(/<([a-z0-9-]+) class="([^"]*)"[^>]*data-tsl-idx="([^"]+)"/g)]
    .map(([, tag, classes, index]) => `${tag}.${classes.split(" ")[0]}=${index}`);

  assert.deepEqual(indexes, [
    "tsl-column.column=1",
    "tsl-row.row=1/1",
    "div.cmp-ui=1",
    "div.cmp-ui=1",
    "div.cmp-ui=2",
    "tsl-column.column=2",
    // A nested layout is its own root with its own columns.
    "tsl-column.column=1",
    "tsl-row.row=1/1",
    "div.cmp-ui=1",
  ]);
});

test("places attributes and classes on the matching element", () => {
  const html = render([
    '+[id="row" aria-label="Row"]',
    '  Heading2[title-large id="intro" data-test="h"] "見出し"',
    '  Media[rounded-lg] src="/p.webp" alt="写真" width="10" height="20" loading="lazy"',
    '  Button[type="submit" tabIndex="0" aria-pressed="false"] "送信"',
  ].join("\n"));

  assert.match(html, /<div class="wrapper" id="row" aria-label="Row" data-tsl-flow="stack"/);
  // Everything written on a UI goes to the UI element; the Cmp-UI keeps only its index.
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading title-large" id="intro" data-test="h">/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="2"><img class="ui ui-media rounded-lg" src="\/p.webp" alt="写真" width="10" height="20" loading="lazy"\/>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="3"><button class="ui ui-button" type="submit" tabindex="0" aria-pressed="false">/);
  assert.doesNotMatch(html, /class="cmp-ui [^"]|cmp-ui-/);
});

test("requires sibling UIs inside a wrapper and gives each its own Cmp-UI", () => {
  assert.throws(() => render('Detail[] "説明"\n  Media[] "photo.webp"'), /line 2: Detail: Direct child elements.*siblings.*\+\[\]/);
  const html = render('+[]\n  Detail[] "外側"\n  Button[] "内側"');
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">外側<\/p><\/div><div class="cmp-ui" data-tsl-idx="2"><button/);
});

test("validates Wrapper groups and reserved attributes", () => {
  assert.throws(
    () => parseTesselaneDom(["+[]", "  Section[]"].join("\n")),
    /line 2: Section must be at the top level/
  );
  assert.throws(
    () => parseTesselaneDom('+[] "text"'),
    /Wrapper cannot contain text/
  );
  assert.throws(
    () => parseTesselaneDom('Detail[data-tsl-idx="1"]'),
    /data-tsl-idx is reserved/
  );
  assert.throws(
    () => parseTesselaneDom('Detail[data-tsl-style="x"]'),
    /data-tsl-style is reserved/
  );
});

test("the tree is UI-independent, serializable, and identical for SSR and hydration", () => {
  const source = [
    "Section[]",
    "  +[s/c]",
    '    Heading2[text-red-500] "A"',
  ].join("\n");
  const tree = buildTesselaneTree(parseTesselaneDom(source));

  assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree);
  assert.equal(tree.kind, "tesselane-tree");
  assert.equal(tree.children[0].tag, tesselaneStructure.tags.section);
  assert.equal(
    renderToString(renderTesselaneTree(tree)),
    renderToString(tesselane(template(source)))
  );
  assert.throws(() => renderTesselaneTree({ kind: "other" }), /unsupported compiled template/);
});

test("emits the custom element base rules only for projects using templates", () => {
  const withDom = generateTesselaneCss(undefined, [], { dom: true });

  assert.match(withDom, /:where\(tesselane-dom\) \{\n {2}display: grid;/);
  assert.match(withDom, /:where\(tsl-column\) \{\n {2}display: block;\n {2}container-type: inline-size;/);
  assert.match(withDom, /:where\(tesselane-dom \.wrapper\[data-tsl-flow="inline"\]\) \{\n {2}flex-direction: row;/);
  assert.match(withDom, /:where\(tsl-row, tesselane-dom \.wrapper\) \{\n {2}display: flex;/);
  assert.equal(generateTesselaneCss(undefined, []), "");
});

test("semantic spelling normalizes tag and flow independently; rejects all other tags", () => {
  for (const [sign, flow] of [["+", "stack"], ["-", "inline"]]) {
    for (const tag of ["", "article", "aside", "nav"]) {
      const [node] = parseTesselaneDom(sign + tag + '[card id="a" class="more" aria-labelledby="title" data-item="x"]').children;
      assert.equal(node.name, "Wrapper");
      assert.deepEqual(node.wrapper, { tag: tag || "div", flow });
      assert.deepEqual(node.classes, ["card", "more"]);
      assert.deepEqual(node.attributes, { id: "a", "aria-labelledby": "title", "data-item": "x" });
    }
    for (const tag of ["div", "section", "main", "header", "footer", "custom-tag"]) {
      assert.throws(() => parseTesselaneDom(sign + tag + "[]"), /line 1: Unsupported wrapper tag/);
    }
  }
  for (const invalid of ["Button", "Link", "List", "Table", "Form"]) {
    assert.throws(() => parseTesselaneDom("+" + invalid + "[]"), /Unsupported wrapper tag/);
    assert.throws(() => parseTesselaneDom("-" + invalid + "[]"), /Unsupported wrapper tag/);
  }
});

test("preserves wrapper siblings, direct nesting, layout row breaks and section boundaries", () => {
  const tree = buildTesselaneTree(parseTesselaneDom([
    "Section[]", "  Layout1[]", '    "1",', "    R1[]",
    "      +article[]", "      +aside[]", '        -nav[aria-label="Links"]', "          +[]",
    '            Detail[] "A"', '      Detail[] "B"', "      Layout2[]", "        +nav[]", "      -nav[]", "Section[]",
  ].join("\n")));
  assert.deepEqual(tree.children.map(n => n.tag), ["section", "section"]);
  const outer = tree.children[0].children[0].children[0];
  const [first, layout, last] = outer.children;
  assert.deepEqual(outer.children.map(n => n.tag), ["tsl-row", "tesselane-dom", "tsl-row"]);
  assert.deepEqual(first.children.map(n => n.tag), ["article", "aside", "div"]);
  assert.equal(first.children[2].implicit, true);
  assert.equal(first.children[1].children[0].children[0].children[0].children[0].tag, "p");
  assert.equal(first.children[1].children[0].attributes["aria-label"], "Links");
  assert.equal(layout.children[0].children[0].children[0].tag, "nav");
  assert.equal(last.attributes["data-tsl-idx"], "1/2");
  assert.deepEqual(last.children.map(n => n.tag), ["nav"]);
});
