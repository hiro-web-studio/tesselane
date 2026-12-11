import { isCSSRequest } from "vite";
import type { EnvironmentModuleNode, Plugin, ViteDevServer } from "vite";
import { runLoader } from "../server/data.js";
import type { TesselaneServerLoader } from "../server/data.js";
import type { TesselaneIntegration, TesselaneStaticRenderResult } from "../integrations/index.js";

/** Validates the route sidecar in both build and dev. */
export function getDocumentHydration(
  hydration: unknown,
  render: unknown,
  file: string,
  integration: TesselaneIntegration
): "none" | "islands" | undefined {
  if (hydration === undefined || hydration === "full") return;
  if (hydration !== "none" && hydration !== "islands") {
    throw new Error('TESSELANE: hydration must be "full" or "none", or experimental "islands".\nFile: ' + file);
  }
  if (render !== "static") {
    throw new Error(`TESSELANE: hydration = "${hydration}" requires SSG (render = "static").\nFile: ${file}`);
  }
  if (!integration.supportsStaticDocuments) {
    throw new Error("TESSELANE: The configured Integration does not support static documents.\nFile: " + file);
  }
  if (hydration === "islands" && !integration.createIslandEntry) {
    throw new Error("TESSELANE: The configured Integration does not support islands.\nFile: " + file);
  }
  return hydration;
}

export async function prepareDocumentIslands(
  root: string,
  result: TesselaneStaticRenderResult,
  integration: TesselaneIntegration,
  load: (source: string) => Promise<unknown>
) {
  if (!result.islands?.length) return;
  const modules = new Map<string, unknown>();
  const islands = result.islands.map(({ id, source, component, props, boundary }) => {
    if (modules.has(source) && modules.get(source) !== component) {
      throw new Error(`TESSELANE: Multiple island components registered for ${source}.`);
    }
    modules.set(source, component);
    return { id, source, props, ...(boundary ? { boundary } : {}) };
  });
  const manifest = JSON.stringify(islands);
  if (Buffer.byteLength(manifest) > 1024 * 1024) {
    throw new Error("TESSELANE: Serialized island props exceed the 1 MiB document limit.");
  }
  const entry = await integration.createIslandEntry?.(root, modules, load);
  if (!entry) throw new Error("TESSELANE: Missing island client entry.");
  return { entry, manifest };
}

export async function loadStaticDocument(
  loader: TesselaneServerLoader,
  pathname: string,
  params: Record<string, string>,
  siteUrl?: string
): Promise<{ loaderData: { data: unknown } }> {
  const url = new URL(pathname, siteUrl ?? "http://tesselane.local");
  const request = new Request(url);
  const headers = new Headers();
  const unsupported = () => {
    throw new Error("TESSELANE: Static document Loaders cannot control the HTTP response.");
  };
  const data = await runLoader(loader, {
    request,
    url,
    params,
    signal: request.signal,
    response: {
      headers,
      cookies: { set: unsupported, delete: unsupported },
      setStatus: unsupported,
      redirect: unsupported,
    },
  });
  if ([...headers].length) unsupported();
  return { loaderData: { data } };
}

/** Collect stylesheet imports without bundling the route's component for the browser. */
export async function getStaticDocumentStyles(server: ViteDevServer, routes: readonly string[]): Promise<string[]> {
  const graph = server.environments.ssr.moduleGraph;
  const seen = new Set<EnvironmentModuleNode>();
  const styles: string[] = [];
  function visit(module: EnvironmentModuleNode) {
    if (seen.has(module)) return;
    seen.add(module);
    if (isCSSRequest(module.url)) {
      const query = new URLSearchParams(module.url.split("?")[1]);
      if (!query.has("inline") && !query.has("raw") && !query.has("url")) styles.push(module.url);
      return;
    }
    for (const dependency of module.importedModules) visit(dependency);
  }
  for (const file of routes) {
    const module = await graph.getModuleByUrl(`/src/routes/${file}`);
    if (module) visit(module);
  }
  return styles;
}

const documentCssQuery = "tesselane-document-css";

export function documentBuildStyles(styles: readonly string[], templateId: string): string[] {
  // Give each template its own CSS Module reference. Otherwise Rolldown can
  // link the HTML to a shared JavaScript module containing the class map.
  return styles.map(url => /\.module\./.test(url)
    ? url + (url.includes("?") ? "&" : "?") + documentCssQuery + "=" + templateId
    : url);
}

/** Keep Vite's CSS output for an HTML link that doesn't use the JS exports. */
export function keepStaticDocumentCssModules(): Plugin {
  return {
    name: "tesselane:document-css-modules",
    enforce: "post",
    transform(_code, id) {
      if (isCSSRequest(id) && new URLSearchParams(id.split("?")[1]).has(documentCssQuery)) {
        return { code: "", moduleSideEffects: "no-treeshake" };
      }
    },
  };
}
