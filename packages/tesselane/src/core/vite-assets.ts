import { statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { loadConfigFromFile } from "vite";
import type { Plugin } from "vite";

export interface ViteAssetSettings {
  publicDir: string | false;
  base: string;
  prefix: string;
}

/** Read the asset settings without importing user plugins into framework builds. */
export async function loadViteAssetSettings(root: string, command: "serve" | "build"): Promise<ViteAssetSettings> {
  const result = await loadConfigFromFile({ command, mode: command === "serve" ? "development" : "production" }, undefined, root);
  const config = result?.config;
  const directory = config?.publicDir;
  const publicDir = directory === false || directory === "" ? false : resolve(root, directory ?? "public");
  if (publicDir) {
    const project = relative(publicDir, root);
    if (project === "" || (project !== ".." && !project.startsWith(".." + sep) && !isAbsolute(project))) {
      throw new Error("TESSELANE: Vite publicDir must not contain the project root.");
    }
  }
  const raw = config?.base ?? "/";
  // Documents and their compiled route modules can be rendered at multiple depths.
  const base = raw === "" || raw === "./" ? "/" : raw.replace(/\/?$/, "/");
  const prefix = new URL(base, "https://tesselane.invalid/").pathname;
  return { publicDir, base: command === "serve" ? prefix : base, prefix };
}

/** Asset prefixes are independent of the framework's page routes. */
export function viteAssetPrefix(prefix: string, directory: string | false): Plugin | undefined {
  if (!directory || prefix === "/") return;
  const rewrite = (server: Pick<import("vite").ViteDevServer, "middlewares">) => {
    server.middlewares.use((request, _response, next) => {
      if (!request.url?.startsWith(prefix)) return next();
      const path = "/" + request.url.slice(prefix.length);
      try {
        const name = decodeURIComponent(path.split(/[?#]/, 1)[0]);
        const parts = name.split("/").slice(1);
        if (!parts.length || parts[0] === "server" || parts.some(part => !part || part === "." || part === ".." || /[\\]|\p{Cc}/u.test(part))) {
          return next();
        }
        const file = resolve(directory, "." + name);
        if (file.startsWith(directory + sep) && statSync(file, { throwIfNoEntry: false })?.isFile()) request.url = path;
      } catch {
        // Let the usual middleware handle malformed and missing requests.
      }
      next();
    });
  };
  return { name: "tesselane:asset-prefix", configureServer: rewrite, configurePreviewServer: rewrite };
}
