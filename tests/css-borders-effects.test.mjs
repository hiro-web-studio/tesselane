import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  defaultInsetShadowTokens,
  defaultShadowTokens,
  defaultUtilityResolver,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import {
  evaluate,
  tailwindDeclarations,
  tailwindTheme,
} from "./helpers/tailwind-reference.mjs";

const resolved = (token) => {
  const utility = defaultUtilityResolver(token);
  return utility && (utility.staticDeclarations ?? utility.declarations);
};

function compile(source) {
  const styles = new Map();
  compileTesselaneTemplate(source, { styles });
  return generateTesselaneCss(undefined, [], { styleSets: styles.values() }).replace(/\/\*![\s\S]*?\*\/\n/, "");
}

const block = (source) => {
  const css = compile(`Detail[${source}] "A"`);
  return [...css.matchAll(/\.ui:where\([^)]*\) \{\n([^}]*)\}/g)].map(([, body]) => body).join("");
};

/** Tailwind's variable names and ring offset mapped onto TESSELANE's. */
function normalizeTailwind(value) {
  return value
    .replace(/--tw-/g, "--tsl-")
    .replace(/calc\((\S+) \+ var\(--tsl-ring-offset-width\)\)/g, "$1")
    .replace(/var\(--tsl-ring-inset, \)/g, "var(--tsl-ring-inset,)")
    .replace(/var\(--tsl-ring-offset-shadow\), /g, "")
    .replace(/var\(--(text|tracking|leading|font-weight|shadow|inset-shadow)-([\w-]+)\)/g, (match, family, name) =>
      tailwindTheme.get(`--${family}-${name}`) ?? match);
}

test("border width and style match Tailwind CSS v4.3.5", async () => {
  const candidates = [
    "border", "border-0", "border-2", "border-4", "border-8", "border-x-2", "border-y-4",
    "border-s-2", "border-e-2", "border-bs-2", "border-be-2", "border-t-2", "border-r-2",
    "border-b-2", "border-l-2", "border-x", "border-[3px]", "border-[length:3px]",
    "border-(length:--width)", "border-solid", "border-dashed", "border-dotted",
    "border-double", "border-none", "border-hidden",
  ];
  const reference = await tailwindDeclarations(candidates);
  // Without Preflight, Tailwind relies on @property --tw-border-style's
  // initial value `solid`; TESSELANE writes solid itself.
  const variables = new Map([["--tw-border-style", "solid"]]);
  for (const candidate of candidates) {
    const ours = resolved(candidate);
    assert.ok(ours, candidate);
    for (const [property, value] of reference.get(candidate)) {
      if (property.startsWith("--tw-")) continue;
      assert.equal(evaluate(ours[property] ?? "(missing)"), evaluate(value, { variables }), `${candidate} ${property}`);
    }
  }
});

test("box shadow, inset shadow, ring, and inset ring match Tailwind's variables", async () => {
  const candidates = [
    "shadow", "shadow-2xs", "shadow-xs", "shadow-sm", "shadow-md", "shadow-lg", "shadow-xl",
    "shadow-2xl", "shadow-inner", "shadow-none", "shadow-xl/20", "shadow-md/[0.3]",
    "shadow-[0_0_2px]", "shadow-[0_0_2px_red]", "shadow-(--custom)",
    "shadow-red-500", "shadow-red-500/50", "shadow-[#f00]", "shadow-(color:--c)",
    "inset-shadow-2xs", "inset-shadow-xs", "inset-shadow-sm", "inset-shadow-none",
    "inset-shadow-sm/50", "inset-shadow-red-500", "inset-shadow-blue-500/25",
    "ring", "ring-0", "ring-2", "ring-4", "ring-[3px]", "ring-red-500", "ring-red-500/50",
    "ring-(--r)", "ring-inset", "inset-ring", "inset-ring-2", "inset-ring-red-500",
  ];
  const reference = await tailwindDeclarations(candidates);
  for (const candidate of candidates) {
    const ours = resolved(candidate);
    assert.ok(ours, candidate);
    const expected = reference.get(candidate);
    assert.ok(expected, candidate);
    for (const [property, value] of expected) {
      const name = property.replace(/^--tw-/, "--tsl-");
      // Tailwind writes `/[0.3]` as `0.3`, which its own `<percentage>`
      // registration rejects; TESSELANE writes the valid `30%`.
      const expectedValue = name.endsWith("-alpha") && !value.endsWith("%") ? `${Number(value) * 100}%` : normalizeTailwind(value);
      assert.equal(ours[name], expectedValue, `${candidate} ${property}`);
    }
  }
  for (const [name, value] of defaultShadowTokens) {
    const theme = name === "DEFAULT" ? "--shadow" : name === "inner" ? "--shadow-inner" : `--shadow-${name}`;
    if (tailwindTheme.has(theme)) assert.equal(value, tailwindTheme.get(theme), name);
  }
  for (const [name, value] of defaultInsetShadowTokens) {
    assert.equal(value, tailwindTheme.get(`--inset-shadow-${name}`), name);
  }
});

test("opacity matches Tailwind and differs from color alpha", async () => {
  const candidates = ["opacity-0", "opacity-5", "opacity-25", "opacity-50", "opacity-75", "opacity-100",
    "opacity-[.67]", "opacity-[67%]", "opacity-(--o)"];
  const reference = await tailwindDeclarations(candidates);
  const number = (value) => value.endsWith("%") ? Number.parseFloat(value) / 100 : value.startsWith("var(") ? value : Number(value);
  for (const candidate of candidates) {
    assert.deepEqual(number(resolved(candidate).opacity), number(reference.get(candidate).get("opacity")), candidate);
  }
  assert.deepEqual(resolved("opacity-50"), { opacity: "0.5" });
  // Color alpha mixes the color only; opacity is not set.
  assert.deepEqual(resolved("bg-black/50"), {
    "background-color": "color-mix(in oklab, var(--color-black) 50%, transparent)",
  });
  const both = block("opacity-50 bg-black/50");
  assert.match(both, /opacity: 0\.5;/);
  assert.match(both, /--tsl-bg-color: color-mix\(in oklab, var\(--color-black\) 50%, transparent\);/);
});

