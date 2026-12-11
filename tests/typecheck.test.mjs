import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtemp,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  checkTypeScriptProject,
} from "../packages/tesselane/dist/core/typecheck.js";

async function createTypeScriptProject(source) {
  const root = await mkdtemp(
    join(tmpdir(), "tesselane-typecheck-")
  );

  await writeFile(
    join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
      },
      files: ["index.ts"],
    })
  );
  await writeFile(join(root, "index.ts"), source);

  return root;
}

test("uses TESSELANE TypeScript for project checks", async (t) => {
  const root = await createTypeScriptProject(
    "const value: string = 'ok';\nvoid value;\n"
  );

  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  await assert.doesNotReject(
    checkTypeScriptProject(root)
  );
});

test("reports TypeScript errors", async (t) => {
  const root = await createTypeScriptProject(
    "const value: string = 123;\nvoid value;\n"
  );

  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  await assert.rejects(
    checkTypeScriptProject(root),
    /TypeScript check failed/
  );
});
