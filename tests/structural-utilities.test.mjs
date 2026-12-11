import assert from "node:assert/strict";
import test from "node:test";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css-aggregate.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";

const css = generateTesselaneCss(undefined, [], { dom: true });
const compile = source => compileTesselaneTemplate(source);
const grid = source => compile("Section[]\n  Layout1[]\n" + source).tree.children[0].children[0];
const wrapper = source => compile(source).tree.children[0].children[0].children[0].children[0].children[0];

test("standard columns validate, deduplicate and auto-place; named areas retain ownership", () => {
  for (const pair of ["1/4", "1/3", "2/3", "2/4"]) {
    const root = grid(`    R1[${pair} ${pair}]\n    R2[]`);
    assert.equal(root.attributes["data-tsl-grid"], "standard");
    assert.deepEqual(root.children.map(c => c.classes), [["column", "column-" + pair], ["column", "column-2/3"]]);
    assert.equal(root.children[0].style["grid-area"], undefined);
    assert.ok(css.includes(' > tsl-column.column-' + pair.replace("/", "\\/") + ') { grid-column: ' + pair.replace("/", " / ")));
  }
  for (const invalid of ["2/5", "1/4 2/4"]) assert.throws(() => grid(`    R1[${invalid}]`), /column placement/);
  const named = grid('    "1 2",\n    R1[2/3]\n    R2[]');
  assert.equal(named.attributes["data-tsl-grid"], undefined);
  assert.deepEqual(named.children.map(c => c.style["grid-area"]), ["tsl-area-1", "tsl-area-2"]);
  assert.deepEqual(wrapper("+[1/4]").classes, ["wrapper", "1/4"]);
  assert.equal(generateTesselaneCss(undefined, []), "");
});

test("all twelve alignment classes are shared across tags, flow and spelling", () => {
  for (const tag of ["", "article", "aside", "nav"]) for (const sign of ["+", "-"]) {
    for (const [main, j] of Object.entries({start:"s", center:"c", end:"e", between:"b"})) {
      for (const [cross, a] of Object.entries({start:"s", center:"c", end:"e"})) {
        const group = sign + tag;
        const long = wrapper(group + `[items-${cross} justify-${main} items-${cross}]`);
        assert.deepEqual(long, wrapper(group + `[${j}/${a}]`));
        assert.deepEqual(long.classes, ["wrapper", "row-" + j + "/" + a]);
        const rules = css.split("\n").filter(line => line.includes(".row-" + j + "\\/" + a));
        assert.equal(rules.length, 2);
        assert.ok(rules.every(rule => rule.startsWith(":where(tesselane-dom .wrapper:is(")));
        assert.ok(rules.some(rule => rule.includes(`justify-content: ${main === "between" ? "space-between" : main === "center" ? main : `flex-${main}`};`)));
        assert.ok(rules.some(rule => rule.includes(`align-items: ${cross === "center" ? cross : `flex-${cross}`};`)));
      }
    }
  }
  assert.throws(() => wrapper("+[c/c justify-end]"), /conflicting wrapper alignment/);
  assert.deepEqual(wrapper("+[justify-around justify-evenly]").classes, ["wrapper","justify-around","justify-evenly"]);
});

test("single axes and SP:PC values use the existing style set and named container", () => {
  const single = compile("+nav[items-end]");
  const rules = generateTesselaneCss(undefined, [], { styleSets: single.styles.values() });
  assert.match(rules, /align-items: flex-end/);
  assert.doesNotMatch(rules, /justify-content/);
  assert.deepEqual(compile("-nav[s/c:b/e]").tree, compile("-nav[justify-start:between items-center:end]").tree);
  const source = "+article[justify-start:end items-center flex-wrap]";
  const result = compile(source);
  assert.equal(result.styles.size, 1);
  assert.deepEqual(result.tree, compile(source).tree);
  const responsive = generateTesselaneCss(undefined, [], { styleSets: result.styles.values() });
  assert.match(responsive, /@container body.*justify-content: flex-end/s);
  assert.match(responsive, /justify-content: flex-start/);
  assert.match(responsive, /align-items: center/);
  assert.match(responsive, /flex-wrap: wrap/);
});

test("standard tracks derive CQI from the column span only when its maximum is known", () => {
  const source = section => [
    section, '  Layout1[maxWidth="640"]',
    '    R1[1/4]', '      Detail[p-4] "a"',
    '    R2[1/3]', '      Detail[p-4] "b"',
    '    R3[]', '      Detail[p-4] "c"',
    '    R4[2/4]', '      Detail[p-4] "d"',
  ].join("\n");
  const result = compile(source('Section[maxWidth="1280"]'));
  assert.deepEqual([...result.styles.values()].map(set => set.utilities[0].declarations.padding), [
    "1.25cqi", "1.666667cqi", "2.5cqi",
  ]);
  assert.equal(result.diagnostics.length, 0);
  const unknown = source("Section[]");
  assert.equal(compile(unknown).diagnostics.length, 3);
  assert.throws(() => compileTesselaneTemplate(unknown, { layout: { unresolvedColumns: "error" } }), /no determined max width/);
});
