import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { colorPalette } from "../packages/tesselane/dist/core/css-color-palette.js";
import { resolveColorUtility } from "../packages/tesselane/dist/core/css-colors.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";

const declarations = (token) => resolveColorUtility(token)?.declarations;
const properties = {
  text: "color", bg: "background-color", border: "border-color",
  "border-x": "border-inline-color", "border-y": "border-block-color",
  "border-s": "border-inline-start-color", "border-e": "border-inline-end-color",
  "border-bs": "border-block-start-color", "border-be": "border-block-end-color",
  "border-t": "border-top-color", "border-r": "border-right-color",
  "border-b": "border-bottom-color", "border-l": "border-left-color",
};

test("all 288 Tailwind v4.3.5 defaults are shared by text, background and border", () => {
  // SHA-256 of ordered [name,value] pairs extracted from the npm theme.css.
  assert.equal(createHash("sha256").update(JSON.stringify([...colorPalette])).digest("hex"),
    "3bbea91c009d6bc392b523d6ee6bd0c598dc72b8c1eded1adf532d158bd5ee4d");
  assert.equal(colorPalette.size, 288);
  for (const name of colorPalette.keys()) {
    for (const [prefix, property] of Object.entries(properties)) {
      assert.deepEqual(declarations(prefix + "-" + name), {
        [property]: "var(--color-" + name + ")",
      });
    }
  }
  for (const [prefix, property] of Object.entries(properties)) {
    for (const [name, value] of Object.entries({ inherit: "inherit", current: "currentcolor", transparent: "transparent" })) {
      assert.deepEqual(declarations(prefix + "-" + name), { [property]: value });
    }
  }
});

test("validates arbitrary colors, custom properties, and opacity modifiers", () => {
  for (const [token, property, value] of [
    ["text-[#ff6600]", "color", "#ff6600"],
    ["text-[rgb(255,0,0)]", "color", "rgb(255,0,0)"],
    ["text-[rgb(from_red_r_g_b)]", "color", "rgb(from red r g b)"],
    ["bg-[light-dark(white,black)]", "background-color", "light-dark(white,black)"],
    ["border-[oklch(50%_0.2_90)]", "border-color", "oklch(50% 0.2 90)"],
    ["text-[rebeccapurple]", "color", "rebeccapurple"],
    ["text-(--brand_color)", "color", "var(--brand_color)"],
    ["text-(color:--brand)", "color", "var(--brand)"],
    ["border-[color:var(--brand,#fff)]", "border-color", "var(--brand,#fff)"],
    ["text-red-500/[0.37]", "color", "color-mix(in oklab, var(--color-red-500) 37%, transparent)"],
    ["text-white/80", "color", "color-mix(in oklab, var(--color-white) 80%, transparent)"],
    ["border-gray-500/10", "border-color", "color-mix(in oklab, var(--color-gray-500) 10%, transparent)"],
    ["bg-[#123456]/50", "background-color", "color-mix(in oklab, #123456 50%, transparent)"],
    ["bg-[#123456]/[37%]", "background-color", "color-mix(in oklab, #123456 37%, transparent)"],
    ["bg-[#123456]/[1e-16]", "background-color", "color-mix(in oklab, #123456 1e-14%, transparent)"],
    ["bg-[#123456]/(--alpha)", "background-color", "color-mix(in oklab, #123456 var(--alpha), transparent)"],
    ["bg-blue-500/[calc(25%_+_25%)]", "background-color", "color-mix(in oklab, var(--color-blue-500) calc(25% + 25%), transparent)"],
    ["bg-blue-500/100", "background-color", "var(--color-blue-500)"],
    ["bg-blue-500/[1]", "background-color", "var(--color-blue-500)"],
  ]) {
    assert.deepEqual(declarations(token), { [property]: value }, token);
  }

  for (const token of ["text-xl", "text-base", "text-[16px]", "text-[length:16px]",
    "bg-cover", "bg-center", "bg-linear-to-r", "bg-[url(x)]", "border-2",
    "border-dashed", "border-x-2", "border-[2px]", "text-[rgb(foo)]",
    "text-[missing-color]", "bg-[var(bad)]", "text-[red;extra]", "text-[red/*x*/]",
    "text-[#zzzzzz]", "bg-red-500/NaN", "bg-red-500/101", "bg-red-500/[-0.1]",
    "bg-red-500/[red]", "bg-red-500/[37]", "bg-red-500/1e-1", "bg-red-500/50/20", "bg-red-500/[2px]",
    "sm:text-white", "focus-visible:border-red-500", "md:p-4", "not-hover:text-white"]) {
    assert.equal(declarations(token), undefined, token);
  }
});

test("emits only used variables once and keeps variants, cascade and manual rules", () => {
  const classes = ["text-red-500", "bg-red-500", "border-red-500", "border-l-blue-400", "border-x-white",
    "dark:hover:text-blue-400", "hover:bg-blue-600", "focus:border-red-500", "md:bg-gray-900"];
  const css = generateTesselaneCss({ rules: { local: { color: "orange" } } }, classes);
  assert.equal([...css.matchAll(/--color-red-500:/g)].length, 1);
  assert.match(css, /--color-red-500: oklch\(63\.7% 0\.237 25\.331\)/);
  assert.match(css, /Copyright \(c\) Tailwind Labs, Inc\./);
  assert.doesNotMatch(css, /--color-red-400:|--color-mist-500:/);
  assert.match(css, /@media \(hover: hover\) {\n\.hover\\:bg-blue-600:hover/);
  assert.match(css, /\.focus\\:border-red-500:focus/);
  assert.match(css, /@media \(width >= 48rem\) {\n\.md\\:bg-gray-900/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) {\n@media \(hover: hover\) {\n\.dark\\:hover\\:text-blue-400:hover/);
  assert.ok(css.indexOf(".border-x-white") < css.indexOf(".border-l-blue-400"));
  assert.ok(css.indexOf(".bg-red-500") < css.indexOf(".hover\\:bg-blue-600"));
  assert.ok(css.indexOf(".hover\\:bg-blue-600") < css.indexOf(".md\\:bg-gray-900"));
  assert.ok(css.includes(".local {\n  color: orange;"));
  assert.throws(() => generateTesselaneCss({ rules: { "hover:bg-blue-600": { color: "red" } } }, classes),
    /conflicts.*hover:bg-blue-600/);
  assert.doesNotMatch(generateTesselaneCss(undefined, ["text-[#123]"]), /--color-|Tailwind Labs/);
  const variables = generateTesselaneCss(undefined, ["text-(--color-mauve-500)",
    "bg-[var(--color-custom,var(--color-mist-500))]"]);
  assert.equal([...variables.matchAll(/--color-mauve-500:/g)].length, 1);
  assert.match(variables, /--color-mist-500:/);
  assert.doesNotMatch(variables, /--color-custom:/);
});

test("DOM class tokens allow arbitrary colors and bracket opacity in the same class", () => {
  const names = ["bg-[#123456]/[0.37]", "dark:hover:text-white/80", "border-(--brand)",
    "text-[rgb(255_0_0_/_50%)]", "p-[16px]"];
  assert.deepEqual(parseTesselaneDom("Section[" + names.join(" ") + ' title="[title]"]').children[0].classes, names);
});
