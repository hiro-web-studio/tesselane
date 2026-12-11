import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createTesselaneProject, removeTesselaneProject, repositoryRoot,
} from "./helpers/project-fixture.mjs";

test("TESSELANE DOM works in SSG and production SSR alongside TSX", async (t) => {
  const page = [
    'import { tesselane } from "@tesselane/react/dom";',
    'export default function Page() {',
    '  return <main data-mode={process.env.NODE_ENV}><h1>Ordinary TSX</h1>{tesselane`',
    '    Section[maxWidth="1280"]',
    '      Layout1[]',
    '        "1 1",',
    '        R1[]',
    '          +article[s/c]',
    '            Heading2[] "日本語DOM"',
    '            Detail[] "<script>安全</script>"',
    '  `}</main>;',
    '}',
  ].join('\n');
  const root = await createTesselaneProject({
    'src/routes/index.tsx': page,
    'src/routes/live.tsx': page,
    'src/routes/live.server.ts': 'export const render = "server";',
  });
  t.after(() => removeTesselaneProject(root));
  const env = { ...process.env };
  delete env.NODE_ENV;
  execFileSync(process.execPath, [join(repositoryRoot, "packages/tesselane/dist/cli/index.js"), "build"], { cwd: root, env });
  const ssg = await readFile(join(root, 'dist/index.html'), 'utf8');
  assert.match(ssg, /data-mode="production"/);
  const assets = join(root, "dist/assets");
  const client = (await Promise.all((await readdir(assets)).filter(name => name.endsWith(".js"))
    .map(name => readFile(join(assets, name), "utf8")))).join("\n");
  assert.doesNotMatch(client, /react-dom-client\.development|Download the React DevTools/);
  assert.doesNotMatch(client, /Inconsistent indentation width|dynamic interpolation is not supported/);
  const { handler } = await import(pathToFileURL(join(root, 'dist/server/entry.mjs')).href);
  const response = await handler(new Request('http://tesselane.local/live'));
  assert.equal(response.status, 200);
  const ssr = await response.text();
  for (const html of [ssg, ssr]) {
    assert.match(html, /<tsl-row[^>]*><article class="wrapper row-s\/c" data-tsl-flow="stack">/);
    assert.match(html, /<h1>Ordinary TSX<\/h1>/);
    assert.match(html, /<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading" id="日本語dom" data-tsl-heading="[^"]+">日本語DOM<\/h2><\/div>/);
    assert.match(html, /<tesselane-dom class="tesselane" style="grid-template-areas:&quot;tsl-area-1 tsl-area-1&quot;">/);
    assert.match(html, /<tsl-column class="column" data-tsl-idx="1" style="grid-area:tsl-area-1">/);
    assert.match(html, /grid-area:tsl-area-1/);
    assert.match(html, /&lt;script&gt;安全&lt;\/script&gt;/);
  }
});
