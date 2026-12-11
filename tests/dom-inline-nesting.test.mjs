import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneDom, renderTesselaneTree } from "@tesselane/react/dom";
import { createCssContext, generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";

const line = (text, name = "Detail") => name + "[] " + JSON.stringify(text);
const inColumn = (text) => ['Section[]', '  Layout1[]', '    "1",', '    R1[maxWidth="1280"]', "      " + line(text)].join("\n");
const render = (source) => renderToStaticMarkup(renderTesselaneTree(compileTesselaneTemplate(source).tree));
const runtime = (source) => renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom(source)));

test("all twelve new inline features emit native phrasing elements and HTML attributes", () => {
  const source = line('Super{wbr[]}Long {Abbr[title-[HyperText Markup Language]]HTML} {Cite[]作品} ' +
    '{Q[cite-https://example.com/a?ref=a-b&unit=1]引用} {Dfn[title-TESSELANE]テセレン} ' +
    '{Kbd[]Enter} {Samp[]Error} {Var[]x} {Time[datetime-2026-12-09]12月9日} ' +
    '{Data[value-A001]商品A} {Bdi[dir-auto]文字} {Bdo[dir-rtl]ABCDE}');
  const html = render(source);
  assert.equal(html, runtime(source));
  assert.ok(html.includes('Super<wbr/>Long <abbr title="HyperText Markup Language">HTML</abbr> <cite>作品</cite> ' +
    '<q cite="https://example.com/a?ref=a-b&amp;unit=1">引用</q> <dfn title="TESSELANE">テセレン</dfn> ' +
    '<kbd>Enter</kbd> <samp>Error</samp> <var>x</var> <time dateTime="2026-12-09">12月9日</time> ' +
    '<data value="A001">商品A</data> <bdi dir="auto">文字</bdi> <bdo dir="rtl">ABCDE</bdo>'));
  assert.equal((html.match(/class="cmp-ui"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<span|<\/wbr>|data-tsl-style/);
  assert.match(render(line('{Abbr[]HTML} {Bdi[]text} {Bdo[dir-[ltr]]txt} {Q[cite-../article#p]q}')),
    /<abbr>HTML<\/abbr> <bdi>text<\/bdi> <bdo dir="ltr">txt<\/bdo> <q cite="\.\.\/article#p">q<\/q>/);
  assert.match(render(line('{Del[datetime-2024-02-29 cite-/old]旧}{Ins[cite-/new datetime-[2026-12-09 12:30Z]]新}')),
    /<del dateTime="2024-02-29" cite="\/old">旧<\/del><ins cite="\/new" dateTime="2026-12-09 12:30Z">新<\/ins>/);
});

test("preserves flat AST parts and recursively handles content, brackets, escapes and whitespace", () => {
  const source = line('start {[font-bold]H{Sub[]2}O} ' +
    '{Strong[]未来を{[text-blue-500]{Em[]デザイン}}する} ' +
    '{Abbr[title-[Quotes "x]y" and [A:B] & < >]]{Strong[] HTML }} {Bdi[]end}');
  const node = parseTesselaneDom(source).children[0];
  assert.deepEqual(node.inline[1], {
    classes: ["font-bold"], content: ["H", { kind: "sub", classes: [], text: "2" }, "O"],
  });
  assert.deepEqual(node.inline.at(-1), { kind: "bdi", classes: [], text: "end" });
  assert.equal(node.text, "start H2O 未来をデザインする  HTML  end");
  const html = render(source);
  assert.match(html, /<span class="ui-inline" data-tsl-style="s\w+">H<sub>2<\/sub>O<\/span>/);
  assert.match(html, /<strong>未来を<span class="ui-inline" data-tsl-style="s\w+"><em>デザイン<\/em><\/span>する<\/strong>/);
  assert.match(html, /<abbr title="Quotes &quot;x\]y&quot; and \[A:B\] &amp; &lt; &gt;"><strong> HTML <\/strong><\/abbr>/);
  const escaped = 'Detail[] "{Strong[]\\u007bEm[]literal\\u007d \\u003cx\\u003e \\u0026 \\\"quote\\\"}' +
    '{[font-bold]{[text-red-500]inner}{wbr[]}next}"';
  assert.match(render(escaped), /<strong>\{Em\[\]literal\} &lt;x&gt; &amp; &quot;quote&quot;<\/strong>/);
  assert.match(render(line("{Abbr[title-[O'Reilly]]name}")), /O&#x27;Reilly/);
  assert.match(render(escaped), /<span[^>]+><span[^>]+>inner<\/span><wbr\/>next<\/span>/);
  assert.match(render(line('{Strong[]私たちは{Ruby[]創造=そうぞう}する}')),
    /<strong>私たちは<ruby>創造<rt>そうぞう<\/rt><\/ruby>する<\/strong>/);
  assert.match(render('Detail[] "{Data[value-[a\\u005db\\u0022c]]value}"'), /<data value="a\]b&quot;c">value<\/data>/);
});

test("separates attributes from aggregate style identity and retains configured CSS class priority", () => {
  const config = { rules: { "title-special": { color: "red" }, disabled: { opacity: "0.5" } } };
  const { resolve } = createCssContext(config);
  const source = inColumn('{Abbr[title-special disabled]X} {Abbr[title-A text-blue-500]One} ' +
    '{Abbr[title-B text-blue-500]Two} {Q[text-blue-500]引用} ' +
    '{[font-bold]{Data[value-X text-blue-500 hover:text-red-500 ps-[2px] text-sm:lg]商品}}');
  const { tree, styles } = compileTesselaneTemplate(source, { resolve });
  const html = renderToStaticMarkup(renderTesselaneTree(tree));
  assert.match(html, /<abbr class="title-special disabled">X<\/abbr>/);
  const id = /<abbr title="A" data-tsl-style="(s\w+)"/.exec(html)?.[1];
  assert.ok(id);
  assert.ok(html.includes('<abbr title="B" data-tsl-style="' + id + '">'));
  assert.ok(html.includes('<q data-tsl-style="' + id + '">'));
  assert.deepEqual([...styles.get(id).bases].sort(), ["abbr", "q"]);
  const css = generateTesselaneCss(config, [], { dom: true, styleSets: styles.values() });
  assert.match(css, /\.title-special/);
  assert.doesNotMatch(css, /title-A|title-B|value-X/);
  assert.match(css, /font-size: 1\.09375cqi/);
  assert.match(css, /font-size: 1\.40625cqi/);
  assert.match(css, /padding-inline-start: 2px/);
  assert.match(css, /:hover/);
  assert.match(css, /@container body \(inline-size >= 64rem\)/);
  assert.throws(() => compileTesselaneTemplate(line('{Data[value-X]商品}'), {
    resolve: createCssContext({ rules: { "value-X": { color: "red" } } }).resolve,
  }), /Data requires value/);
  // Prefixed unknown classes still work on the original block UI.
  assert.match(runtime(line("x").replace("Detail[]", "Detail[title-custom]")), /class="ui ui-detail title-custom"/);
});

test("uses the HTML datetime microsyntaxes for Time and the narrower Del/Ins timestamp syntax", () => {
  for (const value of ["1234567890000000000000002024-02-29", "2024-02", "--02-29", "02-29", "2020-W53",
    "0001", "23:59", "12:30:00.001", "+00:00", "-0830", "Z", "2024-02-29T12:34:00.123-05:30",
    "2026-12-09 12:30", "P3DT15H7M1.25S", "P2D", "2d  1.25s 3 W"]) {
    assert.ok(render(line("{Time[]" + value + "}")).includes("<time>" + value + "</time>"), value);
    assert.ok(render(line("{Time[datetime-[" + value + "]]{Strong[]date}}")).includes('<time dateTime="' + value + '"><strong>date</strong></time>'), value);
  }
  for (const value of ["0000", "1900-02-29", "2024-04-31", "2021-W53", "24:00", "12:30:60",
    "12:30:00.1234", "2024-00", "2024-12-09T12:30-00:00", "P", "PT", "P1DT", "P1W", "P1M", "1.5m", "1d 2D"]) {
    assert.throws(() => render(line("{Time[]" + value + "}")), /Time without datetime/, value);
    assert.throws(() => render(line("{Time[datetime-[" + value + "]]label}")), /Invalid datetime/, value);
  }
  for (const name of ["Del", "Ins"]) {
    for (const value of ["23:59", "2024-W20", "2026-12-09T12:30", "PT1M"]) {
      assert.throws(() => render(line("{" + name + "[datetime-" + value + "]label}")), /Invalid datetime/);
    }
  }
});

test("diagnoses missing, invalid or duplicate attributes and disallowed descendants before rendering", () => {
  for (const [text, pattern] of [
    ["{Data[]item}", /Data requires value/],
    ["{Data[value-[]]item}", /Invalid value/],
    ["{Bdo[]abc}", /Bdo requires dir/],
    ["{Bdo[dir-auto]abc}", /Invalid dir/],
    ["{Bdi[dir-sideways]abc}", /Invalid dir/],
    ["{Dfn[title-A title-A]term}", /Duplicate title/],
    ["{Bdi[dir-ltr dir-rtl]x}", /Duplicate dir/],
    ["{Strong[datetime-2026-12-09]x}", /datetime is not a supported/],
    ["{[title-A]x}", /title is not a supported/],
    ["{Dfn[dir-ltr]x}", /dir is not a supported/],
    ["{Ruby[title-X]x=y}", /title is not a supported/],
    ["{Q[cite-[https://]]x}", /Invalid cite/],
    ["{Q[cite-[javascript:]]x}", /Invalid cite/],
    ["{Q[cite-[https://example.com/invalid path]]x}", /Invalid cite/],
    ['{Abbr[title="no"]x}', /takes classes only/],
    ['{Abbr[onload="no"]x}', /takes classes only/],
    ["{Dfn[]{Strong[]{Abbr[]{Dfn[]ancestor}}}}", /Dfn cannot contain a Dfn descendant/],
    ["{Time[]{Em[]2026-12-09}}", /Time without datetime requires plain text/],
    ["{Time[]2026{wbr[]}-12-09}", /Time without datetime/],
    ["{Ruby[]base={Em[]reading}}", /Ruby cannot contain nested/],
    ["{Ruby[]{Em[]base}=reading}", /Ruby cannot contain nested/],
    ["{wbr[font-bold]}", /wbr must be written as/],
    ["{wbr[]text}", /wbr must be written as/],
    ["{wbr[]{Strong[]child}}", /wbr cannot contain nested/],
    ["{Wbr[]}", /Unsupported inline function Wbr/],
    ["{Em[]{Link[href-/a]unavailable}}", /Button cannot contain a Link/],
    ["{Em[]{Strong[]missing}", /closing }/],
  ]) {
    const source = "Section[]\n  " + line(text, "Button");
    for (const build of [render, runtime]) {
      assert.throws(() => build(source), error => error.line === 2 && pattern.test(error.message), text);
    }
  }
  const depth = (count) => "{Em[]".repeat(count) + "content" + "}".repeat(count);
  assert.equal((render(line(depth(100))).match(/<em>/g) ?? []).length, 100);
  assert.throws(() => render(line(depth(5000))), /line 1: Inline nesting exceeds 128 levels/);
});

test("nested heading IDs use base text and break boundaries while text features are shared with Button", () => {
  const source = [
    line("{Strong[]Web{[text-blue-500] Design}}", "Heading2"),
    line("{Strong[]{Ruby[]創造=そうぞう}の未来}", "Heading2"),
    line("{Abbr[title-HTML]{Em[]Norm{wbr[]}al{br[sp]}Break}}", "Heading3"),
    line("{Abbr[title-Other]{Em[]Normal{br[pc]}Break}}", "Heading4"),
    line("{Data[value-X]{Strong[]Go}}", "Button"),
    'Heading5[id="manual"] "{Em[]Normal Break}"',
  ].join("\n");
  const { tree, styles } = compileTesselaneTemplate(source);
  const html = renderToStaticMarkup(renderTesselaneTree(tree));
  assert.deepEqual([...html.matchAll(/<h[1-6][^>]* id="([^"]+)"/g)].map(match => match[1]),
    ["web-design", "創造の未来", "normal-break", "normal-break-2", "manual"]);
  assert.match(html, /<abbr title="HTML"><em>Norm<wbr\/>al<br data-tsl-break="sp"\/>Break<\/em><\/abbr>/);
  assert.match(html, /<button class="ui ui-button" type="button"><data value="X"><strong>Go<\/strong><\/data><\/button>/);
  assert.equal(tree.responsiveBreaks, true);
  const css = generateTesselaneCss(undefined, [], { dom: true, responsiveBreaks: tree.responsiveBreaks, styleSets: styles.values() });
  assert.match(css, /@container body \(inline-size >= 64rem\)/);
});
