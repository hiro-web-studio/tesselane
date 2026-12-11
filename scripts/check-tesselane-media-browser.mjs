import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startPreviewServer } from "../packages/tesselane/dist/core/preview.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { mediaFixtures, svg } from "../tests/helpers/media-fixture.mjs";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const port = await getFreePort();
const devPort = await getFreePort();
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const url = `http://localhost:${port}`;
const page = `
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";
export default function Page() {
  const [count, setCount] = useState(0);
  return <main>
    <style>{"body{margin:0} html{scrollbar-width:none} [data-k=cue]{margin:0}.alt .wrapper{align-items:flex-start}.alt img{align-self:center} #custom{container:app/inline-size}"}</style>
    <button id="probe" type="button" onClick={() => setCount(count + 1)}>{count}</button>
    <div id="custom">
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            Media[hero-size alt-[Main image] data-k="hero" decoding-async] "hero-sp.svg:hero-pc.svg"
            Detail[data-k="cue" text-blue-500:red-500] "Responsive sentinel"
            Media[data-k="enlarge"] "tiny.png"
            Media[logo-size data-k="logo" alt=""] "logo.svg"
            Media[poster-poster.svg preload-metadata data-k="video"] "movie.webm"
            Media[autoplay muted loop playsinline controls-off preload-none data-k="background"] "movie.mp4"
            Media[data-k="audio"] "sample.wav"
    \`}
    <div className="alt">{tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="600"]
            -[gap-[12px]]
              Media[basis-1/3 shrink-0 grow-1 order-2 p-2 m-[4px] data-k="plain"] "flex.svg"
              Detail[basis-1/3 order-1] "Item"
            -[gap-[12px]]
              Media[basis-1/3 shrink-0 grow-1 order-2 p-2 m-[4px] data-k="picture"] "flex.svg:flex-pc.svg"
              Detail[basis-1/3 order-1] "Item"
    \`}</div>
    </div>
    <p id="below">Below the images</p>
  </main>;
}
`;
function config(pc = "800px", names = "body") {
  return `import react from "@tesselane/react"; export default { integrations: [react()],
    server: { port: ${devPort}, strictPort: true },
    css: {
      responsive: { container: "${names}", pc: "${pc}", bodyContainer: "${names === "body" ? "auto" : "never"}" },
      rules: { "logo-size": { "inline-size": "48px", "object-fit": "contain" }, "hero-size": { "max-inline-size": "240px" } }
    }
  };`;
}
const root = await createTesselaneProject({
  "vite.config.ts": 'export default { publicDir: "static", base: "/delivery/" };',
  "src/routes/index.tsx": page,
  "src/routes/live.tsx": page,
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": page,
  "src/routes/zero.server.ts": 'export const hydration = "none";',
  "static/images/hero-sp.svg": svg(80, 120),
  "static/images/hero-pc.svg": svg(160, 90),
  "static/images/flex.svg": svg(120, 70),
  "static/images/flex-pc.svg": svg(240, 140),
  "static/images/logo.svg": svg(12, 6),
  "static/images/poster.svg": svg(40, 24),
  "static/images/tiny.png": mediaFixtures.png,
  "static/video/movie.webm": mediaFixtures.webm,
  "static/video/movie.mp4": mediaFixtures.mp4,
  "static/audio/sample.wav": mediaFixtures.wav,
}, { config: config() });

