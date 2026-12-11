import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultFontSizeTokens,
  defaultFontWeightTokens,
  defaultLetterSpacingTokens,
  defaultLineHeightTokens,
  defaultUtilityResolver,
  resolveUtilityTheme,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import {
  evaluate,
  tailwindDeclarations,
  tailwindTheme,
  tailwindVersion,
} from "./helpers/tailwind-reference.mjs";

const sizes = ["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl", "8xl", "9xl"];
const resolved = (token, resolve = defaultUtilityResolver) => {
  const utility = resolve(token);
  return utility && (utility.staticDeclarations ?? utility.declarations);
};

function compile(source) {
  const styles = new Map();
  compileTesselaneTemplate(source, { styles });
  return generateTesselaneCss(undefined, [], { styleSets: styles.values() }).replace(/\/\*![\s\S]*?\*\/\n/, "");
}

/** Compares evaluated declarations with Tailwind's at the reference width. */
async function compareWithTailwind(candidates, width = 1280) {
  const reference = await tailwindDeclarations(candidates);
  for (const candidate of candidates) {
    const tailwind = reference.get(candidate);
    assert.ok(tailwind, `Tailwind ${tailwindVersion} generates ${candidate}`);
    const ours = resolved(candidate);
    assert.ok(ours, `TESSELANE resolves ${candidate}`);
    for (const [property, value] of tailwind) {
      if (property.startsWith("--tw-")) continue;
      assert.equal(
        evaluate(ours[property] ?? "(missing)", { width }),
        evaluate(value),
        `${candidate} ${property}`
      );
    }
  }
}

test("typography tokens equal Tailwind CSS v4.3.5", () => {
  assert.equal(tailwindVersion, "4.3.5");
  for (const name of sizes) {
    const token = defaultFontSizeTokens.get(name);
    assert.equal(token.size, Number.parseFloat(tailwindTheme.get(`--text-${name}`)) * 16, name);
    assert.equal(token.lineHeight, tailwindTheme.get(`--text-${name}--line-height`), name);
  }
  for (const [name, value] of defaultFontWeightTokens) {
    assert.equal(value, tailwindTheme.get(`--font-weight-${name}`), name);
  }
  for (const [name, value] of defaultLetterSpacingTokens) {
    assert.equal(value, tailwindTheme.get(`--tracking-${name}`), name);
  }
  for (const [name, value] of defaultLineHeightTokens) {
    assert.equal(value, name === "none" ? "1" : tailwindTheme.get(`--leading-${name}`), name);
  }
  assert.equal(defaultFontSizeTokens.size, sizes.length);
});

test("matches Tailwind's typography output at the 1280px reference width", async () => {
  await compareWithTailwind([
    ...sizes.map((name) => "text-" + name),
    "text-xl/7", "text-xl/[1.5]", "text-xl/loose", "text-9xl/none", "text-2xl/7.5",
    "text-[22px]", "text-[length:16px]", "text-[1em]", "text-[22px]/[1.2]",
    "leading-none", "leading-tight", "leading-snug", "leading-normal", "leading-relaxed",
    "leading-loose", "leading-6", "leading-7", "leading-2.5", "leading-[1.5]", "leading-[20px]",
    ...[...defaultFontWeightTokens.keys()].map((name) => "font-" + name),
    "font-[550]", "font-[var(--w)]",
    ...[...defaultLetterSpacingTokens.keys()].map((name) => "tracking-" + name),
    "-tracking-wide", "-tracking-tighter", "tracking-[0.1em]", "-tracking-[0.1em]",
  ]);
});

test("font sizes are cqi of the reference width", () => {
  assert.deepEqual(resolved("text-xl"), { "font-size": "1.5625cqi", "line-height": "calc(1.75 / 1.25)" });
  assert.deepEqual(resolved("text-2xl"), { "font-size": "1.875cqi", "line-height": "calc(2 / 1.5)" });
  for (const name of sizes) {
    const px = defaultFontSizeTokens.get(name).size;
    for (const width of [1280, 640]) {
      assert.equal(
        evaluate(resolved("text-" + name)["font-size"], { width }),
        `${px * width / 1280}px`,
        `${name} at ${width}px`
      );
    }
  }

  const wide = createUtilityResolver(resolveUtilityTheme({ spacing: { referenceWidth: 1408 } }));
  for (const name of sizes) {
    const px = defaultFontSizeTokens.get(name).size;
    assert.equal(evaluate(resolved("text-" + name, wide)["font-size"], { width: 1408 }), `${px}px`, name);
  }

  // Arbitrary values keep their units.
  assert.deepEqual(resolved("text-[22px]"), { "font-size": "22px" });
  assert.deepEqual(resolved("text-[clamp(1rem,2cqi,3rem)]"), { "font-size": "clamp(1rem,2cqi,3rem)" });
  assert.deepEqual(resolved("text-(length:--size)"), { "font-size": "var(--size)" });
});

