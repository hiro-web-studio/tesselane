import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { startDevServer } from "../packages/tesselane/dist/core/vite.js";
import { formFiles, formPage } from "../tests/helpers/form-fixture.mjs";
import { createTesselaneProject, inProject, removeTesselaneProject, repositoryRoot } from "../tests/helpers/project-fixture.mjs";
import { drivers, getFreePort, stop, waitFor } from "./lib/browser-drivers.mjs";

const port = await getFreePort();
const devPort = await getFreePort();
const origin = `http://127.0.0.1:${port}`;
const cli = join(repositoryRoot, "packages/tesselane/dist/cli/index.js");
const root = await createTesselaneProject(formFiles, {
  config: `import react from "@tesselane/react"; export default {
    integrations: [react()], server: { port: ${devPort}, strictPort: true },
    css: { responsive: { container: "page", pc: "900px", bodyContainer: "auto" } },
  };`,
});

const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
const value = (driver, selector) => driver.evaluate(query(selector) + ".value");
const click = (driver, selector) => driver.evaluate(query(selector) + ".click()");
const hydrated = 'Object.keys(document.querySelector("#full") ?? {}).some(key => key.startsWith("__reactFiber"))';
const selected = selector => `Array.from(${query(selector)}.selectedOptions, option => option.value)`;
const ready = driver => driver.evaluate('document.querySelector("#full") !== null');
const response = async (driver, label) => waitFor(async () => {
  const raw = await driver.evaluate('location.pathname === "/api/form" && document.body.innerText');
  return raw && JSON.parse(raw);
}, label);

const presentation = `(() => {
  const css = element => getComputedStyle(element);
  const name = document.getElementById("full");
  const cols = document.querySelectorAll("tsl-column");
  const check = document.querySelector("[value=terms]");
  const wrapper = document.querySelector("#contact .wrapper");
  const scripts = document.scripts.length + document.querySelectorAll("[rel=modulepreload]").length;
  const visibleOption = document.querySelector("[name=region] > hr");
  return {
    columns: cols.length,
    column: cols[0].getBoundingClientRect().width,
    padding: parseFloat(css(name).paddingInlineStart),
    color: css(name).color,
    inputFits: Math.abs(css(name).inlineSize.replace("px", "") - name.parentElement.getBoundingClientRect().width) < 1,
    vertical: css(name.parentElement).flexDirection,
    horizontal: css(check.parentElement).flexDirection,
    alignment: css(check.parentElement).alignItems,
    wrapper: css(wrapper).display,
    grid: css(cols[0].parentElement).display,
    display: css(check.closest(".cmp-ui")).display,
    nativeAppearance: css(check).appearance,
    checkWidth: check.getBoundingClientRect().width,
    coexisting: !!document.querySelector('img[src="/marker.svg"]') && !!document.querySelector("svg.ui-icon") && !!document.querySelector("#contact").closest("section").querySelector("h2"),
    disabled: document.querySelector("[name=locked-field]").matches(":disabled"),
    hr: visibleOption?.parentElement.localName ?? null,
    scripts,
    js: performance.getEntriesByType("resource").filter(entry => /\\.m?js$/.test(new URL(entry.name).pathname)).length,
  };
})()`;

