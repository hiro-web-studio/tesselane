import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

interface TesselaneServerEntry {
  start?: () => Promise<unknown>;
}

export async function startProductionServer() {
  const root = process.cwd();
  const entryFile = join(
    root,
    "dist",
    "server",
    "entry.mjs"
  );

  if (!existsSync(entryFile)) {
    throw new Error(
      "TESSELANE: SSR build output not found.\n" +
      "Add `export const render = \"server\"` to a route's " +
      ".server.ts file, then run `tesselane build`."
    );
  }

  const entry = await import(
    pathToFileURL(entryFile).href
  ) as TesselaneServerEntry;

  if (typeof entry.start !== "function") {
    throw new Error(
      "TESSELANE: Invalid SSR server entry.\n" +
      "Run `tesselane build` again."
    );
  }

  return entry.start();
}
