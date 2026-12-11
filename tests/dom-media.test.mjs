import assert from "node:assert/strict";
import { readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneDom, renderTesselaneTree } from "@tesselane/react/dom";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { checkStaticSite } from "../packages/tesselane/dist/core/check.js";
import { createCssContext, generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { createMediaAssets, readMediaDimensions } from "../packages/tesselane/dist/core/media-assets.js";
import { loadViteAssetSettings } from "../packages/tesselane/dist/core/vite-assets.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";
import { mediaFixtures, svg } from "./helpers/media-fixture.mjs";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";

const render = (source, options) => renderToStaticMarkup(renderTesselaneTree(compileTesselaneTemplate(source, options).tree));

test("renders native media and safe attributes, including ambiguous or extensionless URLs", () => {
  const source = [
    'Media[alt-[会社の外観] loading-eager decoding-sync fetchpriority-high] "https://example.test:8443/a.WEBP?q=a:b#x:y"',
    'Media[alt=""] "logo.svg"',
    'Media[kind-video controls-off autoplay muted loop playsinline poster-poster.webp preload-metadata] "https://example.test/live"',
    'Media[controls preload-none] "music.MP3"',
    'Media[kind-audio] "sound.webm"',
    'Media[] "sample.ogg"',
    'Media[kind-video] "sample.ogg"',
    'Media[width="100" height="200"] src="/legacy.jpg"',
  ].join("\n");
  const html = render(source);
  assert.match(html, /<img class="ui ui-media" alt="会社の外観" loading="eager" decoding="sync" fetchPriority="high" src="https:\/\/example.test:8443\/a.WEBP\?q=a:b#x:y"/);
  assert.match(html, /<img class="ui ui-media" alt="" src="\/logo.svg"/);
  assert.match(html, /<video class="ui ui-media" autoplay="" muted="" loop="" playsInline="" poster="\/poster.webp" preload="metadata" src="https:\/\/example.test\/live"><\/video>/i);
  assert.match(html, /<audio class="ui ui-media" controls="" preload="none" src="\/music.MP3"><\/audio>/);
  assert.match(html, /<audio class="ui ui-media" src="\/sound.webm" controls=""/);
  assert.match(html, /<audio class="ui ui-media" src="\/sample.ogg" controls=""/);
  assert.match(html, /<video class="ui ui-media" src="\/sample.ogg" controls=""/);
  assert.match(html, /<img class="ui ui-media" width="100" height="200" src="\/legacy.jpg" alt=""\/>/);
  assert.doesNotMatch(html, /controls="false"|class="[^"]*kind-/);
  assert.equal(html, renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom(source))));
});

test("diagnoses invalid asset syntax and attributes with the declaring line", () => {
  for (const [text, pattern] of [
    ['Media[src="/a.png"] "a.png"', /cannot combine src/],
    ['Media[kind-image] "model.GLB"', /3D Media/],
    ['Media[] "model.gltf"', /3D Media/],
    ['Media[] "https://example.test/image"', /Cannot determine/],
    ['Media[] "../private.png"', /Unsafe Media path/],
    ['Media[] "assets/%2e%2e/private.png"', /Unsafe Media path/],
    ['Media[] "assets/a%2Fb.png"', /Unsafe Media path/],
    ['Media[] "a.png:"', /two local image paths/],
    ['Media[] ":a.png"', /two local image paths/],
    ['Media[] "a.png:b.webp:c.png"', /two local image paths/],
    ['Media[] "a.png:b.mp4"', /local images only/],
    ['Media[] "a.png://example.test/b.png"', /two local image paths/],
    ['Media[] "https://a.test/a.png:https://b.test/b.png"', /local images only/],
    ['Media[] "javascript:foo"', /HTTP|determine/],
    ['Media[alt-a] "a.mp4"', /alt-a is not a valid attribute/],
    ['Media[controls-off controls] "a.mp3"', /set controls to different values/],
    ['Media[fetchpriority-impossible] "a.jpg"', /Invalid fetchpriority/],
    ['Media[loading="bad"] "a.jpg"', /Invalid loading/],
    ['Media[playsinline] "a.ogg"', /playsinline is not a valid attribute/],
    ['Media[poster-a.mp4] "a.webm"', /kind-image conflicts/],
    ['Media[alt-A alt-A] "a.webp"', /Duplicate alt/],
    ['Media[onclick="alert(1)"] "a.webp"', /Unsupported DOM attribute/],
  ]) {
    assert.throws(() => render("Section[]\n  " + text), error => error.line === 2 && pattern.test(error.message), text);
  }
});

