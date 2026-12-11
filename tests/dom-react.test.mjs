import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { tesselane } from "@tesselane/react/dom";

function template(source) {
  const strings = [source];
  strings.raw = [source];
  return strings;
}

test("renders structure, grid names, flex, classes and image attributes", () => {
  const source = template([
    'Section[maxWidth="1280"]', '  Layout1[]', '    "1 1",', '    "2 2",',
    '    R1[]', '      +[s/c p-2/2/3/2]', '        Heading2[text-base:xl] "見出し"',
    '        -[]', '          Media[] src="/image.webp"', '          Detail[] "本文"',
    '    R2[]', '      Button[type="button"] "クリック"',
  ].join("\n"));
  const html = renderToStaticMarkup(tesselane(source));
  assert.match(html, /<section style="max-width:1280px"><tesselane-dom class="tesselane"/);
  assert.match(html, /grid-template-areas:&quot;tsl-area-1 tsl-area-1&quot; &quot;tsl-area-2 tsl-area-2&quot;/);
  assert.match(html, /<tsl-column class="column" data-tsl-idx="1" style="grid-area:tsl-area-1">/);
  assert.match(html, /<tsl-column class="column" data-tsl-idx="2" style="grid-area:tsl-area-2">/);
  // `s/c` retains its legacy class on the wrapper; `p-2/2/3/2` is kept exactly as written.
  assert.match(html, /<div class="wrapper row-s\/c p-2\/2\/3\/2" data-tsl-flow="stack">/);
  assert.match(html, /<div class="wrapper" data-tsl-flow="inline">/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading text-base:xl" id="見出し" data-tsl-heading="[^"]+">見出し<\/h2><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media" src="\/image.webp" alt=""\/><\/div>/);
  assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><button class="ui ui-button" type="button">クリック<\/button><\/div>/);
  assert.equal(renderToStaticMarkup(tesselane(source)), html);
});

test("escapes text and coexists with ordinary React elements", () => {
  const tree = createElement("main", null,
    createElement("h1", null, "JSX equivalent"),
    tesselane(template('Detail[] "<script>alert(1)</script> & 日本語"'))
  );
  const html = renderToString(tree);
  assert.match(html, /<h1>JSX equivalent<\/h1>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; 日本語/);
  assert.doesNotMatch(html, /<script>/);
});

test("rejects interpolation explicitly", () => {
  assert.throws(() => tesselane(template('Detail[]'), "dynamic"), /interpolation/);
});
