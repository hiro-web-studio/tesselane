import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneDom, renderTesselaneTree } from "@tesselane/react/dom";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";

test("parses legacy text fragments and named embeds without trimming their content", () => {
  const source = String.raw`Detail[] " a=1{br[]} {Ruby[] 創造 = そうぞう }{Sup[]English}{Sub[]α}{[font-bold]  続き  }\u007bRuby[]literal=braces\u007d "`;
  const [node] = parseTesselaneDom(source).children;
  assert.deepEqual(node.inline, [
    " a=1",
    { kind: "br", classes: [], text: "" },
    " ",
    { kind: "ruby", classes: [], text: " 創造 ", reading: " そうぞう " },
    { kind: "sup", classes: [], text: "English" },
    { kind: "sub", classes: [], text: "α" },
    { classes: ["font-bold"], text: "  続き  " },
    "{Ruby[]literal=braces} ",
  ]);
  assert.equal(node.text, " a=1  創造 Englishα  続き  {Ruby[]literal=braces} ");
  assert.equal(parseTesselaneDom(String.raw`Detail[] "\u007bbr[]\u007d {year} a=b"`).children[0].inline, undefined);
  const quoted = parseTesselaneDom(String.raw`Detail[] "{Sup[p-[calc(1rem_+_2px)] bg-[url(\"a]b.png\")]]x}"`).children[0];
  assert.deepEqual(quoted.inline[0].classes, ["p-[calc(1rem_+_2px)]", 'bg-[url("a]b.png")]']);
});

test("renders the same safe phrasing structure through runtime and compiled trees", () => {
  const source = [
    'Heading2[] "語{Ruby[]創造=そうぞう}{br[]}再掲"',
    'Detail[] "100m{Sup[]2} / H{Sub[]2}O{br[]}改行{br[]}<&"',
    'Button[] "x{Sup[]章}{Sub[]α}{Ruby[]本=ほん}"',
  ].join("\n");
  const runtime = renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom(source)));
  const compiled = renderToStaticMarkup(renderTesselaneTree(compileTesselaneTemplate(source).tree));
  assert.equal(runtime, compiled);
  assert.match(compiled, /<div class="cmp-ui"[^>]*><h2 class="ui ui-heading" id="語創造-再掲" data-tsl-heading="[^"]+">語<ruby>創造<rt>そうぞう<\/rt><\/ruby><br\/>再掲<\/h2><\/div>/);
  assert.match(compiled, /<p class="ui ui-detail">100m<sup>2<\/sup> \/ H<sub>2<\/sub>O<br\/>改行<br\/>&lt;&amp;<\/p>/);
  assert.match(compiled, /<button class="ui ui-button" type="button"><span>x<sup>章<\/sup><sub>α<\/sub><ruby>本<rt>ほん<\/rt><\/ruby><\/span><\/button>/);
  assert.equal([...compiled.matchAll(/class="cmp-ui"/g)].length, 3);
  // Only the Button groups its mixed text in one span (one flex item).
  assert.doesNotMatch(compiled.replace(/<button[^>]*><span>/, ""), /<span|<div[^>]*><sup/);
  const escaped = renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom('Detail[] "{Ruby[]<b>=<rt>}{Sup[]</sup>}"')));
  assert.match(escaped, /<ruby>&lt;b&gt;<rt>&lt;rt&gt;<\/rt><\/ruby><sup>&lt;\/sup&gt;<\/sup>/);
});

test("classifies named embeds on their own tags and shares the existing style sets", () => {
  const source = [
    'Section[]',
    '  Layout1[]',
    '    "1",',
    '    R1[maxWidth="1280"]',
    '      Detail[] "{Ruby[text-red-500]基=き}{Sup[text-red-500]Hi}{[text-red-500]Legacy}{Sub[text-xl:2xl ps-2 p-[calc(1rem_+_2px)] hover:text-blue-500]Lo}"',
  ].join("\n");
  const { tree, styles } = compileTesselaneTemplate(source);
  const html = renderToStaticMarkup(renderTesselaneTree(tree));
  const css = generateTesselaneCss(undefined, [], { dom: true, styleSets: styles.values() });
  const [, id] = /<ruby data-tsl-style="(s\w+)">基/.exec(html);
  assert.match(html, new RegExp(`<sup data-tsl-style="${id}">Hi</sup><span class="ui-inline" data-tsl-style="${id}">Legacy</span>`));
  assert.match(html, /<rt>き<\/rt>/);
  assert.deepEqual([...styles.get(id).bases].sort(), [".ui-inline", "ruby", "sup"]);
  for (const tag of ["ruby", "sup", ".ui-inline"]) {
    assert.ok(css.includes(`${tag}:where([data-tsl-style="${id}"])`));
  }
  assert.match(html, /<sub class="util-spacing" data-tsl-style="s\w+">Lo<\/sub>/);
  assert.match(css, /sub:where\(\[data-tsl-style="s\w+"\]\)/);
  assert.match(css, /font-size: 1\.5625cqi/);
  assert.match(css, /font-size: 1\.875cqi/);
  assert.match(css, /padding-inline-start: 0\.625cqi/);
  assert.match(css, /padding: calc\(1rem \+ 2px\)/);
  assert.match(css, /@container body \(inline-size >= 64rem\)/);
  assert.match(css, /:hover/);
  assert.equal(renderToStaticMarkup(renderTesselaneTree(compileTesselaneTemplate(source).tree)), html);
});

test("reports invalid named embed syntax on the declaring line", () => {
  for (const [fragment, message] of [
    ["{br[sp pc]}", /only a single sp or pc/],
    ["{br[]content}", /without utilities or content/],
    ["{Ruby[]創造:そうぞう}", /exactly one =/],
    ["{Ruby[]=そうぞう}", /non-empty/],
    ["{Ruby[]創造= }", /non-empty/],
    ["{Ruby[]創造=そう=ぞう}", /exactly one =/],
    ["{Ruby[]創造\\u003dそう=ぞう}", /exactly one =/],
    ["{Sup[]}", /cannot be empty/],
    ["{Sub[]x", /closing }/],
    ["{Sup[text-red-500 x}", /closing \]/],
    ["{ICON[]check}", /Unsupported inline function ICON/],
    ["{Link[href-/a]{Link[href-/b]here}}", /Link cannot contain a Link descendant/],
    ["{Script[]alert}", /Unsupported inline function Script/],
    ["{Ruby[]{Sub[]x}=reading}", /Ruby cannot contain nested/],
    ["{br[]{Sup[]x}}", /br cannot contain nested/],
    [String.raw`{Sup[id=\"x\"]n}`, /takes classes only/],
  ]) {
    assert.throws(() => parseTesselaneDom(`Section[]\n  Detail[] "${fragment}"`),
      error => error.line === 2 && message.test(error.message), fragment);
  }
  assert.throws(() => compileTesselaneTemplate('Detail[] "{Sup[disabled]x}"'), /line 1: disabled is an attribute utility/);
  assert.throws(() => parseTesselaneDom('Media[] "{br[]}"'), /supported in Heading, Detail, and Button/);
});