const report = `(() => {
  const get = key => document.querySelector('[data-k="' + key + '"]');
  const hero = get("hero");
  const media = hero.previousElementSibling.media;
  const box = el => { const {width,height} = el.getBoundingClientRect(); return [width, height]; };
  const flex = key => {
    const el = get(key);
    const css = getComputedStyle(el);
    const wrapper = el.closest(".wrapper");
    return { box: box(el), x: el.getBoundingClientRect().x - wrapper.getBoundingClientRect().x,
      basis: css.flexBasis, shrink: css.flexShrink, grow: css.flexGrow, order: css.order,
      margin: css.marginInlineStart, padding: css.paddingInlineStart, align: css.alignSelf };
  };
  const cue = get("cue");
  const container = cue.closest("#custom");
  const named = getComputedStyle(container).containerName === "app" && getComputedStyle(document.body).containerName !== "body" ? container : document.body;
  const css = getComputedStyle(named);
  return {
    innerWidth, clientWidth: document.documentElement.clientWidth,
    contentWidth: named.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
    color: getComputedStyle(cue).color,
    match: matchMedia(media).matches,
    media, current: new URL(hero.currentSrc).pathname,
    intrinsic: [hero.naturalWidth, hero.naturalHeight],
    box: box(hero), enlarged: box(get("enlarge")), enlargedColumn: get("enlarge").closest("tsl-column").clientWidth,
    logo: box(get("logo")), plain: flex("plain"), picture: flex("picture"),
    pictureDisplay: getComputedStyle(hero.parentElement).display,
    imageLoads: performance.getEntriesByType("resource")
      .filter(entry => /hero-(?:pc|sp)\\.svg/.test(entry.name) && entry.transferSize > 0)
      .map(entry => new URL(entry.name).pathname),
    speculative: performance.getEntriesByType("resource")
      .filter(entry => /hero-(?:pc|sp)\\.svg/.test(entry.name) && !entry.responseStatus && entry.transferSize === 0)
      .map(entry => new URL(entry.name).pathname),
    video: [get("video").controls, get("video").poster, get("video").videoWidth],
    background: [get("background").controls, get("background").autoplay, get("background").muted, get("background").loop, get("background").hasAttribute("playsinline")],
    audio: [get("audio").controls, get("audio").duration], scripts: document.scripts.length,
  };
})()`;
const layoutShifts = `(() => {
  if (!window.PerformanceObserver?.supportedEntryTypes.includes("layout-shift")) return null;
  const hero = document.querySelector("[data-k=hero]");
  const transfers = performance.getEntriesByName(hero.currentSrc);
  const arrival = transfers.find(entry => entry.transferSize > 0)?.responseEnd;
  if (!arrival) throw new Error("No hero response timing");
  return new Promise(resolve => {
    const observer = new PerformanceObserver(list => {
      const shifts = list.getEntries().filter(entry => !entry.hadRecentInput);
      const sum = entries => entries.reduce((total, entry) => total + entry.value, 0);
      resolve({ total: sum(shifts), afterArrival: sum(shifts.filter(entry => entry.startTime >= arrival)),
        events: shifts.map(entry => [entry.startTime, entry.value]), arrival });
    });
    observer.observe({ type: "layout-shift", buffered: true });
    setTimeout(() => { observer.disconnect(); resolve({ total:0, afterArrival:0, events:[], arrival }); }, 100);
  });
})()`;
const ready = 'document.querySelector("[data-k=hero]")?.naturalWidth > 0';
const hydrated = 'Object.keys(document.getElementById("root") ?? {}).some(key => key.startsWith("__reactContainer"))';
const logs = [];
const heroRequests = [];
const browsers = [];
let production, preview, dev, relay, holdHero;
try {
  await inProject(root, buildStaticSite);
  production = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [production.stdout, production.stderr]) stream.on("data", chunk => logs.push(String(chunk)));
  await waitFor(async () => (await fetch(url + "/live")).ok, "production SSR");
  const range = await fetch(url + "/delivery/video/movie.webm", { headers: { Range: "bytes=10-19" } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("content-type"), "video/webm");
  assert.equal((await range.arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(url + "/delivery/video/movie.webm", { headers: { Range: "bytes=99999-" } })).status, 416);
  assert.equal((await fetch(url + "/delivery/audio/sample.wav", { method: "HEAD" })).headers.get("content-type"), "audio/wav");
  preview = await inProject(root, startPreviewServer);
  assert.ok((await fetch("http://localhost:4173/delivery/images/hero-sp.svg")).ok);
  await new Promise(resolve => preview.httpServer.close(resolve));
  preview = undefined;

  const relayPort = await getFreePort();
  relay = createServer((request, response) => {
    void (async () => {
      // Delay the selected hero so a paint can happen before the image arrives.
      const isHero = /hero-(?:pc|sp)\.svg/.test(request.url);
      if (isHero) {
        const candidate = { path: request.url, cancelled: false };
        heroRequests.push(candidate);
        response.once("close", () => { candidate.cancelled = !response.writableFinished; });
        if (holdHero) await holdHero.promise;
        else await delay(550);
        if (response.destroyed) return;
      }
      const res = await fetch(url + request.url, { headers: request.headers });
      response.writeHead(res.status, {
        ...Object.fromEntries(res.headers),
        ...(isHero ? { "cache-control": "no-store" } : {}),
      });
      response.end(Buffer.from(await res.arrayBuffer()));
    })().catch(() => response.end());
  });
  await new Promise(resolve => relay.listen(relayPort, "127.0.0.1", resolve));
  const delayedUrl = `http://127.0.0.1:${relayPort}`;

  for (const [name, start] of drivers({ showScrollbars: true })) {
    let browser;
    try {
      if (!start) throw new Error("Playwright unavailable");
      browser = await start();
    } catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE Media (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    browsers.push(browser);
    // Check the pre-transfer box before the repeated route checks can seed an
    // engine's decoded-image cache (Firefox may reuse a no-store image there).
    for (const [width, box] of [[799, [240, 360]], [801, [240, 135]]]) {
      await browser.goto("about:blank");
      await browser.viewport(width);
      holdHero = Promise.withResolvers();
      const navigation = browser.goto(delayedUrl + "/zero?reserve");
      try {
        try {
          await waitFor(() => browser.evaluate(`(() => {
            const image = document.querySelector("[data-k=hero]");
            const rect = image?.getBoundingClientRect();
            return image?.naturalWidth === 0 && rect.width === ${box[0]} && rect.height === ${box[1]};
          })()`), "reserve the selected aspect ratio before image data");
        } catch (error) {
          const state = await browser.evaluate(`(() => {
            const image = document.querySelector("[data-k=hero]");
            const rect = image?.getBoundingClientRect();
            return { natural: [image?.naturalWidth, image?.naturalHeight], box: rect && [rect.width, rect.height],
              current: image?.currentSrc, html: image?.outerHTML };
          })()`).catch((diagnosticError) => ({ error: diagnosticError.message }));
          error.message += ` (${browser.name} ${width}: ${JSON.stringify(state)})`;
          throw error;
        }
        console.log("MEDIA_MEASURE", JSON.stringify({ name, scenario: "reserved box before transfer", width, box }));
      } finally {
        holdHero.resolve();
        holdHero = undefined;
        await navigation;
      }
    }
    let spColor;
    let pcColor;
    for (const width of [799, 800, 801]) {
      await browser.goto("about:blank");
      await browser.viewport(width);
      for (const path of ["/zero", "/", "/live"]) {
        const before = heroRequests.length;
        await browser.goto(delayedUrl + path);
        await waitFor(() => browser.evaluate(ready), "Media images decoded");
        await waitFor(() => browser.evaluate('document.querySelector("[data-k=video]").readyState >= 1 && Number.isFinite(document.querySelector("[data-k=audio]").duration)'), "browser media metadata");
        const data = await browser.evaluate(report);
        const pc = width >= 800;
        if (pc) pcColor ??= data.color; else spColor ??= data.color;
        assert.equal(data.match, pc);
        assert.equal(data.current, `/delivery/images/hero-${pc ? "pc" : "sp"}.svg`);
        assert.deepEqual(data.imageLoads, [data.current], `only the selected candidate transfers data (${width} ${path})`);
        const candidates = heroRequests.slice(before);
        assert.deepEqual(candidates.filter(candidate => !candidate.cancelled).map(candidate => candidate.path), [data.current]);
        for (const candidate of candidates.filter(candidate => candidate.cancelled)) {
          assert.ok(data.speculative.includes(candidate.path), "cancelled candidate transferred no bytes");
        }
        assert.deepEqual(data.intrinsic, pc ? [160, 90] : [80, 120]);
        assert.deepEqual(data.box, pc ? [240, 135] : [240, 360]);
        assert.ok(data.enlarged[0] > 24);
        assert.equal(data.enlarged[0], data.enlargedColumn);
        assert.deepEqual(data.logo, [48, 24]);
        const { box: pictureBox, ...pictureLayout } = data.picture;
        const { box: plainBox, ...plainLayout } = data.plain;
        assert.deepEqual(pictureLayout, plainLayout);
        assert.ok(pictureBox.every((value, index) => Math.abs(value - plainBox[index]) < 0.001),
          `picture/plain layout differs: ${JSON.stringify([pictureBox, plainBox])}`);
        assert.equal(data.pictureDisplay, "contents");
        assert.equal(data.video[0] && data.video[1].endsWith("/delivery/images/poster.svg"), true);
        assert.equal(data.video[2], 40);
        assert.deepEqual(data.background, [false, true, true, true, true]);
        assert.equal(data.audio[0], true);
        const cls = await browser.evaluate(layoutShifts);
        if (cls !== null) assert.ok(cls.afterArrival < 0.005, `image-arrival CLS ${JSON.stringify(cls)}`);
        if (path === "/zero") {
          assert.equal(data.scripts, 0);
          assert.equal(await browser.evaluate(hydrated), false);
        } else {
          await waitFor(() => browser.evaluate(hydrated), "hydrated route");
          await browser.evaluate("document.getElementById('probe').click()");
          await waitFor(() => browser.evaluate("document.getElementById('probe').textContent === '1'"), "working state");
        }
        console.log("MEDIA_MEASURE", JSON.stringify({ name, scenario: `boundary ${path}`, ...data, requests: candidates, cq: pc ? data.color === pcColor : false, cls }));
      }
    }
    assert.notEqual(spColor, pcColor);
    await browser.viewport(799);
    await browser.goto(delayedUrl + "/zero");
    await waitFor(() => browser.evaluate(ready), "SP initial image");
    const beforeResize = await browser.evaluate(report);
    const resizeRequests = heroRequests.length;
    await browser.viewport(801);
    await waitFor(() => browser.evaluate('document.querySelector("[data-k=hero]")?.naturalWidth === 160'), "PC image after resize");
    const resized = await browser.evaluate(report);
    assert.deepEqual([beforeResize.box, resized.box], [[240, 360], [240, 135]]);
    assert.deepEqual(heroRequests.slice(resizeRequests).filter(candidate => !candidate.cancelled).map(candidate => candidate.path),
      ["/delivery/images/hero-pc.svg"], "resize fetches the newly selected image once");
    console.log("MEDIA_MEASURE", JSON.stringify({
      name, scenario: "resize 799 to 801", before: beforeResize.box, after: resized.box,
      current: resized.current, requests: heroRequests.slice(resizeRequests),
    }));
    await browser.viewport(800);
    for (const [scenario, style] of [
      ["body margin/padding", "body {margin:12px;padding:11px}"],
      ["max-width body", "body {max-width:700px}"],
      ["classic scrollbar request", "html{scrollbar-width:auto;overflow-y:scroll;scrollbar-gutter:stable} body{min-height:200vh}"],
      ["overlay scrollbar request", "html{scrollbar-width:auto;overflow-y:overlay} body{min-height:200vh}"],
    ]) {
      await browser.goto(delayedUrl + "/zero");
      await browser.evaluate(`document.head.appendChild(document.createElement("style")).textContent = ${JSON.stringify(style)}`);
      const data = await browser.evaluate(report);
      assert.equal(data.match, true);
      assert.equal(data.color, data.contentWidth >= 800 ? pcColor : spColor);
      console.log("MEDIA_MEASURE", JSON.stringify({ name, scenario, ...data, cq: data.color === pcColor }));
    }
    await browser.evaluate(`for (const wrapper of document.querySelectorAll(".alt .wrapper")) {
      Object.assign(wrapper.style, {display:"grid", gridTemplateColumns:"1fr 1fr"});
    }`);
    const grid = await browser.evaluate(report);
    assert.deepEqual(grid.picture, grid.plain, "picture and plain image participate alike in grid");
    assert.deepEqual(browser.errors, []);
  }
  assert.ok(browsers.length);

  dev = await inProject(root, startDevServer);
  const devUrl = `http://localhost:${devPort}/live`;
  const overlay = await drivers({ showScrollbars: true, overlayScrollbars: true })[0][1]();
  try {
    await overlay.viewport(800);
    await overlay.goto(delayedUrl + "/zero");
    await overlay.evaluate(`document.head.appendChild(document.createElement("style")).textContent =
      "html{scrollbar-width:auto;overflow-y:scroll} body{min-height:200vh}"`);
    const layout = await overlay.evaluate(report);
    console.log("MEDIA_MEASURE", JSON.stringify({ scenario: "Chromium OverlayScrollbar flag", ...layout }));
    // Vite's first SSR page discovers React DOM's client optimizer entry.
    // Warm that entry before measuring file-driven HMR, independent of cold boot.
    await overlay.goto(devUrl);
    await waitFor(() => overlay.evaluate(`${ready} && ${hydrated}`), "Vite optimizer warmup");
    await overlay.evaluate("document.getElementById('probe').click()");
    await waitFor(() => overlay.evaluate("document.getElementById('probe').textContent === '1'"), "Vite optimizer interactive warmup");
  } finally {
    await overlay.close();
  }
  for (const browser of browsers) {
    await browser.viewport(801);
    await browser.goto(devUrl);
    await waitFor(() => browser.evaluate(`${ready} && ${hydrated}`), "dev SSR Media");
    const assetChange = performance.now();
    await writeFile(join(root, "static/images/hero-pc.svg"), svg(200, 100));
    await waitFor(() => browser.evaluate('document.querySelector("[data-k=hero]").previousElementSibling.getAttribute("width") === "200"'), "image dimension HMR");
    const assetHmrMs = Math.round(performance.now() - assetChange);
    const breakpointChange = performance.now();
    await writeFile(join(root, "tesselane.config.ts"), config("50rem", "app"));
    await waitFor(() => browser.evaluate('document.querySelector("picture source")?.media === "(min-width: 50rem)"'), "breakpoint HMR");
    const breakpointHmrMs = Math.round(performance.now() - breakpointChange);
    await browser.evaluate('document.documentElement.style.fontSize = "20px"');
    console.log("MEDIA_MEASURE", JSON.stringify({ scenario: "50rem, root font 20px", ...(await browser.evaluate(report)) }));
    await browser.evaluate('document.getElementById("custom").style.inlineSize = "700px"');
    const data = await browser.evaluate(report);
    assert.equal(data.match, true, "rem media queries use the initial root font size");
    assert.equal(data.contentWidth, 700);
    console.log("MEDIA_MEASURE", JSON.stringify({ scenario: "50rem, root font 20px, named container 700px", assetHmrMs, breakpointHmrMs, ...data }));
    assert.deepEqual(browser.errors, []);
    console.log(`TESSELANE Media (${browser.name}): native media, Flex/CQI, boundaries, CLS, SSG/SSR/Zero-JS and HMR passed`);
    await writeFile(join(root, "static/images/hero-pc.svg"), svg(160, 90));
    await writeFile(join(root, "tesselane.config.ts"), config());
  }
} catch (error) {
  console.error(logs.join(""));
  throw error;
} finally {
  await Promise.all(browsers.map(browser => browser.close()));
  await dev?.close();
  if (relay) await new Promise(resolve => relay.close(resolve));
  if (preview) await new Promise(resolve => preview.httpServer.close(resolve));
  await stop(production);
  await removeTesselaneProject(root);
}
