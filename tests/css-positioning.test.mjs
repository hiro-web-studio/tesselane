import assert from "node:assert/strict";
import test from "node:test";
import {
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultUtilityResolver as resolve,
  resolveUtilityTheme,
} from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss, validateTesselaneCssConfig } from "../packages/tesselane/dist/core/css.js";
import { evaluate, tailwindDeclarations, tailwindTheme } from "./helpers/tailwind-reference.mjs";

const declarations = (token) => resolve(token)?.declarations;

test("position, z-index, text align, items, object and ratio match Tailwind 4.3.5", async () => {
  const tokens = [
    "static", "relative", "absolute", "fixed", "sticky",
    "z-0", "z-10", "z-20", "z-30", "z-40", "z-50", "z-100", "z-9999", "z-auto", "-z-10", "-z-100",
    "z-[9999]", "z-[-10]", "z-[calc(var(--index)+1)]", "z-(--layer)", "z-(integer:--layer)",
    "text-left", "text-center", "text-right", "text-justify", "text-start", "text-end",
    "items-start", "items-center", "items-end",
    "object-contain", "object-cover", "object-fill", "object-none", "object-scale-down",
    "object-top-left", "object-top", "object-top-right", "object-left", "object-center", "object-right",
    "object-bottom-left", "object-bottom", "object-bottom-right",
    "object-[25%_75%]", "object-[center_top]", "object-[50%_20px]", "object-(--object_position)",
    "aspect-square", "aspect-video", "aspect-auto", "aspect-1/1", "aspect-3/2", "aspect-4/3",
    "aspect-16/9", "aspect-9/16", "aspect-21/9", "aspect-[2.35/1]", "aspect-[calc(4*3+1)/3]", "aspect-(--ratio)",
  ];
  const reference = await tailwindDeclarations(tokens);
  for (const token of tokens) {
    const expected = reference.get(token);
    assert.ok(expected, token);
    assert.deepEqual(Object.keys(declarations(token)), [...expected.keys()], token);
    for (const [property, value] of expected) {
      const normalized = (text) => text.replace(/var\((--aspect-[a-z]+)\)/g, (_, name) => tailwindTheme.get(name))
        .replace(/\s*(\*|\/)\s*/g, "$1");
      assert.equal(normalized(declarations(token)[property]), normalized(value), token);
      assert.equal(resolve(token).relative, undefined, token);
    }
  }
  assert.ok("font-size" in declarations("text-xl"));
  assert.ok("color" in declarations("text-gray-900"));
  assert.deepEqual(declarations("object-[position:calc(25%+2px)_bottom]"), { "object-position": "calc(25% + 2px) bottom" });
  assert.deepEqual(declarations("-z-(--layer)"), { "z-index": "calc(var(--layer) * -1)" });
});

test("all seven logical offset families accept scale, fractions, pixels, arbitrary values and variables", async () => {
  const directions = {
    inset: ["inset-inline", "inset-block"], "inset-x": ["inset-inline"], "inset-y": ["inset-block"],
    "inset-s": ["inset-inline-start"], "inset-e": ["inset-inline-end"],
    "inset-bs": ["inset-block-start"], "inset-be": ["inset-block-end"],
  };
  const samples = {
    "0": "0", "0.5": "0.15625cqi", "4": "1.25cqi", "-4": "-1.25cqi", "-0.5": "-0.15625cqi",
    "1/2": "calc(1 / 2 * 100%)", "-1/2": "calc(calc(1 / 2 * 100%) * -1)",
    full: "100%", "-full": "-100%", auto: "auto", px: "1px", "-px": "-1px",
    "[length:20px]": "20px", "[-2rem]": "-2rem", "(-ignored)": undefined, "(--offset)": "var(--offset)",
    "[min(4cqi,_16px)]": "min(4cqi, 16px)", "[var(--offset,_auto)]": "var(--offset, auto)",
  };
  for (const [stem, properties] of Object.entries(directions)) for (const [input, expected] of Object.entries(samples)) {
    const token = input.startsWith("-") ? "-" + stem + input : stem + "-" + input;
    if (!expected) {
      assert.equal(resolve(token), undefined, token);
      continue;
    }
    const value = stem === "inset" && expected.startsWith("var(") ? expected + " " + expected : expected;
    assert.deepEqual(declarations(token), Object.fromEntries(properties.map(property => [property, value])), token);
    assert.equal(Boolean(resolve(token).relative), expected.endsWith("cqi"), token);
  }
  const tw = await tailwindDeclarations(["inset-4", "inset-x-4", "inset-y-4", "-inset-bs-4"]);
  for (const [token, rule] of tw) {
    const pixels = [...rule.values()].map(value => evaluate(value));
    assert.deepEqual([...Object.values(declarations(token))].map(value => evaluate(value)),
      Object.keys(declarations(token)).map(() => pixels[0]), token);
  }
});