test("tells font sizes and text colors apart", () => {
  const groups = (token) => defaultUtilityResolver(token)?.group;

  assert.equal(groups("text-xl"), "typography");
  assert.equal(groups("text-red-500"), "color");
  assert.equal(groups("text-red-500/50"), "color");
  assert.equal(groups("text-xl/7"), "typography");
  assert.equal(groups("text-[22px]"), "typography");
  assert.equal(groups("text-[length:16px]"), "typography");
  assert.equal(groups("text-[#ff0000]"), "color");
  assert.equal(groups("text-[color:var(--x)]"), "color");
  assert.equal(groups("text-(--brand)"), "color");
  assert.equal(groups("text-(length:--size)"), "typography");
  assert.equal(groups("text-current"), "color");

  const css = compile('Heading2[text-xl text-red-500 font-bold tracking-wide] "A"');
  assert.match(css, /\.ui:where\(\[data-tsl-style="[^"]+"\]\) \{\n {2}--tsl-text-color: var\(--color-red-500\);\n {2}color: var\(--tsl-text-color\);\n {2}font-size: 1\.5625cqi;\n {2}line-height: calc\(1\.75 \/ 1\.25\);\n {2}font-weight: 700;\n {2}letter-spacing: 0\.025em;\n\}/);
});

test("line height precedence follows Tailwind", () => {
  const block = (source) => /\{\n([^}]*)\}/.exec(compile(`Detail[${source}] "A"`))[1];

  // A size brings its default line height.
  assert.match(block("text-xl"), /line-height: calc\(1\.75 \/ 1\.25\);/);
  // leading-* wins over the size's default, in any class order.
  for (const source of ["text-xl leading-6", "leading-6 text-xl"]) {
    const text = block(source);
    assert.match(text, /line-height: 1\.5rem;/, source);
    assert.doesNotMatch(text, /calc\(1\.75/, source);
  }
  // The slash modifier sets the line height directly.
  assert.match(block("text-xl/7"), /line-height: 1\.75rem;/);
  assert.match(block("text-2xl leading-none"), /line-height: 1;/);
  // Like Tailwind, a later leading-* also wins over a slash modifier.
  assert.match(block("text-xl/7 leading-none"), /line-height: 1;/);

  // Across variants the size defers to leading through a variable.
  const css = compile('Detail[text-xl md:leading-6 hover:text-2xl] "A"');
  assert.match(css, /line-height: var\(--tsl-leading, calc\(1\.75 \/ 1\.25\)\);/);
  assert.match(css, /--tsl-leading: 1\.5rem;\n {2}line-height: 1\.5rem;/);
  assert.match(css, /@property --tsl-leading \{\n {2}syntax: "\*";\n {2}inherits: false;\n\}/);
  // Without cross-variant coupling no variable is emitted.
  assert.doesNotMatch(compile('Detail[text-xl leading-6] "A"'), /--tsl-leading/);
});

test("supports variants on typography", () => {
  const css = compile('Button[font-normal hover:font-bold md:text-2xl dark:tracking-wide focus:leading-6] "B"');

  assert.match(css, /@media \(hover: hover\) \{\n\.ui:where\(\[data-tsl-style="[^"]+"\]\):hover \{\n {2}font-weight: 700;/);
  assert.match(css, /@media \(width >= 48rem\) \{\n\.ui:where\([^)]+\) \{\n {2}font-size: 1\.875cqi;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\n\.ui:where\([^)]+\) \{\n {2}letter-spacing: 0\.025em;/);
  // focus:leading-6 and md:text-2xl use different variants: the size defers
  // to the leading variable.
  assert.match(css, /:focus \{\n {2}--tsl-leading: 1\.5rem;\n {2}line-height: 1\.5rem;/);
  assert.match(css, /line-height: var\(--tsl-leading, calc\(2 \/ 1\.5\)\);/);
});

test("rejects invalid values and keeps unknown classes", () => {
  for (const token of [
    "text-[url(x)]", "text-[22px;color:red]", "text-xl/7.3", "text-xl/[url(x)]",
    "text-10xl", "text-[calc(1rem+2px)]", "leading-2.3", "leading-[1;x]", "font-[bold]", "font-sans",
    "font-[1001]", "tracking-[red]", "tracking-huge", "-text-xl", "-font-bold",
  ]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }

  const styles = new Map();
  const { tree } = compileTesselaneTemplate('Detail[font-sans text-xl my-class] "A"', { styles });
  const detail = tree.children[0].children[0].children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual(detail.classes, ["ui", "ui-detail", "font-sans", "my-class"]);
});
