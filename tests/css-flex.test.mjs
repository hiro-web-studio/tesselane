// Flex utilities (Tailwind CSS v4.3.5): basis, wrap, flex, grow, shrink, order.
import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultContainerTokens,
  defaultUtilityResolver,
  resolveUtilityTheme,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss, validateTesselaneCssConfig } from "../packages/tesselane/dist/core/css.js";
import { evaluate, tailwindDeclarations, tailwindTheme } from "./helpers/tailwind-reference.mjs";

const declarations = (token, resolve = defaultUtilityResolver) => resolve(token)?.declarations;

const candidates = {
  basis: ["basis-0", "basis-0.5", "basis-1", "basis-1.5", "basis-2", "basis-4", "basis-8", "basis-16", "basis-32", "basis-px",
    "basis-auto", "basis-full", "basis-1/2", "basis-1/3", "basis-2/3", "basis-3/4", "basis-3xs", "basis-xs", "basis-sm",
    "basis-7xl", "basis-[20px]", "basis-[2rem]", "basis-[30%]", "basis-[length:30px]", "basis-(--custom)", "basis-(length:--custom)"],
  wrap: ["flex-nowrap", "flex-wrap", "flex-wrap-reverse"],
  flex: ["flex-1", "flex-2", "flex-0", "flex-auto", "flex-initial", "flex-none", "flex-1/2", "flex-[2_2_0%]", "flex-[1_1_auto]", "flex-(--custom-flex)"],
  grow: ["grow", "grow-0", "grow-1", "grow-2", "grow-[1.5]", "grow-(--custom-grow)"],
  shrink: ["shrink", "shrink-0", "shrink-1", "shrink-2", "shrink-[1.5]", "shrink-(--custom-shrink)"],
  order: ["order-first", "order-last", "order-none", "order-0", "order-1", "order-2", "order-12", "order-13", "-order-1",
    "-order-12", "order-[15]", "-order-[2]", "order-(--custom-order)"],
};

test("match Tailwind CSS v4.3.5 (numeric basis at the 1280px reference)", async () => {
  const all = Object.values(candidates).flat();
  const reference = await tailwindDeclarations(all);
  for (const candidate of all) {
    const ours = declarations(candidate);
    assert.ok(ours, candidate);
    const expected = reference.get(candidate);
    assert.ok(expected, `Tailwind generates ${candidate}`);
    for (const [property, value] of expected) {
      const tailwind = value.replace(/var\((--container-[\w-]+)\)/, (_, name) => tailwindTheme.get(name));
      const mine = ours[property];
      assert.ok(mine !== undefined, `${candidate} ${property}`);
      if (/cqi|var\(--spacing\)/.test(mine + tailwind)) {
        const px = (text) => text === "0" ? "0px" : text;
        assert.equal(px(evaluate(mine)), px(evaluate(tailwind)), `${candidate} ${property}`);
      } else {
        assert.equal(mine, tailwind === "0px" ? "0" : tailwind, `${candidate} ${property}`);
      }
    }
  }
  for (const [name, value] of defaultContainerTokens) assert.equal(value, tailwindTheme.get(`--container-${name}`), name);
});

test("only numeric basis is cqi; fractions, names, keywords, and arbitrary values are not", () => {
  assert.deepEqual(declarations("basis-4"), { "flex-basis": "1.25cqi" });
  assert.deepEqual(declarations("basis-0.5"), { "flex-basis": "0.15625cqi" });
  assert.equal(defaultUtilityResolver("basis-4").relative, true);
  for (const [token, value] of [
    ["basis-auto", "auto"], ["basis-full", "100%"], ["basis-1/2", "calc(1 / 2 * 100%)"],
    ["basis-1/3", "calc(1 / 3 * 100%)"], ["basis-px", "1px"], ["basis-[20px]", "20px"], ["basis-[2rem]", "2rem"],
    ["basis-xs", "20rem"], ["basis-(--custom)", "var(--custom)"],
  ]) {
    assert.deepEqual(declarations(token), { "flex-basis": value }, token);
    assert.equal(defaultUtilityResolver(token).relative, undefined, token);
  }
  // flex-* shorthands keep Tailwind's values (their basis is not converted).
  assert.deepEqual(declarations("flex-1"), { flex: "1" });
  assert.deepEqual(declarations("flex-initial"), { flex: "0 auto" });
  assert.deepEqual(declarations("flex-1/2"), { flex: "calc(1/2 * 100%)" });
});

test("display flex, the two flex directions, and list-none", () => {
  assert.deepEqual(declarations("flex"), { display: "flex" });
  assert.deepEqual(declarations("flex-row"), { "flex-direction": "row" });
  assert.deepEqual(declarations("flex-col"), { "flex-direction": "column" });
  assert.deepEqual(declarations("list-none"), { "list-style-type": "none" });
  assert.deepEqual(defaultUtilityResolver("flex-col:row").responsive.declarations, { "flex-direction": "row" });
  assert.deepEqual(declarations("hover:flex-row"), { "flex-direction": "row" });
});

