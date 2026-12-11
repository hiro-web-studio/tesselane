import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderTesselaneDom, renderTesselaneTree } from "@tesselane/react/dom";
import { buildStaticSite } from "../packages/tesselane/dist/build/index.js";
import { generateTesselaneCss } from "../packages/tesselane/dist/core/css.js";
import { compileTesselaneTemplate } from "../packages/tesselane/dist/core/css/index.js";
import { resolveLucideIcon } from "../packages/tesselane/dist/core/lucide-icons.js";
import { compileTesselaneModule } from "../packages/tesselane/dist/core/vite-dom.js";
import { parseTesselaneDom } from "../packages/tesselane/dist/dom/index.js";
import { createTesselaneProject, inProject, removeTesselaneProject } from "./helpers/project-fixture.mjs";

const compile = (source) => {
  const { tree, styles } = compileTesselaneTemplate(source);
  return { html: renderToStaticMarkup(renderTesselaneTree(tree)), tree, styles };
};

test("standalone Icon renders the official Lucide nodes and handles decorative/named SVG", async () => {
  const { default: mail } = await import("../packages/tesselane/node_modules/@lucide/icons/dist/esm/icons/mail.mjs");
  assert.deepEqual(resolveLucideIcon("mail"), [mail.size, mail.node.map(([tag, { key, ...attrs }]) => [tag, attrs])]);
  assert.equal(resolveLucideIcon("triangle-alert"), resolveLucideIcon("triangle-exclamation-point"));
  assert.equal(resolveLucideIcon("alert-triangle"), resolveLucideIcon("triangle-exclamation-point"));
  assert.match(compile('Detail[] "{[text-red-500]{Strong[]注意}{Icon[]triangle-alert}}"').html, /<strong>注意<\/strong><svg[^>]*><path d="m21\.73/);

  const { html, tree } = compile([
    'Icon[] "mail"',
    'Icon[aria-label="メール & 連絡先"] "mail"',
    'Icon[aria-labelledby="svg-name"] "arrow-right"',
  ].join("\n"));

  assert.equal(tree.icons, true);
  assert.equal((html.match(/class="cmp-ui"/g) ?? []).length, 3);
  const attributes = 'class="ui ui-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  assert.ok(html.includes('<svg ' + attributes + ' aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg>'));
  assert.ok(html.includes('<svg ' + attributes + ' aria-label="メール &amp; 連絡先" role="img">'));
  assert.ok(html.includes('<svg ' + attributes + ' aria-labelledby="svg-name" role="img">'));
  assert.doesNotMatch(html, /<span| data-tsl-style=| key=/);
});

test("Icon embeds use the common AST without including names or implicit spaces in text and Heading IDs", () => {
  const source = [
    'Heading2[] "{Icon[]mail}Contact"',
    'Heading2[] "{Strong[]Con{Icon[]check}{[font-bold]tact}}"',
    'Heading1[id="custom"] "{Icon[]star}{br[]}Handle{wbr[]}Name"',
    'Detail[] "{Strong[]{Icon[]check}確認} {Icon[]mail} 完了"',
    'Button[type-submit disabled] "{Icon[]mail}お問い合わせ{Icon[]arrow-right}"',
    'Button[aria-label="メールを送る"] "{Icon[]mail}"',
  ].join("\n");
  const document = parseTesselaneDom(source);
  assert.deepEqual(document.children[0].inline[0], { kind: "icon", name: "mail", classes: [], text: "" });
  assert.deepEqual(document.children.map(node => node.text), ["Contact", "Contact", "HandleName", "確認  完了", "お問い合わせ", ""]);
  const { html } = compile(source);
  assert.equal((html.match(/class="cmp-ui"/g) ?? []).length, 6);
  assert.match(html, /<h2[^>]+id="contact"[^>]*><svg.*?<\/svg>Contact<\/h2>/);
  assert.match(html, /<h2[^>]+id="contact-2"[^>]*><strong>Con<svg.*?<\/svg><span class="ui-inline"[^>]*>tact/);
  assert.match(html, /<h1[^>]+id="custom"[^>]*>/);
  assert.match(html, /<strong><svg[^>]+>.*?<\/svg>確認<\/strong> <svg[^>]+>.*?<\/svg> 完了/);
  assert.match(html, /<button class="ui ui-button" type="submit" disabled=""><svg[^>]+>.*?<\/svg>お問い合わせ<svg[^>]+>.*?<\/svg><\/button>/);
  assert.match(html, /<button class="ui ui-button" aria-label="メールを送る" type="button"><svg[^>]+aria-hidden="true"/);
});

test("resolves one style set for different icon names and shares CQI/SP:PC with text", () => {
  const { html, styles } = compile([
    'Section[]', '  Layout1[]', '    "1",', '    R1[maxWidth="1280"]',
    '      Icon[text-red-500 text-xl:2xl ps-[2px] hover:text-blue-500] "mail"',
    '      Detail[] "{Icon[text-red-500 text-xl:2xl ps-[2px] hover:text-blue-500]heart}"',
  ].join("\n"));
  const matches = [...html.matchAll(/<svg[^>]*data-tsl-style="(s\w+)"/g)];
  assert.equal(matches.length, 2);
  assert.equal(matches[0][1], matches[1][1]);
  const css = generateTesselaneCss(undefined, [], { dom: true, icons: true, styleSets: styles.values() });
  assert.match(css, /svg\.ui-icon\) \{\s*inline-size: 1em;\s*block-size: 1em;/);
  assert.match(css, /font-size: 1\.5625cqi/);
  assert.match(css, /font-size: 1\.875cqi/);
  assert.match(css, /padding-inline-start: 2px/);
  assert.match(css, /@container body \(inline-size >= 64rem\)/);
  assert.match(css, /:hover/);
  assert.doesNotMatch(generateTesselaneCss(undefined, [], { dom: true }), /svg\.ui-icon/);
});

test("rejects unknown or malformed icons and leaves ordinary runtime parsing available", () => {
  for (const [syntax, pattern] of [
    ['Icon[] ""', /kebab-case/],
    ['Icon[]', /kebab-case/],
    ['Icon[] "Mail"', /kebab-case/],
    ['Icon[] "../mail"', /kebab-case/],
    ['Icon[] "<svg>"', /kebab-case/],
    ['Icon[] "missing-lucide-symbol"', /Unknown Lucide Icon/],
    ['Icon[tabIndex="0"] "mail"', /does not support the tabindex attribute/i],
    ['Icon[onclick="bad"] "mail"', /Unsupported DOM attribute/],
    ['Icon[disabled] "mail"', /not a valid attribute on <svg>/],
    ['Detail[] "{Icon[]{Strong[]mail}}"', /Icon cannot contain nested/],
    ['Button[] "{Icon[]}"', /kebab-case/],
    ['Button[] "{Icon[]missing-lucide-symbol}"', /Unknown Lucide Icon/],
    ['Button[] "{Icon[aria-label=\\"icon\\"]mail}"', /takes classes only/],
  ]) {
    assert.throws(() => compile('Section[]\n  ' + syntax), error => error.line === 2 && pattern.test(error.message), syntax);
  }
  assert.throws(() => compile('Icon[] "mail"\n  Detail[] "x"'), /Icon cannot have children/);
  const invalid = 'import { tesselane } from "@tesselane/react/dom"; export default tesselane`Section[]\n  Icon[] "unknown-lucide-name"`;';
  assert.throws(() => compileTesselaneModule("src/routes/index.tsx", invalid),
    /line 2: Unknown Lucide Icon "unknown-lucide-name"\.\nFile: src\/routes\/index\.tsx/);
  assert.throws(() => renderTesselaneDom(parseTesselaneDom('Icon[] "mail"')), /requires a static Vite-compiled template/);
  assert.match(renderToStaticMarkup(renderTesselaneDom(parseTesselaneDom('Detail[] "runtime"'))), /<p class="ui ui-detail">runtime<\/p>/);
});

test("compiled SSG, production SSR and Zero-JS use only the selected data and include its license", async (t) => {
  const page = 'import { tesselane } from "@tesselane/react/dom"; export default function Page() { return tesselane`Heading2[] "{Icon[]mail}Contact"\nButton[] "Send{Icon[]arrow-right}"\nMedia[] "marker.svg"`; }';
  const root = await createTesselaneProject({
    "src/routes/index.tsx": page,
    "src/routes/live.tsx": page,
    "src/routes/live.server.ts": 'export const render = "server";',
    "src/routes/zero.tsx": page,
    "src/routes/zero.server.ts": 'export const hydration = "none";',
    "public/assets-fixture/marker.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"/>',
  });
  t.after(() => removeTesselaneProject(root));
  await inProject(root, buildStaticSite);
  const html = await readFile(join(root, "dist/index.html"), "utf8");
  const zero = await readFile(join(root, "dist/zero/index.html"), "utf8");
  const { handler } = await import(pathToFileURL(join(root, "dist/server/entry.mjs")).href);
  const response = await handler(new Request("http://tesselane.local/live"));
  assert.equal(response.status, 200);
  for (const document of [html, zero, await response.text()]) {
    assert.match(document, /<h2[^>]* id="contact"[^>]*><svg[^>]*>.*?<\/svg>Contact<\/h2>/);
    assert.match(document, /<button class="ui ui-button" type="button">Send<svg[^>]*><path d="M5 12h14"/);
    assert.match(document, /src="\/assets-fixture\/marker.svg" alt="" width="8" height="4"/);
  }
  assert.doesNotMatch(zero, /<script|modulepreload/);

  const assets = join(root, "dist/assets");
  const names = await readdir(assets);
  const noticeName = names.find(name => name.startsWith("tesselane-lucide.LICENSE"));
  assert.ok(noticeName);
  const license = await readFile(join(assets, noticeName), "utf8");
  assert.match(license, /Lucide Icons and Contributors/);
  assert.match(license, /Cole Bemis/);
  const js = (await Promise.all(names.filter(name => name.endsWith(".js")).map(name => readFile(join(assets, name), "utf8")))).join("");
  const extraPath = resolveLucideIcon("chess-knight")[1].find(([tag]) => tag === "path")[1].d;
  assert.ok(js.includes("M5 12h14"), "used icon geometry reaches hydrated pages");
  assert.ok(!js.includes(extraPath), "unused official geometry stays out");
  assert.doesNotMatch(js, /lucide\/icons\.json|Unknown Lucide Icon|readFileSync/);
});
