import assert from "node:assert/strict";
import test from "node:test";
import { compileTesselaneTemplate, createUtilityResolver, defaultUtilityResolver as resolve, resolveUtilityTheme } from "../packages/tesselane/dist/core/css/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { tailwindDeclarations, tailwindVersion } from "./helpers/tailwind-reference.mjs";

const declaration = (token, property) => resolve(token)?.declarations[property];
const positionNames = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];
const spaces = ["srgb", "srgb-linear", "display-p3", "display-p3-linear", "a98-rgb", "prophoto-rgb", "rec2020", "lab",
  "oklab", "xyz", "xyz-d50", "xyz-d65", "hsl", "hwb", "lch", "oklch", "longer", "shorter", "increasing", "decreasing"];
const directions = ["t", "tr", "r", "br", "b", "bl", "l", "tl"];

test("background longhands and white-space match Tailwind 4.3.5", async () => {
  const tokens = [
    "bg-none", 'bg-[url("/hero_two.webp")]',
    "bg-[url(a.webp),_url(b.webp)]", "bg-[image:image-set(url(a.webp)_1x,url(b.webp)_2x)]",
    "bg-(image:--bg_image)", "bg-[linear-gradient(red,blue)]", "bg-[radial-gradient(red,blue)]", "bg-[conic-gradient(red,blue)]",
    "bg-[repeating-linear-gradient(red_0px,blue_30px)]", "bg-[var(--custom)]",
    "bg-auto", "bg-cover", "bg-contain", "bg-size-[100%_auto]", "bg-size-[cover,contain]", "bg-size-(--size)",
    "bg-[length:25%_auto]", "bg-[size:50%_50%]", ...positionNames.map(value => "bg-" + value),
    "bg-position-[25%_75%]", "bg-position-[left_20px_top_10px]", "bg-position-(--background_position)",
    "bg-[position:25%_75%]", ...["normal", "nowrap", "pre", "pre-line", "pre-wrap", "break-spaces"].map(value => "whitespace-" + value),
  ];
  assert.equal(tailwindVersion, "4.3.5");
  const reference = await tailwindDeclarations(tokens);
  const normalize = value => value.replace(/"/g, "").replace(/,\s*/g, ",");
  for (const token of tokens) {
    const expected = reference.get(token);
    assert.ok(expected?.size, token);
    const ours = resolve(token);
    assert.ok(ours, token);
    assert.equal(ours.relative, undefined, token);
    assert.deepEqual(Object.keys(ours.declarations), [...expected.keys()], token);
    for (const [key, value] of expected) assert.equal(normalize(ours.declarations[key]), normalize(value), token);
  }
});

test("gradient directions, angles, modifiers and raw arguments match Tailwind", async () => {
  const tokens = [
    ...directions.map(direction => "bg-linear-to-" + direction),
    ...[0, 45, 90, 180, 270, 725].flatMap(angle => [`bg-linear-${angle}`, `bg-conic-${angle}`]),
    "-bg-linear-45", "-bg-conic-90", "bg-radial", "bg-conic",
    "bg-linear-[25deg,red_5%,yellow_60%,blue]", "bg-linear-(--gradient)",
    "bg-radial-[at_50%_75%]", "bg-radial-[circle_closest-corner_at_left]", "bg-radial-(--gradient)",
    "bg-conic-[from_30deg_at_center]", "bg-conic-[from_30deg,red,blue]", "bg-conic-(--gradient)",
    "bg-linear-[45deg_in_srgb,red,blue]", "bg-linear-to-r/[in_oklch_longer_hue]",
    ...spaces.flatMap(space => [`bg-linear-to-r/${space}`, `bg-radial/${space}`, `bg-conic/${space}`]),
  ];
  const tw = await tailwindDeclarations(tokens);
  for (const token of tokens) {
    assert.ok(tw.get(token)?.size, token);
    const normalize = value => value.replace(/--tw-gradient-position/g, "--tsl-gradient-direction")
      .replace(/--tw-gradient-/g, "--tsl-gradient-").replace(/, */g, ",");
    assert.equal(declaration(token, "--tsl-gradient-direction"), tw.get(token).get("--tw-gradient-position"), token);
    assert.equal(normalize(declaration(token, "background-image")), normalize(tw.get(token).get("background-image")), token);
  }
});

test("gradient stops separate colors, alpha, positions and via reset", async () => {
  const tokens = [
    "from-indigo-500", "via-purple-500/50", "to-pink-500", "from-transparent", "to-current",
    "from-[#ffffff]", "from-transparent/30", "via-[oklch(0.7_0.2_240)]", "via-none", "to-(--gradient_end)", "to-[var(--bg)]",
    "from-0%", "from-10%", "from-200%", "via-30%", "to-90%", "to-100%", "from-[12.5%]",
    "via-[40px]", "to-[calc(100%-20px)]", "from-(length:--offset)", "via-(percentage:--offset)", "to-[length:var(--offset)]",
  ];
  const tw = await tailwindDeclarations(tokens);
  for (const token of tokens) {
    const property = [...tw.get(token).keys()][0];
    assert.ok(property, token);
    assert.equal(declaration(token, property.replace("--tw-", "--tsl-")), tw.get(token).get(property), token);
  }
  const theme = resolveUtilityTheme({ colors: { custom: "#fff", "linear-to-t": "#123456" } });
  const custom = createUtilityResolver(theme);
  assert.match(custom("from-custom/25").declarations["--tsl-gradient-from"], /--color-custom\) 25%/);
  assert.deepEqual(custom("bg-linear-to-t").declarations, { "background-color": "var(--color-linear-to-t)" });
});

