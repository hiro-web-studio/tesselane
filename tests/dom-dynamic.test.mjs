import assert from "node:assert/strict";
import { createElement, useContext, createContext } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { renderTesselaneDynamicTree } from "@tesselane/react/dom";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { compileTesselaneModule } from "../packages/tesselane/dist/core/vite-dom.js";
import { templateSkeleton } from "../packages/tesselane/dist/dom/template-slots.js";

const skeleton = parts => compileTesselaneTemplate(templateSkeleton(parts), { dynamic: true }).tree;
const render = (parts, ...values) => renderToStaticMarkup(renderTesselaneDynamicTree(skeleton(parts), values));

test("dynamic text and inline text do not reparse user data or change the compiled tree", () => {
  const tree = skeleton(['Heading2[] "{Strong[]', '} news"\nDetail[] "a', '/', '/', '/b"']);
  const source = '事業 "{Icon[]mail}"\n<b>! &';
  const first = renderToStaticMarkup(renderTesselaneDynamicTree(tree, [source, 0, false, null]));
  const second = renderToStaticMarkup(renderTesselaneDynamicTree(tree, ["Other", 4, true, undefined]));
  assert.match(first, /<strong>事業 &quot;\{Icon\[\]mail\}&quot;\n&lt;b&gt;! &amp;<\/strong> news/);
  assert.match(first, />a0\/\/\/b<\/p>/);
  assert.match(second, /id="other-news"/);
  assert.match(second, />a4\/\/\/b<\/p>/);
  assert.doesNotMatch(first, /<svg|\uE000/);
  assert.throws(() => render(['Detail[] "', '"'], {}), /text interpolation/);
});

test("typed attributes, implicit form values, URL validation and events", () => {
  const parts = ['Form[action=', ']\n  Input[name-email value=', '] "Email"\n  Textarea[name-draft value=', '] "Draft"\n  Checkbox[checked=', '] "Agree"\n  Button[disabled=', ' onClick=', '] "Send"'];
  const html = render(parts, "/contact", 'a"<b>', "Line\nOne", true, false, () => {});
  assert.match(html, /action="\/contact"/);
  assert.match(html, /value="a&quot;&lt;b&gt;"/);
  assert.match(html, /<textarea[^>]*>Line\nOne<\/textarea>/);
  assert.match(html, /checked=""/);
  assert.doesNotMatch(html, /disabled=|onclick=|tsl-bind|textarea[^>]*value=/i);
  assert.throws(() => render(parts, "javascript:alert(1)", "", "", false, false, () => {}), /Invalid action/);
  assert.throws(() => render(['Link[href=', '] "Click"'], "javascript:alert(1)"), /Invalid href URL/);
  assert.match(render(['Link[href=', ' target=', '] "Click"'], "/path?a=1&b=2", "_blank"), /rel="noopener"/);
  assert.throws(() => render(['Button[onClick=', '] "Click"'], "alert(1)"), /expects a function/);
  assert.throws(() => render(['Button[disabled=', '] "Click"'], "false"), /expects a boolean/);
  assert.throws(() => render(['Input[type=', ' value-file]'], "file"), /Invalid value/);
  assert.throws(() => render(['Input[type=', '] "Label"'], "hidden"), /cannot have a label/);
  assert.match(render(['Input[type=', ' min-0 value=', ']'], "number", 0), /type="number" value="0"/);
  assert.doesNotMatch(render(['Button[aria-label=', '] "Click"'], undefined), /aria-label=/);
});

const context = createContext("wrong");
function Product({ id }) { return createElement("i", null, useContext(context), id); }

test("fragment/React child composition preserves the parent React tree", () => {
  const tree = compileTesselaneTemplate(templateSkeleton(['+[]\n  ', '\n  ', '\n']), { dynamic: true, fragment: true }).tree;
  const html = renderToStaticMarkup(createElement(context.Provider, { value: "value-" },
    renderTesselaneDynamicTree(tree, [[createElement(Product, { key: "a", id: "a" }), createElement(Product, { key: "b", id: "b" })], 0])));
  assert.match(html, /<i>value-a<\/i><i>value-b<\/i>0<\/div>/);
  assert.doesNotMatch(html, /tesselane-dom|tsl-column|cmp-ui/);
  assert.throws(() => compileTesselaneTemplate("+[]\n  Layout1[]", { fragment: true }), /omit Section and Layout/);
});

