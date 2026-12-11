import { existsSync } from "node:fs";
import {
  readFile,
  realpath,
} from "node:fs/promises";
import {
  join,
  resolve,
  sep,
} from "node:path";

import { checkStaticSite } from "./check.js";
import { checkTypeScriptProject } from "./typecheck.js";
import { loadTesselaneConfig } from "./config.js";
import {
  resolveIntegration,
} from "../integrations/index.js";

async function checkServerOutput(
  outDir: string
): Promise<void> {
  const serverDir = join(outDir, "server");
  const entryFile = join(serverDir, "entry.mjs");
  const manifestFile = join(
    serverDir,
    "manifest.json"
  );

  if (
    !existsSync(entryFile) &&
    !existsSync(manifestFile)
  ) {
    return;
  }

  if (
    !existsSync(entryFile) ||
    !existsSync(manifestFile)
  ) {
    throw new Error(
      "TESSELANE: Incomplete SSR server output.\n" +
      "Run `tesselane build` again."
    );
  }

  const realServerDir = await realpath(serverDir);
  const realEntry = await realpath(entryFile);

  if (!realEntry.startsWith(realServerDir + sep)) {
    throw new Error(
      "TESSELANE: Unsafe SSR server entry path."
    );
  }

  const parsed: unknown = JSON.parse(
    await readFile(manifestFile, "utf8")
  );

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("version" in parsed) ||
    parsed.version !== 1 ||
    !("routes" in parsed) ||
    !Array.isArray(parsed.routes) ||
    !parsed.routes.every(
      (route) => typeof route === "string"
    ) ||
    new Set(parsed.routes).size !== parsed.routes.length
  ) {
    throw new Error(
      "TESSELANE: Invalid SSR server manifest."
    );
  }

  // `apiRoutes` is optional for manifests written before API Routes.
  const apiRoutes: unknown =
    "apiRoutes" in parsed ? parsed.apiRoutes : [];

  // `functions` is optional for manifests written before Server Functions.
  const functions: unknown =
    "functions" in parsed ? parsed.functions : [];

  if (
    !Array.isArray(apiRoutes) ||
    !apiRoutes.every((route) => typeof route === "string") ||
    new Set(apiRoutes).size !== apiRoutes.length ||
    !Array.isArray(functions) ||
    !functions.every((item) => typeof item === "string") ||
    new Set(functions).size !== functions.length ||
    parsed.routes.length +
      apiRoutes.length +
      functions.length === 0
  ) {
    throw new Error(
      "TESSELANE: Invalid SSR server manifest."
    );
  }

  console.log(
    `SSR routes checked: ${parsed.routes.length}`
  );

  if (apiRoutes.length > 0) {
    console.log(
      `API routes checked: ${apiRoutes.length}`
    );
  }

  if (functions.length > 0) {
    console.log(
      `Server function modules checked: ${functions.length}`
    );
  }
  console.log("Node server entry: OK");
}

export async function checkProject() {
  const root = process.cwd();

  const config = await loadTesselaneConfig(
    root,
    {
      command: "build",
      mode: "production",
    }
  );

  resolveIntegration(config.integrations);

  await checkTypeScriptProject(root);

  const outDir = resolve(root, "dist");

  if (!existsSync(outDir)) {
    console.log(
      "TESSELANE: dist not found; static output check skipped."
    );
    return;
  }

  await checkStaticSite();
  await checkServerOutput(outDir);
}