test("logical overflow produces all 15 declarations and gives axis utilities precedence", async () => {
  const tokens = ["auto", "hidden", "clip", "visible", "scroll"].flatMap(value =>
    ["", "x-", "y-"].map(axis => "overflow-" + axis + value));
  const tw = await tailwindDeclarations(tokens);
  for (const token of tokens) {
    const css = resolve(token).declarations;
    const [property, value] = [...tw.get(token)][0];
    assert.deepEqual(css, {
      ...(property !== "overflow-y" ? { "overflow-inline": value } : {}),
      ...(property !== "overflow-x" ? { "overflow-block": value } : {}),
    });
  }
  const run = compileTesselaneTemplate("+[overflow-y-auto overflow-hidden]");
  assert.match(generateTesselaneCss(undefined, [], { styleSets: run.styles.values() }), /overflow-inline: hidden;\s+overflow-block: auto;/);
});

test("SP:PC changes each longhand without leaking stop state", () => {
  for (const [token, property, value] of [
    ["bg-linear-to-r:to-b", "--tsl-gradient-direction", "to bottom in oklab"],
    ["bg-linear-to-r/srgb:to-l/longer", "--tsl-gradient-direction", "to left in oklch longer hue"],
    ["bg-radial:/hsl", "--tsl-gradient-direction", "in hsl"],
    ["bg-conic:-135", "--tsl-gradient-direction", "from calc(135deg * -1) in oklab"],
    ["from-indigo-500:blue-500", "--tsl-gradient-from", "var(--color-blue-500)"],
    ["via-purple-500:none", "--tsl-gradient-via-stops", "initial"],
    ["to-pink-500:red-500", "--tsl-gradient-to", "var(--color-red-500)"],
    ["from-10%:20%", "--tsl-gradient-from-position", "20%"],
    ["overflow-hidden:visible", "overflow-block", "visible"],
    ["overflow-x-hidden:auto", "overflow-inline", "auto"],
    ["whitespace-nowrap:normal", "white-space", "normal"],
    ["bg-cover:contain", "background-size", "contain"],
    ["bg-center:top", "background-position", "top"],
    ["bg-size-[100%_auto]:[50%_auto]", "background-size", "50% auto"],
    ["bg-position-[25%_50%]:[50%_75%]", "background-position", "50% 75%"],
    ['bg-[url("a:b.webp")]:[url("c:d.webp")]', "background-image", 'url("c:d.webp")'],
  ]) assert.equal(resolve(token)?.responsive?.declarations[property], value, token);
  for (const bad of ["bg-cover:top", "from-red-500:50%", "bg-[image:var(--img)]:[position:top]", "overflow-hidden:x-auto"]) {
    assert.throws(() => resolve(bad), /different utility/, bad);
  }
});