test("source compiler preserves nested expression evaluation and diagnoses unsupported placements", () => {
  const prefix = 'import { tesselane as t } from "@tesselane/react/dom";\n';
  const code = prefix + 'export const v = t`+[]\n  $' + '{(<Wrap>{t.fragment`Detail[] "$' + '{(count as number) + 1}"`}</Wrap>)}\n`;';
  const output = compileTesselaneModule("src/routes/index.tsx", code);
  assert.equal(output.split("__tesselaneRenderTreeDynamic(").length - 1, 2);
  assert.equal(output.match(/count as number/g).length, 1);
  assert.match(output, /\(<Wrap>\{/);
  for (const input of [
    't`Detail[$' + '{classes}] "Invalid"`',
    't`Detail[class=$' + '{classes}] "Invalid"`',
    't`Detail[onclick=$' + '{fn}] "Invalid"`',
    't`Select[]\n  $' + '{child}\n`',
    't`Link[href-/test]\n  +[]\n    $' + '{child}\n`',
  ]) assert.throws(() => compileTesselaneModule("src/routes/index.tsx", prefix + input), /File: src\/routes\/index.tsx:2/);
});

test("only the imported tag is transformed through lexical value scopes", () => {
  const source = [
    'import { tesselane as t } from "@tesselane/react/dom";',
    'function local(t: any) { return t`external`; }',
    'function hoisted() { const first = t`untouched`; if (false) { var t: any; } return first; }',
    '{ const { tag: t } = other; t`also untouched`; }',
    'function defaults(x = t`Detail[] "Default"`) { var t: any; return x; }',
    'const live = t`Detail[] "$' + '{name}"`;',
  ].join("\n");
  const code = compileTesselaneModule("src/routes/index.tsx", source);
  assert.match(code, /return t`external`/);
  assert.match(code, /t`untouched`/);
  assert.match(code, /t`also untouched`/);
  assert.match(code, /function defaults\(x = __tesselaneRenderTree\(/);
  assert.match(code, /const live = __tesselaneRenderTreeDynamic\(/);
});

test("Link and Button validate binding, explicit, and Utility attributes consistently", () => {
  const link = ['Link[href=', ' target=', ' rel=', '] "Read"'];
  for (const missing of [undefined, null]) {
    assert.throws(() => render(link, missing, "_self", undefined), /Link requires href/);
  }
  for (const url of ["", "data:text/html,invalid", "jav\t ascript:invalid", "/bad%xx"]) {
    assert.throws(() => render(link, url, "_self", undefined), /Invalid href URL/);
    assert.throws(() => skeleton([`Link[href=${JSON.stringify(url)}] "Read"`]), /Invalid href URL/);
  }
  const bound = render(link, "/guide?a=1&b=2", "_blank", "external");
  const explicit = render(['Link[href="/guide?a=1&b=2" target="_blank" rel="external"] "Read"']);
  const utility = render(['Link[href-[/guide?a=1&b=2] target-blank rel-external] "Read"']);
  const linkAttributes = html => /href="[^"]+" target="[^"]+" rel="[^"]+"/.exec(html)?.[0];
  assert.equal(linkAttributes(bound), 'href="/guide?a=1&amp;b=2" target="_blank" rel="external noopener"');
  assert.equal(linkAttributes(bound), linkAttributes(explicit));
  assert.equal(linkAttributes(bound), linkAttributes(utility));
  assert.throws(() => render(link, "/guide", "other", undefined), /Invalid target/);
  assert.throws(() => skeleton(['Link[href="/guide" target="other"] "Read"']), /Invalid target/);
  assert.throws(() => render(link, "/guide", "_blank", 'external" tag'), /Invalid rel value/);

  const button = ['Button[type=', ' disabled=', '] "Save"'];
  assert.match(render(button, undefined, false), /<button[^>]*type="button">/);
  assert.match(render(button, null, true), /<button(?=[^>]*type="button")(?=[^>]*disabled="")[^>]*>/);
  assert.match(render(['Button[type="submit" disabled="false"] "Save"']), /<button[^>]*type="submit">/);
  assert.match(render(['Button[type-submit disabled] "Save"']), /<button[^>]*type="submit" disabled="">/);
  assert.throws(() => render(button, "email", false), /Invalid Button type/);
  assert.throws(() => skeleton(['Button[type="email"] "Save"']), /Invalid Button type/);
  assert.throws(() => skeleton(['Button[disabled="no"] "Save"']), /Invalid boolean disabled/);
  for (const invalid of ['Detail[type="submit"] "Read"', 'Detail[src="/asset.svg"] "Read"', 'Button[href="/a"] "Save"']) {
    assert.throws(() => skeleton([invalid]), /Unsupported DOM attribute/);
  }
  assert.throws(() => skeleton(['Link[href-/guide href=', ']']), /conflicts with a static utility/);
  assert.throws(() => skeleton(['Link[href-/guide]\n  Detail[tabindex=', '] "Focus"']), /Link cannot contain an element with tabindex/);
});

test("source compiler reports migration and parent errors at build time", () => {
  const prefix = 'import { tesselane as t } from "@tesselane/react/dom";\n';
  for (const [source, expected] of [
    ['Heading[] "old"', /line 1: Heading\[\].*Heading2\[\].*\nFile: src\/routes\/index\.tsx/],
    ['Wrapper[]', /line 1: Wrapper\[\].*\+\[\].*\nFile: src\/routes\/index\.tsx/],
    ['Detail[] "a"\n  Media[] "a.png"', /line 2: Detail: Direct child elements.*siblings.*\nFile: src\/routes\/index\.tsx/],
  ]) {
    assert.throws(() => compileTesselaneModule("src/routes/index.tsx", prefix + "t`" + source + "`"), expected);
  }
});
