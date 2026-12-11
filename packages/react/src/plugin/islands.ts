import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { Plugin } from "vite";
import { getReactIntegrationPackageName } from "../package-identity.js";

export function createIslandEntries() {
  const entries = new Map<string, readonly string[]>();
  const prefix = "virtual:tesselane-islands:";
  const packageName = getReactIntegrationPackageName();
  let base = "/";

  const plugin: Plugin = {
    name: "tesselane:react-islands",
    config() {
      return { resolve: { dedupe: ["react", "react-dom"] } };
    },
    configResolved(config) {
      base = config.base;
    },
    resolveId(id) {
      if (entries.has(id)) return "\0" + id;
    },
    load(id) {
      if (!id.startsWith("\0" + prefix)) return;
      const sources = entries.get(id.slice(1));
      if (!sources) return;
      const imports = sources.map(source =>
        `[${JSON.stringify(source)}, () => import(${JSON.stringify(source)})]`).join(",");
      return `
        import { hydrateIslands } from ${JSON.stringify(packageName + "/experimental-islands-runtime")};
        hydrateIslands(new Map([${imports}]));
      `;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, { chunk }) {
        // Bind the generated output check to this Vite entry even if the user adds other modules.
        if (!chunk || !html.includes("data-tsl-islands-document")) return;
        return html.replace(/<script\b[^>]*>/gi, tag =>
          tag.includes(`src="${base}${chunk.fileName}"`)
            ? tag.replace("<script", "<script data-tsl-islands-entry")
            : tag);
      },
    },
  };

  return {
    plugin,
    async createIslandEntry(
      root: string,
      modules: ReadonlyMap<string, unknown>,
      load: (source: string) => Promise<unknown>
    ) {
      const sources = [...modules.keys()].sort();
      for (const source of sources) {
        const invalid = () => new Error(
          `TESSELANE: Unregistered island ${String(source)}. Use its default export and a /src/islands/... .tsx source.`
        );
        if (typeof source !== "string" || !/^\/src\/islands\/(?:[\w-]+\/)*[\w-]+\.tsx$/.test(source)) throw invalid();
        const path = join(root, source);
        // Reject symlinks (including parent directories) that cross the project boundary.
        const workspace = await realpath(root);
        const resolved = await realpath(path).catch(() => { throw invalid(); });
        if (!resolved.startsWith(join(workspace, "src", "islands") + sep)) throw invalid();
        const loaded = await load(source) as { default?: unknown } | undefined;
        if (!loaded?.default || loaded.default !== modules.get(source)) throw invalid();
      }
      const id = prefix + createHash("sha256").update(JSON.stringify(sources)).digest("hex");
      entries.set(id, sources);
      return id;
    },
  };
}