test("logical inset expands 1–4 values without splitting functions", () => {
  assert.deepEqual(declarations("inset-[2px]"), { "inset-inline": "2px", "inset-block": "2px" });
  assert.deepEqual(declarations("inset-[2px_4px]"), { "inset-inline": "4px", "inset-block": "2px" });
  assert.deepEqual(declarations("inset-[2px_calc(4px+5px)_auto]"), {
    "inset-inline": "calc(4px + 5px)", "inset-block-start": "2px", "inset-block-end": "auto",
  });
  assert.deepEqual(declarations("inset-[4px_var(--end)_clamp(4px,_9%,_10px)_10px]"), {
    "inset-inline-start": "10px", "inset-inline-end": "var(--end)",
    "inset-block-start": "4px", "inset-block-end": "clamp(4px, 9%, 10px)",
  });
  assert.deepEqual(declarations("inset-x-[1px_2px]"), { "inset-inline": "1px 2px" });
  assert.deepEqual(declarations("-inset-[2px_4px]"), { "inset-inline": "calc(4px * -1)", "inset-block": "calc(2px * -1)" });
});

test("invalid values and unsupported utility names generate no standard CSS", () => {
  const tokens = [
    "items-stretch", "items-baseline", "items-baseline-last", "items-center-safe", "items-end-safe",
    "justify-around", "justify-evenly",
    ...["top", "bottom", "left", "right", "start", "end"].flatMap(prefix =>
      [`${prefix}-4`, `-${prefix}-4`, `${prefix}-[3px]`, `${prefix}-(--x)`, `${prefix}-2:4`]),
    "z-1.5", "z-[1.5]", "z-[4px]", "-z-auto", "z-[1;color:red]", "z-[1}]", "aspect-4",
    "aspect-1/2/3", "aspect-[-2/1]", "aspect-[2px]", "aspect-[url(foo)]",
    "object-[bogus]", "object-[url(foo)]", "object-[center;color:red]",
    "inset-1/0", "inset-4/2/3", "-inset-auto", "-inset-[auto]", "inset-[1px_2px_3px_4px_5px]",
    "inset-bs-[2px_3px]", "inset-[2]", "inset-[1px/**/2px]", "inset-[4px;color:red]",
  ];
  for (const token of tokens) assert.equal(resolve(token), undefined, token);
  assert.equal(generateTesselaneCss(undefined, tokens), "");
  const invalid = compileTesselaneTemplate('+[inset-[red] z-[4px] object-[center;color:red] top-4]');
  assert.equal(invalid.diagnostics.length, 3);
  assert.match(invalid.diagnostics[0].message, /line 1: invalid CSS utility value in "inset-\[red\]"/);
  const manual = createUtilityResolver(undefined, { manualRules: ["top-4", "relative", "object-cover", "inset-[red]"] });
  assert.deepEqual(compileTesselaneTemplate('+[inset-[red]]', { resolve: manual }).diagnostics, []);
  for (const token of ["top-4", "relative", "object-cover"]) assert.equal(manual(token), undefined, token);
});