test("combines border width, style, color, and radius on one element", () => {
  const css = compile('Detail[border border-2 border-red-500 border-dashed rounded-lg] "A"');
  const role = /\.ui:where\([^)]*\) \{\n([^}]*)\}/.exec(css)[1];

  assert.match(role, /--tsl-border-color: var\(--color-red-500\);\n {2}border-color: var\(--tsl-border-color\);/);
  assert.match(role, /border-width: 2px;/);
  assert.match(role, /border-style: dashed;/);
  assert.doesNotMatch(role, /border-style: solid|border-width: 1px|border:|border-radius/);
  assert.match(css, /\.util-radius:where\([^)]*\) \{\n {2}border-radius: 0\.5rem;\n\}/);
  // `border` alone is visible without Preflight.
  assert.match(block("border"), /border-style: solid;\n {2}border-width: 1px;/);
  // A style in another variant is shared through a variable.
  const variants = compile('Detail[border-2 md:border-dashed] "A"');
  assert.match(variants, /border-style: var\(--tsl-border-style, solid\);\n {2}border-width: 2px;/);
  assert.match(variants, /--tsl-border-style: dashed;\n {2}border-style: dashed;/);
  assert.match(variants, /@property --tsl-border-style \{/);
});

test("shadow, inset shadow, ring, and inset ring combine instead of replacing", () => {
  const body = block("shadow-md inset-shadow-sm ring-2 ring-red-500 inset-ring-2 inset-ring-blue-500 shadow-red-500/50");
  for (const pattern of [
    /--tsl-shadow: 0 4px 6px -1px var\(--tsl-shadow-color, rgb\(0 0 0 \/ 0\.1\)\), 0 2px 4px -2px var\(--tsl-shadow-color, rgb\(0 0 0 \/ 0\.1\)\);/,
    /--tsl-shadow-color: color-mix\(in oklab, color-mix\(in oklab, var\(--color-red-500\) 50%, transparent\) var\(--tsl-shadow-alpha\), transparent\);/,
    /--tsl-inset-shadow: inset 0 2px 4px var\(--tsl-inset-shadow-color, rgb\(0 0 0 \/ 0\.05\)\);/,
    /--tsl-ring-shadow: var\(--tsl-ring-inset,\) 0 0 0 2px var\(--tsl-ring-color, currentcolor\);/,
    /--tsl-ring-color: var\(--color-red-500\);/,
    /--tsl-inset-ring-shadow: inset 0 0 0 2px var\(--tsl-inset-ring-color, currentcolor\);/,
    /--tsl-inset-ring-color: var\(--color-blue-500\);/,
  ]) {
    assert.match(body, pattern);
  }
  assert.equal(body.match(/box-shadow:/g).length, 1, "one combined box-shadow");
  assert.match(body, /box-shadow: var\(--tsl-inset-shadow\), var\(--tsl-inset-ring-shadow\), var\(--tsl-ring-shadow\), var\(--tsl-shadow\);/);

  const css = compile('Detail[shadow-md ring-2] "A"');
  assert.match(css, /@property --tsl-shadow \{\n {2}syntax: "\*";\n {2}inherits: false;\n {2}initial-value: 0 0 #0000;\n\}/);
  assert.match(css, /@property --tsl-inset-shadow \{[^}]*initial-value: 0 0 #0000;/);
  // Only variables that are used are registered.
  assert.doesNotMatch(css, /--tsl-shadow-alpha|--tsl-inset-shadow-alpha/);
  assert.match(compile('Detail[shadow-red-500] "A"'), /@property --tsl-shadow-alpha \{\n {2}syntax: "<percentage>";\n {2}inherits: false;\n {2}initial-value: 100%;/);
  // Palette colors used only by shadows and rings are declared once.
  assert.equal(compile('Detail[ring-red-500 shadow-red-500 text-red-500] "A"').match(/--color-red-500: oklch/g).length, 1);
});

test("variants apply to borders and effects", () => {
  const css = compile('Button[shadow-sm hover:shadow-lg focus:ring-2 dark:border-2 md:opacity-50] "B"');
  assert.match(css, /@media \(hover: hover\) \{\n\.ui:where\([^)]*\):hover \{\n {2}--tsl-shadow: 0 10px 15px/);
  assert.match(css, /:focus \{\n {2}--tsl-ring-shadow:/);
  assert.match(css, /@media \(width >= 48rem\) \{\n\.ui:where\([^)]*\) \{\n {2}opacity: 0\.5;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\n\.ui:where\([^)]*\) \{\n {2}border-style: solid;\n {2}border-width: 2px;/);
});

test("rejects invalid values", () => {
  for (const token of [
    "border-1.5", "border-[1px;color:red]", "border-[url(x)]", "border-wavy", "border-x-[3px;x]",
    "shadow-[url(x)]", "shadow-[0_0_2px;x]", "shadow-huge", "shadow-none/50", "inset-shadow-[1px;x]",
    "ring-1.5", "ring-[1px;x]", "inset-ring-[url(x)]",
    "opacity-101", "opacity-[2;x]", "opacity-[url(x)]", "opacity-[red]", "-opacity-50",
  ]) {
    assert.equal(defaultUtilityResolver(token), undefined, token);
  }
});
