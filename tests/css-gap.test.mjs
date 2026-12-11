import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultUtilityResolver,
  resolveUtilityTheme,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { evaluate, tailwindDeclarations } from "./helpers/tailwind-reference.mjs";

const declarations = (token, resolve = defaultUtilityResolver) => resolve(token)?.declarations;

test("gap matches Tailwind CSS v4.3.5 at the reference width", async () => {
  const candidates = [
    "gap-0", "gap-1", "gap-2", "gap-2.5", "gap-4", "gap-8", "gap-px", "gap-x-4", "gap-y-6",
    "gap-x-px", "gap-[10px]", "gap-y-[2rem]", "gap-(--g)", "gap-x-[calc(1rem_+_2px)]",
  ];
  const reference = await tailwindDeclarations(candidates);
  for (const candidate of candidates) {
    const ours = declarations(candidate);
    assert.ok(ours, candidate);
    for (const [property, value] of reference.get(candidate)) {
      const px = (text) => text === "0" ? "0px" : text;
      assert.equal(px(evaluate(ours[property] ?? "(missing)")), px(evaluate(value)), `${candidate} ${property}`);
    }
  }
  // The same cqi scale as padding and margin.
  assert.deepEqual(declarations("gap-4"), { gap: "1.25cqi" });
  assert.deepEqual(declarations("gap-x-2"), { "column-gap": "0.625cqi" });
  assert.deepEqual(declarations("gap-y-1"), { "row-gap": "0.3125cqi" });
  for (const width of [1280, 640]) {
    assert.equal(evaluate(declarations("gap-4").gap, { width }), `${16 * width / 1280}px`);
  }
  const wide = createUtilityResolver(resolveUtilityTheme({ spacing: { referenceWidth: 1408, baseStep: 8 } }));
  assert.equal(evaluate(declarations("gap-2", wide).gap, { width: 1408 }), "16px");
});

test("gap, padding, and margin aggregate into util-spacing", () => {
  const styles = new Map();
  const { tree } = compileTesselaneTemplate(`Section[]
  Layout1[gap-4 p-2]
    "1",
    R1[gap-x-2 gap-y-[3px]]
      +[]
        +[gap-4 p-4 m-2 md:gap-8 rounded-lg]
          Detail[] "A"`, { styles });
  const css = generateTesselaneCss(undefined, [], { styleSets: styles.values() });
  const layout = tree.children[0].children[0];
  const wrapper = layout.children[0].children[0].children[0].children[0];

  assert.deepEqual(layout.classes, ["tesselane", "util-spacing"]);
  assert.deepEqual(wrapper.classes, ["wrapper", "util-spacing", "util-radius"]);
  assert.match(css, new RegExp(`\\.util-spacing:where\\(\\[data-tsl-style="${wrapper.attributes["data-tsl-style"]}"\\]\\) \\{\\n {2}gap: 1\\.25cqi;\\n {2}margin: 0\\.625cqi;\\n {2}padding: 1\\.25cqi;\\n\\}`));
  assert.match(css, /\{\n {2}column-gap: 0\.625cqi;\n {2}row-gap: 3px;\n\}/);
  assert.match(css, /@media \(width >= 48rem\) \{\n\.util-spacing:where\([^)]*\) \{\n {2}gap: 2\.5cqi;/);
  // Gap never sets display; the base rules decide the layout.
  assert.doesNotMatch(css, /util-spacing[^{]*\{[^}]*display/);
});

test("variants apply to gap but not to padding, margin, or radius (unchanged)", () => {
  assert.deepEqual(declarations("md:gap-8"), { gap: "2.5cqi" });
  assert.deepEqual(defaultUtilityResolver("hover:gap-x-2").variants, ["hover"]);
  for (const token of ["md:p-4", "hover:-m-2", "dark:rounded-lg", "focus:mx-1"]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }
});

test("rejects invalid gap values", () => {
  for (const token of ["gap-[1px;x]", "gap-[url(x)]", "gap-[red]", "-gap-4", "gap-z-4", "gap-auto", "gap-x-nonsense"]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }
});