test("SP:PC retains utility families, variable hints and logical cascade", () => {
  for (const [token, property, value] of [
    ["z-10:50", "z-index", "50"], ["z-10:-50", "z-index", "calc(50 * -1)"], ["text-center:start", "text-align", "start"],
    ["object-contain:cover", "object-fit", "cover"], ["object-center:top", "object-position", "top"],
    ["aspect-square:video", "aspect-ratio", "16 / 9"], ["aspect-1/1:16/9", "aspect-ratio", "16/9"],
    ["inset-2:4", "inset-inline", "1.25cqi"], ["inset-bs-[length:10px]:[length:20px]", "inset-block-start", "20px"],
    ["relative:absolute", "position", "absolute"], ["items-start:end", "align-items", "flex-end"],
  ]) assert.equal(resolve(token).responsive.declarations[property], value, token);
  for (const token of ["object-cover:top", "text-center:xl", "aspect-square:[20px]"]) {
    assert.throws(() => resolve(token), /responsive class/);
  }
  assert.ok("--tsl-inset-shadow" in declarations("inset-shadow-sm"));
  assert.ok("--tsl-inset-ring-shadow" in declarations("inset-ring-2"));
  assert.ok("--tsl-inset-shadow" in resolve("inset-shadow-2xs:sm").responsive.declarations);
  const result = compileTesselaneTemplate('+nav[inset-e-0 inset-x-0 inset-[8px_10px_12px_14px] inset-e-4:8]');
  const css = generateTesselaneCss(undefined, [], { styleSets: result.styles.values() });
  assert.match(css, /inset-inline-start: 14px;[\s\S]*inset-inline: 0;[\s\S]*inset-inline-end: 1\.25cqi;/);
  assert.match(css, /@container body[^{}]+\{[\s\S]*inset-inline-end: 2\.5cqi;/);
});

test("named aspect ratios validate, merge and retain set ids when configured values change", () => {
  const config = { utilities: { aspectRatio: { cinema: "21 / 9", video: "4 / 3" } } };
  validateTesselaneCssConfig(config);
  const theme = resolveUtilityTheme(config.utilities);
  assert.equal(createUtilityResolver(theme)("aspect-video").declarations["aspect-ratio"], "4 / 3");
  const source = '+[aspect-cinema]';
  const build = (cinema) => compileTesselaneTemplate(source, {
    resolve: createUtilityResolver(resolveUtilityTheme({ aspectRatio: { cinema } })),
  });
  assert.deepEqual(build("21 / 9").tree, build("3 / 2").tree);
  assert.match(generateTesselaneCss(config, [], { styleSets: build("21 / 9").styles.values() }), /aspect-ratio: 21 \/ 9/);
  for (const aspectRatio of [null, { cinema: 21 }, { cinema: "1px" }, { cinema: "1; display:block" }, { square: "4 / 3" }]) {
    assert.throws(() => validateTesselaneCssConfig({ utilities: { aspectRatio } }), /aspectRatio/);
  }
});

test("CQI offsets depend on the column only for scale values; Media targets the image", () => {
  const source = [640, 960, 1280, 1408].map(width => `Section[]
  Layout1[]
    R1[maxWidth="${width}"]
      +[relative]
        Detail[inset-4 inset-s-2 -inset-be-4] "scaled"
        Detail[inset-[16px] z-9999] "fixed"
        Media[relative object-cover object-top-left aspect-square:video inset-0] src="/image.webp"
        Detail[relative object-cover object-top-left aspect-square:video inset-0] "same tokens"`).join("\n");
  const result = compileTesselaneTemplate(source);
  assert.equal(result.diagnostics.length, 0);
  const sets = [...result.styles.values()];
  // Every Media utility is the image's own set, shared by every column.
  assert.equal(sets.length, 8);
  assert.deepEqual(sets.filter(set => set.key.includes("inset-4")).map(set =>
    set.utilities.find(utility => utility.token === "inset-4").declarations["inset-inline"]),
    ["2.5cqi", "1.666667cqi", "1.25cqi", "1.136364cqi"]);
  const media = sets.find(set => set.ui === "media");
  const css = generateTesselaneCss(undefined, [], { styleSets: sets });
  assert.equal(media.key, "aspect-square:video inset-0 object-cover object-top-left relative @ui-media");
  assert.match(css, new RegExp(`\\.ui:where\\(\\[data-tsl-style="${media.id}"\\]\\) \\{\\s+position: relative;\\s+inset-inline: 0;\\s+inset-block: 0;\\s+aspect-ratio: 1 / 1;\\s+object-fit: cover;`));
  const detail = sets.find(set => set.key === "aspect-square:video inset-0 object-cover object-top-left relative");
  assert.match(css, new RegExp(`\\.ui:where\\(\\[data-tsl-style="${detail.id}"\\]\\) \\{\\s+position: relative;`));
  assert.match(css, /@container body[^{}]+\{[\s\S]*aspect-ratio: 16 \/ 9;/);
  assert.deepEqual(result.tree, compileTesselaneTemplate(source.replaceAll("relative object-cover", "object-cover relative")).tree);
  assert.equal(compileTesselaneTemplate('+[inset-4]').diagnostics.length, 1);
  assert.throws(() => compileTesselaneTemplate('+[inset-4]', { layout: { unresolvedColumns: "error" } }), /inset-4/);
  const custom = createUtilityResolver(resolveUtilityTheme({ spacing: { baseStep: 8 } }));
  assert.equal(custom("inset-4").declarations["inset-inline"], "2.5cqi");
});
