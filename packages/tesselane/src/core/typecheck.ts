import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);

function runTypeScript(
  root: string,
  configFile: string
): Promise<void> {
  const typeScriptEntry = require.resolve(
    "typescript"
  );

  const tscPath = resolve(
    dirname(typeScriptEntry),
    "../bin/tsc"
  );

  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [
        tscPath,
        "--project",
        configFile,
        "--noEmit",
      ],
      {
        cwd: root,
        stdio: "inherit",
        shell: false,
      }
    );

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise();
        return;
      }

      reject(
        new Error(
          signal
            ? `TESSELANE: TypeScript was terminated by ${signal}`
            : `TESSELANE: TypeScript check failed with exit code ${code}`
        )
      );
    });
  });
}

export async function checkTypeScriptProject(
  root = process.cwd()
): Promise<void> {
  const configFile = resolve(root, "tsconfig.json");

  if (!existsSync(configFile)) {
    throw new Error(
      "TESSELANE: tsconfig.json not found.\n" +
      "Run `tesselane add react` or create a TypeScript configuration."
    );
  }

  console.log("TESSELANE: Checking TypeScript...");
  await runTypeScript(root, configFile);
  console.log("TESSELANE: TypeScript check passed.");
}