test("rejects invalid values", () => {
  for (const token of [
    "basis-[red]", "basis-[url(x)]", "basis-[-4px]", "basis-[1px;x]", "basis-huge", "-basis-4", "basis-1/0", "basis-[color:red]",
    "flex-1.5", "flex-column", "flex-row-reverse", "inline-flex", "list-disc", "flex-[red]", "flex-[1;x]", "flex-[url(x)]", "flex-(color:--x)",
    "grow-1.5", "grow-[red]", "grow-[-1]", "-grow-1", "shrink-[1;x]", "shrink-huge",
    "order-1.5", "order-[1.5]", "order-[red]", "-order-first", "-order-none", "order-huge",
    "flex-wrap-hard",
  ]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }
});

test("cascade: a basis utility overrides the shorthand's basis", () => {
  const styles = new Map();
  compileTesselaneTemplate('Section[maxWidth="1280"]\n  Detail[basis-4 flex-1 grow-0 shrink order-last] "A"', { styles });
  const css = generateTesselaneCss(undefined, [], { styleSets: styles.values() });
  assert.match(css, /\{\n {2}order: 9999;\n {2}flex: 1;\n {2}flex-shrink: 1;\n {2}flex-grow: 0;\n {2}flex-basis: 1\.25cqi;\n\}/);
});

test("basis follows the column; wrap sits on inline wrappers; order keeps the DOM", () => {
  const styles = new Map();
  const { tree } = compileTesselaneTemplate([
    "Section[]",
    "  Layout1[]",
    '    "1 2",',
    '    R1[maxWidth="1280"]',
    "      -[flex-wrap gap-2]",
    '        Detail[basis-4 order-last] "first"',
    '        Detail[basis-1/2 order-first] "second"',
    '    R2[maxWidth="1408"]',
    "      -[flex-nowrap]",
    '        Detail[basis-4] "x"',
  ].join("\n"), { styles });
  const css = generateTesselaneCss(undefined, [], { styleSets: styles.values() });
  assert.match(css, /flex-basis: 1\.25cqi;/);
  assert.match(css, /flex-basis: 1\.136364cqi;/);
  assert.match(css, /\.wrapper:where\(\[data-tsl-style="[^"]+"\]\) \{\n {2}flex-wrap: wrap;\n\}/);
  assert.match(css, /\.util-spacing:where\(\[data-tsl-style="[^"]+"\]\) \{\n {2}gap: 0\.625cqi;\n\}/);
  // order changes only the visual order: DOM order and data-tsl-idx stay.
  const row = tree.children[0].children[0].children[0].children[0];
  assert.deepEqual(row.children[0].children.map((element) => [element.attributes["data-tsl-idx"], element.children[0].text]),
    [["1", "first"], ["2", "second"]]);
});

test("containers can be overridden and extended", () => {
  const resolve = createUtilityResolver(resolveUtilityTheme({ containers: { card: "22rem", xs: "300px" } }));
  assert.deepEqual(declarations("basis-card", resolve), { "flex-basis": "22rem" });
  assert.deepEqual(declarations("basis-xs", resolve), { "flex-basis": "300px" });
  assert.equal(defaultUtilityResolver("basis-card"), undefined);
  for (const [containers, message] of [
    [{ full: "1px" }, /containers\["full"\] must use a lowercase name/],
    [{ "4": "1px" }, /containers\["4"\] must use a lowercase name/],
    [{ card: "-1px" }, /containers\["card"\] must be a non-negative length/],
    [{ card: "red" }, /containers\["card"\] must be a non-negative length/],
  ]) {
    assert.throws(() => validateTesselaneCssConfig({ utilities: { containers } }), message, JSON.stringify(containers));
  }
});

test("SP:PC pairs for every flex family", () => {
  const reference = { mode: "column", width: 1408, key: "c1408" };
  for (const [token, sp, pc] of [
    ["basis-4:8", { "flex-basis": "1.136364cqi" }, { "flex-basis": "2.272727cqi" }],
    ["basis-1/2:full", { "flex-basis": "calc(1 / 2 * 100%)" }, { "flex-basis": "100%" }],
    ["basis-[30px]:[50%]", { "flex-basis": "30px" }, { "flex-basis": "50%" }],
    ["flex-nowrap:wrap", { "flex-wrap": "nowrap" }, { "flex-wrap": "wrap" }],
    ["flex-initial:1", { flex: "0 auto" }, { flex: "1" }],
    ["grow-0:1", { "flex-grow": "0" }, { "flex-grow": "1" }],
    ["shrink-0:1", { "flex-shrink": "0" }, { "flex-shrink": "1" }],
    ["order-first:last", { order: "-9999" }, { order: "9999" }],
    ["-order-1:2", { order: "calc(1 * -1)" }, { order: "calc(2 * -1)" }],
  ]) {
    const utility = defaultUtilityResolver(token, reference);
    assert.deepEqual(utility.declarations, sp, token);
    assert.deepEqual(utility.responsive.declarations, pc, token);
  }
  assert.throws(() => defaultUtilityResolver("flex-nowrap:1"), /different utility \(flex instead of flex-wrap\)/);
  assert.throws(() => defaultUtilityResolver("basis-4:[red]"), /not valid for basis-4/);
});