async function checkForm(driver, width, path) {
  const label = `${driver.name} ${width}px ${path}`;
  await driver.goto(origin + path);
  await waitFor(() => path === "/zero" ? ready(driver) : driver.evaluate(hydrated), label);
  const data = await driver.evaluate(presentation);
  assert.equal(data.columns, 1, label);
  assert.equal(data.vertical, "column", label);
  assert.equal(data.horizontal, "row", label);
  assert.equal(data.alignment, "center", label);
  assert.equal(data.wrapper, "flex", label);
  assert.equal(data.grid, "grid", label);
  assert.equal(data.display, "contents", label);
  assert.notEqual(data.nativeAppearance, "none", label);
  assert.ok(data.checkWidth > 0 && data.checkWidth < 40, label);
  assert.ok(data.inputFits && data.coexisting && data.disabled, label);
  assert.ok(Math.abs(data.padding - data.column * (width < 900 ? 8 : 16) / 1280) < 0.04, label);
  if (path === "/zero") {
    assert.equal(data.scripts + data.js, 0, label);
    assert.equal(await driver.evaluate(hydrated), false, label);
  }
  if (driver.role) {
    for (const [role, name] of [["textbox", "Full name"], ["textbox", "Email"], ["checkbox", "Accept terms"], ["radio", "By phone"], ["group", "Contact method"], ["combobox", "Region"]]) {
      assert.equal(await driver.role(role, name), 1, label + " " + role + " " + name);
    }
  }
  assert.equal(await value(driver, "[name=notes]"), "Incoming", label);
  assert.equal(await value(driver, "[name=region]"), "", label);
  assert.deepEqual(await driver.evaluate(selected("[name=topics]")), ["web", "Blue Sky"], label);
  assert.equal(await driver.evaluate('document.querySelector("[name=region]").validity.valueMissing'), true, label);
  assert.equal(await driver.evaluate('document.querySelector("#post").noValidate'), true, label);
  assert.equal(await driver.evaluate('document.querySelector("[name=read]").readOnly'), true, label);
  await click(driver, "#full + span, label:has(> #full) > span");
  assert.equal(await driver.evaluate("document.activeElement.id"), "full", label);
  await driver.press(driver.name === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  assert.equal(await driver.evaluate("document.activeElement.id"), "email", label);
  assert.equal(await driver.evaluate("document.activeElement.matches(':focus-visible')"), true, label);
  await click(driver, '[for="email"] strong');
  assert.equal(await driver.evaluate("document.activeElement.id"), "email", label);
  await click(driver, 'label:has([value="phone"]) span');
  await click(driver, 'label:has([value="terms"]) span');
  assert.equal(await driver.evaluate('document.querySelector("[name=channel]:checked").value'), "phone", label);
  assert.equal(await driver.evaluate('document.querySelector("[value=terms]").checked'), true, label);
  // Label-click focus behavior differs in macOS WebKit. Test the keyboard
  // interaction independently on the explicitly focused native control.
  await driver.evaluate('document.querySelector("[value=terms]").focus()');
  await driver.press(" ");
  assert.equal(await driver.evaluate('document.querySelector("[value=terms]").checked'), false, label);
  await driver.press(" ");
  assert.equal(await driver.evaluate('document.querySelector("[value=terms]").checked'), true, label);
  if (path !== "/zero") {
    await click(driver, "#probe");
    await waitFor(() => driver.evaluate('document.getElementById("probe").textContent === "1"'), label + " hydration");
  }
  return data.hr;
}

async function checkSubmissions(driver) {
  await driver.evaluate('document.querySelector("#full").focus()');
  await driver.press(" ");
  assert.equal(await driver.evaluate('document.querySelector("#full").validity.tooShort'), true);
  await driver.evaluate(`(() => {
    const full = document.querySelector("#full");
    full.value = "ABCDEFGH";
    full.setSelectionRange(8, 8);
  })()`);
  await driver.press(" ");
  assert.equal(await value(driver, "#full"), "ABCDEFGH");
  await driver.evaluate(`(() => {
    document.querySelector("#full").value = "bad";
    document.querySelector("#email").value = "bad";
    document.querySelector("[name=count]").value = "4";
  })()`);
  assert.deepEqual(await driver.evaluate(`[
    document.querySelector("#full").validity.patternMismatch,
    document.querySelector("#email").validity.typeMismatch,
    document.querySelector("[name=count]").validity.stepMismatch
  ]`), [true, true, true]);
  await driver.evaluate('document.querySelector("[name=count]").value = "6"');
  assert.equal(await driver.evaluate('document.querySelector("[name=count]").validity.rangeOverflow'), true);
  await click(driver, "#contact button");
  assert.equal(await driver.evaluate('location.pathname'), "/zero");
  await driver.evaluate(`(() => {
    document.querySelector("#full").value = "ALICE";
    document.querySelector("#email").value = "alice@example.test";
    document.querySelector("[name=count]").value = "5";
    document.querySelector("[name=notes]").value = "edited";
    document.querySelector("[name=region]").value = "New York";
    const choice = document.querySelector("[name=topics]");
    choice.options[0].selected = false;
    choice.options[2].selected = true;
  })()`);
  assert.equal(await driver.evaluate('document.querySelector("#contact").checkValidity()'), true);
  const expected = [
    ["full", "ALICE"], ["email", "alice@example.test"], ["count", "5"], ["source", "web"],
    ["read", "fixed"], ["notes", "edited"], ["region", "New York"], ["topics", "Blue Sky"], ["topics", "photo"],
    ["channel", "phone"], ["flags", "terms"], ["flags", "on"],
  ];
  assert.deepEqual(await driver.evaluate('Array.from(new FormData(document.querySelector("#contact")))'), expected);
  await click(driver, "#contact button");
  assert.deepEqual(await response(driver, "GET submission"), { method: "GET", fields: expected });

  await driver.goto(origin + "/zero");
  await click(driver, "#post button");
  const post = await response(driver, "POST submission with novalidate");
  assert.equal(post.method, "POST");
  assert.match(post.enctype, /^application\/x-www-form-urlencoded/);
  assert.deepEqual(post.fields, [["missing", ""]]);

  await driver.goto(origin + "/zero");
  await driver.evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["TESSELANE file"], "fixture.txt", { type: "text/plain" }));
    document.querySelector("[type=file]").files = transfer.files;
  })()`);
  await click(driver, "#upload button");
  const uploaded = await response(driver, "multipart submission");
  assert.equal(uploaded.method, "POST");
  assert.match(uploaded.enctype, /^multipart\/form-data; boundary=/);
  assert.deepEqual(uploaded.fields, [
    ["file", { name: "fixture.txt", type: "text/plain", text: "TESSELANE file" }], ["category", "contact"],
  ]);
}

async function checkPreHydration(driver) {
  // Pause production module responses to make the pre-hydration window deterministic.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const proxy = createServer(async (incoming, outgoing) => {
    if (/\.m?js$/.test(new URL(incoming.url, origin).pathname)) await gate;
    const forward = request(origin + incoming.url, { headers: incoming.headers }, upstream => {
      outgoing.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(outgoing);
    });
    forward.on("error", () => outgoing.destroy());
    forward.end();
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const navigation = driver.goto(`http://127.0.0.1:${proxy.address().port}/live`);
  navigation.catch(() => {});
  try {
    await waitFor(() => ready(driver), "pre-hydration native form");
    assert.equal(await driver.evaluate(hydrated), false);
    await driver.evaluate(`(() => {
      document.querySelector("#full").value = "EARLY";
      document.querySelector("[name=notes]").value = "Before hydration";
      document.querySelector("[name=region]").value = "none";
      document.querySelector("[value=terms]").click();
      document.querySelector("[value=phone]").click();
      const notes = document.querySelector("[name=notes]");
      notes.focus();
      notes.setSelectionRange(7, 7);
    })()`);
    await driver.press(" ");
    release();
    await navigation;
    await waitFor(() => driver.evaluate(hydrated), "hydrated after module gate");
    assert.deepEqual(await driver.evaluate(`[
      document.querySelector("#full").value, document.querySelector("[name=notes]").value,
      document.querySelector("[name=region]").value, document.querySelector("[value=terms]").checked,
      document.querySelector("[name=channel]:checked").value, document.querySelector("[name=notes]").selectionStart
    ]`), ["EARLY", "Before  hydration", "none", true, "phone", 8]);
  } finally {
    release();
    proxy.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
  }
}

