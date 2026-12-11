// The cqi utility convention: standard (scale and theme) values of padding,
// margin, gap, and font size become cqi; arbitrary `[...]`/`(...)` values keep
// the units that were written and share one validator.
import assert from "node:assert/strict";
import test from "node:test";
import {
  arbitraryLength,
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultUtilityResolver,
  gapDefinition,
  resolveUtilityTheme,
  spacingDefinition,
  typographyDefinition,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { tailwindDeclarations } from "./helpers/tailwind-reference.mjs";

const value = (token, resolve = defaultUtilityResolver) => {
  const utility = resolve(token);
  if (!utility) return;
  const declarations = utility.staticDeclarations ?? utility.declarations;
  return declarations[Object.keys(declarations)[0]];
};

/** [prefix, property] of every cqi utility. */
const families = [["p", "padding"], ["m", "margin"], ["gap", "gap"], ["text", "font-size"]];

test("standard values become cqi", () => {
  assert.equal(value("p-4"), "1.25cqi");
  assert.equal(value("m-2"), "0.625cqi");
  assert.equal(value("-m-4"), "-1.25cqi");
  assert.equal(value("gap-4"), "1.25cqi");
  assert.equal(value("gap-x-2.5"), "0.78125cqi");
  assert.equal(value("text-xl"), "1.5625cqi");
  assert.equal(value("text-2xl"), "1.875cqi");
});

test("arbitrary values keep their units", () => {
  // The examples of the specification.
  assert.equal(value("p-[16px]"), "16px");
  assert.equal(value("m-[1rem]"), "1rem");
  assert.equal(value("gap-[2rem]"), "2rem");
  assert.equal(value("text-[20px]"), "20px");
  assert.equal(value("text-[1.25rem]"), "1.25rem");

  const kept = [
    "16px", "1rem", "1.25rem", "1em", "1ex", "3ch", "1lh", "1rlh", "50%", "2cqi", "2cqw", "1cqmin",
    "10vw", "1dvh", "1svi", "1vmin", "1Q", "2mm", "1in", "12pt", "0",
    "calc(100%_-_2rem)", "calc(1rem_+_2px)", "calc(var(--x)_*_2)", "min(2cqi,16px)",
    "max(1rem,_2cqi)", "clamp(1rem,2cqi,3rem)", "var(--x)", "var(--x,4px)",
  ];
  for (const [prefix] of families) {
    for (const raw of kept) {
      const expected = raw.replace(/_/g, " ");
      assert.equal(value(`${prefix}-[${raw}]`), expected, `${prefix}-[${raw}]`);
    }
    // A variable keeps var(), with or without a length hint.
    assert.equal(value(`${prefix}-(length:--size)`), "var(--size)", prefix);
    assert.equal(value(`${prefix}-[length:1.5rem]`), "1.5rem", prefix);
    assert.equal(value(`${prefix}-[percentage:10%]`), "10%", prefix);
  }
  // `p-(--x)`, `m-(--x)`, and `gap-(--x)` are lengths; `text-(--x)` is a color (as in Tailwind).
  assert.equal(value("p-(--x)"), "var(--x)");
  assert.equal(value("gap-(--x)"), "var(--x)");
  assert.equal(defaultUtilityResolver("text-(--x)").group, "color");
  // Negative margin wraps the written value.
  assert.equal(value("-m-[1rem]"), "calc(1rem * -1)");
  assert.equal(value("-m-(length:--s)"), "calc(var(--s) * -1)");
  assert.equal(value("m-[auto]"), "auto");
});

test("arbitrary values are not converted by the configured scale", () => {
  const resolve = createUtilityResolver(resolveUtilityTheme({
    spacing: { referenceWidth: 1408, baseStep: 8 },
    fontSize: { referenceWidth: 640 },
  }));
  assert.equal(value("p-4", resolve), "2.272727cqi");
  assert.equal(value("text-xl", resolve), "3.125cqi");
  for (const [token, expected] of [
    ["p-[16px]", "16px"], ["m-[1rem]", "1rem"], ["gap-[2rem]", "2rem"],
    ["text-[20px]", "20px"], ["text-[1.25rem]", "1.25rem"], ["p-[2cqi]", "2cqi"],
  ]) {
    assert.equal(value(token, resolve), expected, token);
  }
});

test("match Tailwind CSS v4.3.5 for arbitrary values", async () => {
  const candidates = families.flatMap(([prefix]) => [
    `${prefix}-[16px]`, `${prefix}-[1rem]`, `${prefix}-[2cqi]`, `${prefix}-[50%]`,
    `${prefix}-[length:3px]`, `${prefix}-(length:--s)`, `${prefix}-[calc(100%_-_2rem)]`,
  ]);
  const reference = await tailwindDeclarations(candidates);
  // Tailwind formats commas and operators; TESSELANE keeps the written text.
  const normalize = (text) => text.replace(/\s+/g, "");
  for (const candidate of candidates) {
    const [property, expected] = [...reference.get(candidate)][0];
    const utility = defaultUtilityResolver(candidate);
    const declarations = utility.staticDeclarations ?? utility.declarations;
    assert.equal(normalize(declarations[property]), normalize(expected), candidate);
  }
});

test("one validator for every cqi utility", () => {
  const rejected = [
    // not CSS for a length
    "red", "#fff", "auto_auto", "1.5", "url(x)", "attr(x)", "env(safe-area-inset-top)", "inherit",
    "1px;color:red", "1px}x", "1px/**/", "\"1px\"", "1px\\3b", "expression(1)",
    // type errors and syntax browsers drop
    "calc(1px*2px)", "calc(2/1px)", "calc(1px_+_2deg)", "calc(1rem+2px)", "calc(1px,2px)",
    "clamp(1rem,2cqi)", "min(1px,1)", "1px_2px", "9999999999px", "1foo",
    // a hint that is not a length
    "color:red", "number:2", "length:red",
  ];
  // `text-[red]` is a text color; it must never become a font size.
  const declared = (token, property) => {
    const utility = defaultUtilityResolver(token);
    return utility && (utility.staticDeclarations ?? utility.declarations)[property];
  };
  for (const [prefix, property] of families) {
    for (const raw of rejected) {
      assert.equal(declared(`${prefix}-[${raw}]`, property), undefined, `${prefix}-[${raw}]`);
    }
    assert.equal(declared(`${prefix}-(color:--x)`, property), undefined, `${prefix}-(color:--x)`);
  }
  // Negatives: only margin (and negative math results, which are the author's choice).
  for (const token of ["p-[-4px]", "gap-[-4px]", "text-[-4px]", "-p-[4px]", "-gap-[4px]", "-m-[auto]"]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }
  assert.equal(value("m-[-4px]"), "-4px");

  // The resolver uses the rule objects of the definitions with the shared helper.
  for (const [token, rule, raw] of [
    ["p-[1px_2px]", spacingDefinition.arbitrary.padding, "[1px_2px]"],
    ["m-[auto]", spacingDefinition.arbitrary.margin, "[auto]"],
    ["gap-[length:2rem]", gapDefinition.arbitrary, "[length:2rem]"],
    ["text-[percentage:80%]", typographyDefinition.fontSizeArbitrary, "[percentage:80%]"],
  ]) {
    assert.equal(value(token), arbitraryLength(raw, rule), token);
  }
});

test("arbitrary and standard values aggregate together and keep stable identifiers", () => {
  const source = '+[p-[16px] m-4 gap-[2rem] -mx-[1rem]]\n  Detail[text-[20px] p-2] "A"';
  const styles = new Map();
  const { tree } = compileTesselaneTemplate(source, { styles });
  const css = generateTesselaneCss(undefined, [], { styleSets: styles.values() });
  assert.match(css, /\.util-spacing:where\([^)]*\) \{\n {2}gap: 2rem;\n {2}margin: 1\.25cqi;\n {2}padding: 16px;\n {2}margin-inline: calc\(1rem \* -1\);\n\}/);
  assert.match(css, /\.ui:where\([^)]*\) \{\n {2}font-size: 20px;\n\}/);
  assert.match(css, /\.util-spacing:where\([^)]*\) \{\n {2}padding: 0\.625cqi;\n\}/);

  const ids = (resolve) => JSON.stringify(compileTesselaneTemplate(source, { resolve }).tree)
    .match(/"data-tsl-style":"[^"]+"/g);
  assert.deepEqual(ids(defaultUtilityResolver), JSON.stringify(tree).match(/"data-tsl-style":"[^"]+"/g));
  assert.deepEqual(ids(createUtilityResolver(resolveUtilityTheme({ spacing: { referenceWidth: 1408 } }))), ids(defaultUtilityResolver));
});
