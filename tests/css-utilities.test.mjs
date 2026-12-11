import assert from "node:assert/strict";
import test from "node:test";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { collectUtilityClasses } from "../packages/tesselane/dist/core/css-sources.js";
import { resolveCssUtility } from "../packages/tesselane/dist/core/css-utilities.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";

const declarations = (token) => resolveCssUtility(token)?.declarations;

test("padding and margin share exact cqi values and logical directions", () => {
  for (const [input, expected] of [
    ["0", "0"], ["0.5", "0.15625cqi"], ["1", "0.3125cqi"], ["2", "0.625cqi"],
    ["4", "1.25cqi"], ["8", "2.5cqi"], ["16", "5cqi"], ["0.1", "0.03125cqi"],
    ["px", "1px"],
  ]) {
    assert.deepEqual(declarations("p-" + input), { padding: expected });
    assert.deepEqual(declarations("m-" + input), { margin: expected });
  }
  for (const [suffix, property] of [
    ["x", "inline"], ["y", "block"], ["s", "inline-start"], ["is", "inline-start"],
    ["e", "inline-end"], ["ie", "inline-end"], ["bs", "block-start"], ["be", "block-end"],
  ]) {
    assert.deepEqual(declarations("p" + suffix + "-px"), { ["padding-" + property]: "1px" });
    assert.deepEqual(declarations("m" + suffix + "-auto"), { ["margin-" + property]: "auto" });
    assert.deepEqual(declarations("-m" + suffix + "-2"), { ["margin-" + property]: "-0.625cqi" });
  }
  for (const token of ["pt-1", "pb-1", "pl-1", "pr-1", "mt-1", "mb-1",
    "ml-1", "mr-1", "p-auto", "-p-4", "p--1", "-m-auto", "m-Infinity", "p-1000001",
    "p-2/2/3/2", "font-size-lg"]) {
    assert.equal(declarations(token), undefined, token);
  }
  assert.deepEqual(declarations("-m-4"), { margin: "-1.25cqi" });
  assert.deepEqual(declarations("m-auto"), { margin: "auto" });
});

test("checked arbitrary and custom-property values keep their specified units", () => {
  for (const [token, expected] of [
    ["p-[16px]", { padding: "16px" }],
    ["p-[1rem]", { padding: "1rem" }],
    ["p-[2cqi]", { padding: "2cqi" }],
    ["m-[-12px]", { margin: "-12px" }],
    ["m-[12px]", { margin: "12px" }],
    ["-m-[12px]", { margin: "calc(12px * -1)" }],
    ["py-[clamp(1rem,2cqi,3rem)]", { "padding-block": "clamp(1rem,2cqi,3rem)" }],
    ["pis-[calc(1rem_+_2cqi)]", { "padding-inline-start": "calc(1rem + 2cqi)" }],
    ["m-(--panel_gap)", { margin: "var(--panel_gap)" }],
    ["rounded-[8px_1rem/1rem_3px]", { "border-radius": "8px 1rem/1rem 3px" }],
    ["rounded-(--corner)", { "border-radius": "var(--corner)" }],
  ]) {
    assert.deepEqual(declarations(token), expected, token);
  }
  for (const token of ["p-[-1px]", "p-[auto]", "p-[4]", "p-[2nonsense]", "m-[10px;red]",
    "p-[{red}]", "p-[url(x)]", "p-[4px/*x*/]", "p-[calc(2px+1px)]", "p-[calc(2px_+_)]",
    "p-[calc(2)]", "p-[calc(1px_+_2)]", "p-[min(1px,2)]",
    "p-(bad)", "rounded-[1px/]", "rounded-tl-[1px/2px]", "rounded-5xl"]) {
    assert.equal(declarations(token), undefined, token);
  }
});

test("v4 border radii match each direction and scale", () => {
  for (const [suffix, corners] of [
    ["", [""]], ["s", ["start-start", "end-start"]], ["e", ["start-end", "end-end"]],
    ["t", ["top-left", "top-right"]], ["r", ["top-right", "bottom-right"]],
    ["b", ["bottom-right", "bottom-left"]], ["l", ["top-left", "bottom-left"]],
    ["ss", ["start-start"]], ["se", ["start-end"]], ["es", ["end-start"]], ["ee", ["end-end"]],
    ["tl", ["top-left"]], ["tr", ["top-right"]], ["br", ["bottom-right"]], ["bl", ["bottom-left"]],
  ]) {
    for (const [size, value] of [
      ["", "0.25rem"], ["none", "0"], ["xs", "0.125rem"], ["sm", "0.25rem"],
      ["md", "0.375rem"], ["lg", "0.5rem"], ["xl", "0.75rem"], ["2xl", "1rem"],
      ["3xl", "1.5rem"], ["4xl", "2rem"], ["full", "calc(infinity * 1px)"],
      ["[3px]", "3px"], ["(--curve)", "var(--curve)"],
    ]) {
      const token = ["rounded", suffix, size].filter(Boolean).join("-");
      const expected = Object.fromEntries(corners.map((corner) =>
        [corner ? "border-" + corner + "-radius" : "border-radius", value]));
      assert.deepEqual(declarations(token), expected, token);
    }
  }
});

test("only collects static classes and reports manual rule collisions", () => {
  const source = [
    'import { tesselane as dom } from "@tesselane/react/dom";',
    'const a = dom`Section[p-[16px] mx-auto title="[ok]"]\\n  Detail[rounded-lg] "p-97"`;',
    'const b = <p className={"p-2"}>m-97</p>;',
    '// <p className="p-98" />',
    'const c = <p className={dynamic}>rounded-xs</p>;',
  ].join("\n").replaceAll("\\n", "\n");
  const classes = collectUtilityClasses("page.tsx", source);
  assert.deepEqual([...classes].sort(), ["mx-auto", "p-2", "p-[16px]", "rounded-lg"]);
  assert.deepEqual(parseTesselaneDom('Section[p-[16px] rounded-(--a) title="[ok]"]').children[0].classes,
    ["p-[16px]", "rounded-(--a)"]);
  assert.throws(() => parseTesselaneDom("Section[p-[16px]"), /line 1/);
  const css = generateTesselaneCss({ rules: { custom: { margin: "0" } } }, classes);
  assert.match(css, /\.p-\\\[16px\\\]/);
  assert.match(css, /\.custom/);
  assert.doesNotMatch(css, /p-9[78]|rounded-xs/);
  assert.throws(() => generateTesselaneCss({ rules: { "p-2": { padding: "0" } } }, classes),
    /conflicts.*"p-2"/);
});