let server;
let dev;
const browsers = [];
const log = [];
try {
  await inProject(root, buildStaticSite);
  const staticHtml = await readFile(join(root, "dist/zero/index.html"), "utf8");
  assert.doesNotMatch(staticHtml, /<script|modulepreload/);
  assert.match(staticHtml, /<optgroup label="East"><option>New York<\/option><\/optgroup><hr\/>/);
  server = spawn(process.execPath, [cli, "start"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => log.push(String(chunk)));
  await waitFor(async () => (await fetch(origin + "/live")).ok, "production SSR");
  for (const [name, start] of drivers()) {
    let driver;
    try {
      if (!start) throw new Error("Playwright unavailable");
      driver = await start();
    } catch (error) {
      if (name === "chromium") throw error;
      console.log(`TESSELANE Form (${name}): NOT VERIFIED (${error.message.split("\n")[0]})`);
      continue;
    }
    browsers.push(driver);
    for (const width of [960, 800]) {
      await driver.viewport(width);
      for (const path of ["/", "/live", "/zero"]) {
        const hr = await checkForm(driver, width, path);
        if (path === "/zero") console.log(`TESSELANE Form (${name}, ${width}px): native Select Hr parsed as ${hr ?? "unsupported"}`);
      }
    }
    await checkSubmissions(driver);
    await checkPreHydration(driver);
    assert.deepEqual(driver.errors, [], name);
    console.log(`TESSELANE Form (${name}): native GET/POST/multipart validation, accessibility, CQI/SP:PC, SSG/SSR/Zero-JS and pre-hydration values passed`);
  }
  assert.ok(browsers.length, "no browser verified");

  dev = await inProject(root, startDevServer);
  const devOrigin = `http://localhost:${devPort}`;
  const ssr = await fetch(devOrigin + "/live", { headers: { accept: "text/html" } });
  assert.equal(ssr.status, 200);
  assert.match(await ssr.text(), /<form class="ui ui-form"[^>]*id="contact"/);
  const file = join(root, "src/routes/index.tsx");
  for (const driver of browsers) {
    await writeFile(file, formPage);
    await driver.goto(devOrigin);
    await waitFor(() => driver.evaluate(hydrated), "dev hydrated");
    await click(driver, "#probe");
    await waitFor(() => driver.evaluate('document.getElementById("probe").textContent === "1"'), "dev interactive");
    await driver.evaluate('document.querySelector("#full").value = "TYPED"');
    const original = await driver.evaluate(presentation);
    await writeFile(file, formPage.replace("Full name", "Updated name").replace("text-red-500", "text-blue-500"));
    await waitFor(async () => (await driver.evaluate(presentation)).color !== original.color &&
      await driver.evaluate('document.querySelector("label:has(> #full) span").textContent === "Updated name"'), "form CSS and template HMR");
    assert.equal(await value(driver, "#full"), "TYPED");
    assert.equal(await driver.evaluate('document.getElementById("probe").textContent'), "1");
    assert.deepEqual(driver.errors, [], driver.name);
    console.log(`TESSELANE Form (${driver.name}): template/CSS HMR preserves typed input and React state`);
  }
} catch (error) {
  console.error(log.join(""));
  throw error;
} finally {
  await Promise.all(browsers.map(browser => browser.close()));
  await dev?.close();
  await stop(server);
  await removeTesselaneProject(root);
}
