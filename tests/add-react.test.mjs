import test from "node:test";
import assert from "node:assert/strict";

import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  addReactIntegration,
  detectPackageManager,
} from "../packages/tesselane/dist/cli/add-react.js";

async function createProject(manifest = {}) {
  const root = await mkdtemp(
    join(tmpdir(), "tesselane-add-react-")
  );

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "tesselane-user-project",
        private: true,
        ...manifest,
      },
      null,
      2
    ) + "\n"
  );

  return root;
}

test("detects npm and pnpm projects", async (t) => {
  const npmRoot = await createProject();
  const pnpmRoot = await createProject({
    packageManager: "pnpm@11.25.0",
  });

  t.after(async () => {
    await rm(npmRoot, { recursive: true, force: true });
    await rm(pnpmRoot, { recursive: true, force: true });
  });

  await writeFile(
    join(npmRoot, "package-lock.json"),
    "{}\n"
  );

  assert.equal(
    await detectPackageManager(npmRoot),
    "npm"
  );
  assert.equal(
    await detectPackageManager(pnpmRoot),
    "pnpm"
  );
});

test("configures a new React project idempotently", async (t) => {
  const root = await createProject({
    scripts: {
      lint: "eslint .",
    },
  });

  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const options = {
    root,
    install: false,
    packageManager: "npm",
  };

  await addReactIntegration(options);
  await addReactIntegration(options);

  const manifest = JSON.parse(
    await readFile(
      join(root, "package.json"),
      "utf8"
    )
  );

  assert.equal(manifest.scripts.lint, "eslint .");
  assert.equal(manifest.scripts.dev, "tesselane dev");
  assert.match(
    await readFile(
      join(root, "tesselane.config.ts"),
      "utf8"
    ),
    /integrations: \[react\(\)\]/
  );
  assert.match(
    await readFile(
      join(root, "tsconfig.json"),
      "utf8"
    ),
    /@tesselane\/react\/tsconfigs\/react/
  );
  assert.match(
    await readFile(
      join(root, "src/routes/index.tsx"),
      "utf8"
    ),
    /Hello TESSELANE/
  );
});

test("preserves existing project files", async (t) => {
  const root = await createProject();

  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  await mkdir(join(root, "src/routes"), {
    recursive: true,
  });

  await writeFile(
    join(root, "tesselane.config.ts"),
    "export default { custom: true };\n"
  );
  await writeFile(
    join(root, "tsconfig.json"),
    "{\"compilerOptions\":{\"strict\":false}}\n"
  );
  await writeFile(
    join(root, "src/routes/index.tsx"),
    "export default function Existing() { return null; }\n"
  );

  await addReactIntegration({
    root,
    install: false,
    packageManager: "pnpm",
  });

  assert.equal(
    await readFile(
      join(root, "tesselane.config.ts"),
      "utf8"
    ),
    "export default { custom: true };\n"
  );
  assert.equal(
    await readFile(
      join(root, "src/routes/index.tsx"),
      "utf8"
    ),
    "export default function Existing() { return null; }\n"
  );
});

test("blocks registry installation while TESSELANE is private", async (t) => {
  const root = await createProject();

  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const source = fileURLToPath(new URL("../packages/tesselane/", import.meta.url));
  const fixture = join(root, "private-core");
  await mkdir(fixture);
  await cp(join(source, "dist"), join(fixture, "dist"), { recursive: true });
  await symlink(join(source, "node_modules"), join(fixture, "node_modules"), "junction");
  await writeFile(join(fixture, "package.json"), JSON.stringify({
    name: "tesselane",
    version: "0.0.1",
    type: "module",
    private: true,
  }));
  const { addReactIntegration: addPrivateReact } = await import(
    pathToFileURL(join(fixture, "dist/cli/add-react.js")).href
  );
  await assert.rejects(
    addPrivateReact({
      root,
      packageManager: "npm",
    }),
    /currently private/
  );
});

test("keeps an existing config and does not generate a second one", async (t) => {
  const root = await createProject();
  t.after(() => rm(root, { recursive: true, force: true }));
  const existing = "export default {};\n";
  await writeFile(join(root, "tesselane.config.ts"), existing);
  await addReactIntegration({ root, install: false, packageManager: "npm" });
  assert.equal(await readFile(join(root, "tesselane.config.ts"), "utf8"), existing);
});