test("composes backgrounds, scope and repeated identical style sets behind one selector", () => {
  const utilities = 'bg-red-500 bg-[url("asset/a b_1.webp?x=1&y=2")] bg-cover bg-right overflow-hidden';
  const source = `+[bg-linear-to-r from-gray-500 via-blue-500:none to-gray-800 via-40%]
  Media[${utilities} object-cover] src="/photo.webp"
  +aside[bg-radial from-red-500 to-pink-500]
    Detail[whitespace-pre-wrap] "A  B\\nC"`;
  const run = compileTesselaneTemplate(source);
  const css = generateTesselaneCss(undefined, [], { styleSets: run.styles.values() });
  // Background and image fit are one set on the image itself.
  assert.match(css, /\.ui:where\(\[data-tsl-style="s[a-z0-9]+"\]\) \{\s+--tsl-bg-color: var\(--color-red-500\);\s+background-color: var\(--tsl-bg-color\);\s+object-fit: cover;\s+background-image: url\("asset\/a b_1.webp\?x=1&y=2"\);\s+background-size: cover;\s+background-position: right;/);
  assert.match(css, /@container body[^{}]+\{[\s\S]*--tsl-gradient-via-stops: initial/);
  assert.match(css, /@property --tsl-gradient-to-position \{\s+syntax: "\*";\s+inherits: false;\s+initial-value: 100%;/);
  assert.doesNotMatch(css, /--tw-gradient/);
  const reversed = compileTesselaneTemplate(source.replace("bg-linear-to-r from-gray-500 via-blue-500:none to-gray-800 via-40%",
    "to-gray-800 via-blue-500:none from-gray-500 via-40% bg-linear-to-r"));
  assert.deepEqual(reversed.tree, run.tree);
  assert.equal(generateTesselaneCss(undefined, ["bg-cover", "bg-center"]).includes("--tsl-gradient"), false);
  const repeated = compileTesselaneTemplate(`+[bg-linear-to-r from-red-500 to-blue-500]
  +[to-blue-500 bg-linear-to-r from-red-500]
  +[bg-linear-to-r to-blue-500 from-red-500]`);
  assert.equal(repeated.styles.size, 1);
  const distinct = compileTesselaneTemplate(`+[]
  Detail[bg-linear-10 from-red-500 to-white] "A"
  Detail[bg-linear-20 from-pink-500 to-white] "B"
  Detail[bg-linear-30 from-blue-500 to-white] "C"`);
  assert.equal(distinct.styles.size, 3);
  const shared = generateTesselaneCss(undefined, [], { styleSets: distinct.styles.values() });
  assert.equal([...shared.matchAll(/--tsl-gradient-stops: var/g)].length, 1);
  assert.equal([...shared.matchAll(/background-image: linear-gradient/g)].length, 1);
  for (const style of distinct.styles.values()) assert.ok(shared.includes(`[data-tsl-style="${style.id}"]`));
});

test("refuses unsupported classes and unsafe or invalid values without blocking legal URL punctuation", () => {
  for (const token of [
    "bg-gradient-to-r", "bg-conic-to-r", "bg-conic-to-l", "bg-linear-0.5", "bg-linear-45/wrong",
    "bg-radial-/hsl", "bg-radial-45", "bg-left-top", "bg-right-top", "bg-left-bottom", "bg-right-bottom",
    "bg-no-repeat", "bg-clip-text", "bg-fixed", "bg-blend-color", "scrolling-auto", "scrolling-touch", "overflow-overlay",
    "overflow-x-[auto]", "whitespace-[pre]", "bg-size-[red]", "bg-position-[broken_left]", "bg-[url(foo);color:red]",
    'bg-[url("foo");background:red]', 'bg-[image:var(--foo),url("foo")}]', "bg-[image:var(foo)]",
    "bg-[image:var(--x,url(foo);color:red)]", "bg-[image:expression(var(--x))]", "bg-[url(foo)!important]",
    "bg-radial-[missing_keyword]", "from-[7deg]", "via-20%/50",
  ]) assert.equal(resolve(token), undefined, token);
  assert.equal(declaration("bg-[url(data:image/png;base64,abc)]", "background-image"), "url(data:image/png;base64,abc)");
  assert.deepEqual(resolve('bg-[url("a;b{}.png")]').declarations, { "background-image": 'url("a;b{}.png")' });
  assert.deepEqual(resolve("bg-[url('a]b:c.png')]").declarations, { "background-image": "url('a]b:c.png')" });
});