test("uses a lazy public index, excludes symlinks, resolves exact paths, and invalidates stale dimensions", async (t) => {
  const root = await createTesselaneProject({
    "public/images/top/case.PNG": mediaFixtures.png,
    "public/images/about/case.PNG": mediaFixtures.png,
    "public/images/top/日本 語.svg": svg(640, 360),
    "public/photo.svg": svg(20, 10),
    "public/other/photo.svg": svg(11, 13),
    "public/.git/internal.png": mediaFixtures.png,
    "outside.webp": mediaFixtures.webp,
  });
  t.after(() => removeTesselaneProject(root));
  await symlink(join(root, "outside.webp"), join(root, "public", "escape.webp"));
  let calls = 0;
  const assets = createMediaAssets(join(root, "public"), "/prefix/", () => calls++);
  const options = { resolveMediaAsset: assets.resolve, mediaBreakpoint: "50rem" };
  assert.equal(calls, 0);
  assert.throws(() => render('Media[] "case.PNG"', options), /line 1: .*Ambiguous.*\/images\/about\/case.PNG.*\/images\/top\/case.PNG/);
  assert.match(render('Media[alt-a] "images/top/case.PNG"', options), /src="\/prefix\/images\/top\/case.PNG" width="24" height="16"/);
  assert.match(render('Media[] "/photo.svg"', options), /src="\/prefix\/photo.svg" alt="" width="20" height="10"/);
  assert.match(render('Media[] "日本 語.svg"', options), /\/prefix\/images\/top\/%E6%97%A5%E6%9C%AC%20%E8%AA%9E\.svg/);
  assert.throws(() => render('Media[] "escape.webp"', options), /symlink/);
  assert.throws(() => render('Media[] src="/escape.webp"', options), /symlink/);
  assert.throws(() => render('Media[] "internal.png"', options), /missing from publicDir/);
  assert.throws(() => render('Media[] "missing.png"', options), /missing from publicDir/);
  assert.throws(() => render('Media[] "missing.png"', { resolveMediaAsset: createMediaAssets(false, "/").resolve }), /publicDir/);
  assert.match(render('Media[] src="/application/compatibility-endpoint"', options), /src="\/application\/compatibility-endpoint"/);
  assert.match(render('Media[] "https://example.test/image.png"', { resolveMediaAsset: createMediaAssets(false, "/").resolve }), /src="https:\/\//);
  assert.match(render('Media[] "/photo.svg:other/photo.svg"', options),
    /<picture data-tsl-media=""><source media="\(min-width: 50rem\)" srcSet="\/prefix\/other\/photo.svg" width="11" height="13"\/><img class="ui ui-media" src="\/prefix\/photo.svg" alt="" width="20" height="10"\/><\/picture>/);
  const photo = join(root, "public/photo.svg");
  await writeFile(photo, svg(50, 60));
  assert.match(render('Media[] "/photo.svg"', options), /width="20" height="10"/);
  assets.invalidate(photo);
  assert.match(render('Media[] "/photo.svg"', options), /width="50" height="60"/);
  assert.match(render('Media[height="7" width="9"] "/photo.svg"', options), /height="7" width="9"/);
  assert.equal(calls, 1);
});

test("reads PNG/GIF/WebP/AVIF/JPEG, respects EXIF, and omits untrustworthy dimensions", async (t) => {
  const exif = Buffer.from("ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex");
  const root = await createTesselaneProject({
    ...Object.fromEntries(["png", "gif", "webp", "avif", "jpg"].map(ext => ["public/a." + ext, mediaFixtures[ext]])),
    "public/rotated.jpeg": Buffer.concat([mediaFixtures.jpg.subarray(0, 2), exif, mediaFixtures.jpg.subarray(2)]),
    "public/broken.jpg": Buffer.from("not an image"),
    "public/broken.png": mediaFixtures.png.subarray(0, 12),
    "public/view.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 64 27"/>',
    "public/unknown.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="auto" height="3em"/>',
  });
  t.after(() => removeTesselaneProject(root));
  for (const name of ["a.png", "a.gif", "a.webp", "a.jpg"]) {
    assert.deepEqual(readMediaDimensions(join(root, "public", name)), { width: 24, height: 16 }, name);
  }
  for (const [name, size] of Object.entries({
    "a.avif": { width: 32, height: 18 }, "rotated.jpeg": { width: 16, height: 24 },
    "broken.jpg": {}, "broken.png": {}, "view.svg": { width: 64, height: 27 }, "unknown.svg": {},
  })) {
    assert.deepEqual(readMediaDimensions(join(root, "public", name)), size, name);
  }
});

test("keeps the same aggregate selectors across metadata values and media branches", () => {
  const config = { rules: { "alt-own": { color: "blue" } } };
  const { tree, styles } = compileTesselaneTemplate([
    'Section[maxWidth="1280"]',
    '  Media[alt-own object-cover aspect-square:video basis-1/2 ps-2] "a.webp"',
    '  Media[alt-other object-cover aspect-square:video basis-1/2 ps-2] "b.webp:c.webp"',
    '  Media[poster-poster.webp object-cover] "video.webm"',
    '  Media[] "audio.wav"',
  ].join("\n"), { resolve: createCssContext(config).resolve });
  const html = renderToStaticMarkup(renderTesselaneTree(tree));
  const images = [...html.matchAll(/<img[^>]+data-tsl-style="(s\w+)"/g)];
  assert.equal(images[0][1], images[1][1]);
  assert.match(html, /class="ui ui-media util-spacing alt-own"/);
  const css = generateTesselaneCss(config, [], { dom: true, styleSets: styles.values() });
  assert.match(css, /@container body/);
  assert.match(css, /padding-inline-start: 0\.625cqi/);
  assert.match(css, /flex-basis: calc\(1 \/ 2 \* 100%\)/);
  assert.doesNotMatch(css, /alt-other|poster-poster|\.ui-media[^{}]*\{[^}]*max-inline-size/);
});

test("Vite uses the selected publicDir and asset prefix in SSG, SSR and Zero-JS", async (t) => {
  const component = 'import {tesselane} from "@tesselane/react/dom"; export default function Page() {return tesselane`Media[alt-Example] "small.svg:large.svg"`; }';
  const root = await createTesselaneProject({
    "vite.config.ts": 'export default { publicDir: "static", base: "/delivery/" };',
    "static/images/small.svg": svg(80, 160),
    "static/images/large.svg": svg(320, 160),
    "src/routes/index.tsx": component,
    "src/routes/live.tsx": component,
    "src/routes/live.server.ts": 'export const render = "server";',
    "src/routes/nested/zero.tsx": component,
    "src/routes/nested/zero.server.ts": 'export const hydration = "none";',
    "src/routes/nested/island.tsx": `
      import { ExperimentalIsland } from "@tesselane/react/experimental-island";
      import Counter from "../../islands/Counter";
      export default function Page() {
        return <ExperimentalIsland source="/src/islands/Counter.tsx" component={Counter} props={{}}/>;
      }
    `,
    "src/routes/nested/island.server.ts": 'export const hydration = "islands";',
    "src/islands/Counter.tsx": 'export default function Counter() { return <button type="button">Counter</button>; }',
  });
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  await inProject(root, checkStaticSite);
  const output = await readFile(join(root, "dist/nested/zero/index.html"), "utf8");
  const { handler } = await import(pathToFileURL(join(root, "dist/server/entry.mjs")).href);
  const response = await handler(new Request("http://example.test/live", { headers: { accept: "text/html" } }));
  assert.equal(response.status, 200);
  for (const html of [output, await response.text(), await readFile(join(root, "dist/index.html"), "utf8")]) {
    assert.match(html, /<picture data-tsl-media=""><source media="\(min-width: 64rem\)" srcSet="\/delivery\/images\/large.svg" width="320" height="160"\/><img class="ui ui-media" alt="Example" src="\/delivery\/images\/small.svg" width="80" height="160"\/><\/picture>/);
    assert.doesNotMatch(html, /<link[^>]*as="image"/);
  }
  assert.doesNotMatch(output, /<script|modulepreload/);
  const island = await readFile(join(root, "dist/nested/island/index.html"), "utf8");
  assert.match(island, /src="\/delivery\/assets\//);
  assert.match(island, /data-tsl-islands-entry/);
  const assets = join(root, "dist/assets");
  const javascript = (await Promise.all((await readdir(assets)).filter(name => name.endsWith(".js")).map(name => readFile(join(assets, name), "utf8")))).join("");
  assert.doesNotMatch(javascript, /Ambiguous Media|lstatSync|readMediaDimensions|exceeded buffer limits/);
  assert.equal(await readFile(join(root, "dist/images/small.svg"), "utf8"), svg(80, 160));
  const viteConfig = join(root, "vite.config.ts");
  await writeFile(viteConfig, 'export default { publicDir: "" };');
  assert.equal((await loadViteAssetSettings(root, "build")).publicDir, false);
  await writeFile(viteConfig, 'export default { publicDir: "." };');
  await assert.rejects(loadViteAssetSettings(root, "build"), /publicDir must not contain the project root/);
});
