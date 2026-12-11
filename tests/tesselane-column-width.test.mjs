// Column width architecture: the static max width of every column (its
// content box) is decided while the tree is built, shared by the DOM (layout
// styles) and the CSS generator (cqi references).
import assert from "node:assert/strict";
import test from "node:test";
import { buildTesselaneTree, parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";

/** Builds a template and records the cqi context of every classified element. */
function contexts(source, options = {}) {
  const seen = [];
  const tree = buildTesselaneTree(parseTesselaneDom(source), {
    ...options,
    classify: ({ role, classes, cqi }) => {
      seen.push({ role, classes: classes.join(" "), ...cqi });
      // Padding and margin change the content inline size.
      return { classes: [], insetInline: classes.some((name) => /^-?[pm][xs]?-/.test(name)) };
    },
  });
  const find = (name) => seen.find((item) => item.classes === name);
  const columns = [];
  const walk = (element) => {
    if (element.role === "column") columns.push(element.style);
    element.children.forEach(walk);
  };
  tree.children.forEach(walk);
  return { find, columns, tree };
}

test("maxWidth is a static pixel width on Section, LayoutN, and RN", () => {
  for (const source of [
    'Section[maxWidth="1280"]\n  Detail[] "A"',
    'Layout1[maxWidth="960"]\n  "1",\n  R1[maxWidth="640.5"]\n    Detail[] "A"',
  ]) {
    parseTesselaneDom(source);
  }
  for (const source of [
    'Detail[maxWidth="1280"] "A"',
    '+[maxWidth="1280"]\n  Detail[] "A"',
    '+[maxWidth="1280"]\n  Detail[] "A"',
    'Section[maxWidth="auto"]',
    'Section[maxWidth="var(--w)"]',
    'Section[maxWidth="1280px"]',
    'Section[maxWidth="0"]',
    'Section[maxWidth="-1"]',
    'Section[maxWidth="200000"]',
  ]) {
    assert.throws(() => parseTesselaneDom(source), /maxWidth requires a positive pixel number \(such as "1280"\) on Section, LayoutN, or RN/, source);
  }
});

test("a column's own max width is its cqi reference and its layout limit", () => {
  const { find, columns } = contexts([
    "Section[]",
    "  Layout1[]",
    '    "1 2",',
    '    R1[maxWidth="1280" own-a]',
    '      Detail[a] "A"',
    '    R2[maxWidth="1408" own-b]',
    '      Detail[b] "B"',
  ].join("\n"));
  assert.deepEqual([find("a").mode, find("a").width, find("a").source], ["column", 1280, "maxWidth"]);
  assert.deepEqual([find("b").mode, find("b").width, find("b").source], ["column", 1408, "maxWidth"]);
  // The column's own utilities refer to the page (no column above it).
  assert.deepEqual([find("own-a").mode, find("own-a").width], ["page", 1280]);
  assert.deepEqual(columns, [
    { "grid-area": "tsl-area-1", "max-inline-size": "1280px", "box-sizing": "content-box" },
    { "grid-area": "tsl-area-2", "max-inline-size": "1408px", "box-sizing": "content-box" },
  ]);
});

test("columns inherit a width only when it is guaranteed", () => {
  // An implicit column fills its Section.
  const plain = contexts('Section[maxWidth="1280"]\n  Detail[a] "A"');
  assert.deepEqual([plain.find("a").width, plain.find("a").source], [1280, "inherited"]);
  assert.deepEqual(plain.columns, [{}], "inherited widths add no layout style");

  // Padding or margin on the way changes the content width: not inherited.
  assert.equal(contexts('Section[maxWidth="1280" p-4]\n  Detail[a] "A"').find("a").width, undefined);
  assert.equal(contexts('Section[maxWidth="1280"]\n  Layout1[mx-2]\n    "1",\n    R1[]\n      Detail[a] "A"').find("a").width, undefined);

  // A region covering every track is as wide as the layout; others are not.
  const grid = contexts([
    'Section[maxWidth="1440"]',
    "  Layout1[]",
    '    "1 1",',
    '    "2 3",',
    "    R1[]",
    '      Detail[top] "A"',
    "    R2[]",
    '      Detail[left] "B"',
    '    R3[maxWidth="600"]',
    '      Detail[right] "C"',
  ].join("\n"));
  assert.equal(grid.find("top").width, 1440);
  assert.equal(grid.find("left").width, undefined);
  assert.equal(grid.find("right").width, 600);

  // A column's own max width never exceeds what it inherits.
  const capped = contexts('Section[maxWidth="1000"]\n  Layout1[]\n    "1",\n    R1[maxWidth="1280"]\n      Detail[a] "A"');
  assert.deepEqual([capped.find("a").width, capped.find("a").source], [1000, "inherited"]);

  // A Layout's own max width.
  const layout = contexts('Layout1[maxWidth="960"]\n  "1",\n  R1[]\n    Detail[a] "A"');
  assert.equal(layout.find("a").width, 960);
  assert.equal(layout.tree.children[0].children[0].style["max-inline-size"], "960px");

  // Stacked rows pass the width on; inline rows share it.
  const rows = contexts('Section[maxWidth="1280"]\n  +[]\n    Layout1[]\n      "1",\n      R1[]\n        Detail[stack] "A"\n  -[]\n    Layout1[]\n      "1",\n      R1[]\n        Detail[inline] "B"');
  assert.equal(rows.find("stack").width, 1280);
  assert.equal(rows.find("inline").width, undefined);
});

test("nested columns and a column's own utilities", () => {
  const { find } = contexts([
    'Section[maxWidth="1280"]',
    "  Layout1[]",
    '    "1",',
    "    R1[outer-own]",
    "      Layout2[]",
    '        "1 2",',
    '        R1[maxWidth="640" inner-own]',
    '          Detail[inner] "A"',
    "        R2[]",
    '          Detail[side] "B"',
  ].join("\n"));
  // The outer column's own utilities refer to the page, at the column's width.
  assert.deepEqual([find("outer-own").mode, find("outer-own").width], ["page", 1280]);
  // A nested column's own utilities refer to the outer column.
  assert.deepEqual([find("inner-own").mode, find("inner-own").width], ["column", 1280]);
  // Descendants refer to the nearest column.
  assert.deepEqual([find("inner").mode, find("inner").width], ["column", 640]);
  assert.deepEqual([find("side").mode, find("side").width], ["column", undefined]);
});

test("the configured default max width applies to undetermined columns", () => {
  const unknown = contexts('+[]\n  Detail[a] "A"');
  assert.equal(unknown.find("a").width, undefined);
  const configured = contexts('+[]\n  Detail[a] "A"', { columnMaxWidth: 960 });
  assert.deepEqual([configured.find("a").width, configured.find("a").source], [960, "default"]);
  assert.deepEqual(configured.columns, [{ "max-inline-size": "960px", "box-sizing": "content-box" }]);
  // Determined columns keep their own width.
  const own = contexts('Section[maxWidth="1280"]\n  Detail[a] "A"', { columnMaxWidth: 960 });
  assert.equal(own.find("a").width, 1280);
  assert.deepEqual(own.columns, [{}]);
});
