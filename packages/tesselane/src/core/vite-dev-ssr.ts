import {
  existsSync,
  statSync,
} from "node:fs";
import { extname, join, sep } from "node:path";

import type {
  IncomingMessage,
  ServerResponse,
} from "node:http";
import type {
  Plugin,
  ViteDevServer,
} from "vite";
import { isRunnableDevEnvironment } from "vite";
import type { ModuleRunner } from "vite/module-runner";

import {
  createNodeRequest,
  sendNodeResponse,
} from "../adapters/node.js";
import type {
  TesselaneIntegration,
  TesselaneRouteModule,
} from "../integrations/index.js";
import type {
  TesselaneSiteConfig,
} from "../metadata.js";
import {
  assertNoReservedRoutes,
  assertNoRouteConflicts,
  assertUniqueServerFunctionModules,
  findApiRouteFilesSync,
  findRouteFilesSync,
  findServerFunctionFilesSync,
  getRouteExtension,
  getServerFunctionModuleId,
  isPageRouteFile,
  stripRouteExtension,
} from "../router/files.js";
import { TESSELANE_DATA_HEADER } from "../router/data.js";
import { matchRoute } from "../router/matcher.js";
import {
  createApiRouter,
  createRequestHandler,
  createServerFunctionRoutes,
} from "../server/index.js";
import type {
  TesselaneApiRouteLoader,
  TesselaneServerFunctionModuleLoader,
  TesselaneServerRenderer,
  TesselaneServerRouteLoader,
} from "../server/index.js";
import {
  createHtmlTemplate,
  injectTesselaneServerRoutes,
  injectDocumentRoutes,
  renderTesselaneDocument,
} from "./html.js";

import { getDocumentHydration, getStaticDocumentStyles, loadStaticDocument, prepareDocumentIslands } from "./static-document.js";
import type { TesselaneServerLoader } from "../server/data.js";
import { configFilenames } from "./config.js";

interface TesselaneDevSsrPluginOptions {
  root: string;
  integration: TesselaneIntegration;
  site?: TesselaneSiteConfig;
}

interface TesselaneServerRouteModule {
  hydration?: unknown;
  render?: unknown;
  load?: unknown;
  generateStaticParams?: unknown;
}

interface TesselaneServerRuntimeModule {
  createServerRenderer?: () =>
    TesselaneServerRenderer;
}

function normalizePathname(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function getServerRouteFile(
  file: string,
  integration: TesselaneIntegration
): string {
  const extension = getRouteExtension(
    file,
    integration.routeExtensions
  );

  if (!extension) {
    throw new Error(
      `TESSELANE: Unsupported route file: ${file}`
    );
  }

  return file.slice(0, -extension.length) +
    integration.serverRouteExtension;
}

function toStaticPath(
  file: string,
  integration: TesselaneIntegration
): string | undefined {
  const name = stripRouteExtension(
    file,
    integration.routeExtensions
  );
  const segments = name.split("/");

  if (segments.some((segment) =>
    segment.includes("[") || segment.includes("]")
  )) {
    return;
  }

  if (segments.at(-1) === "index") {
    segments.pop();
  }

  return segments.length === 0
    ? "/"
    : `/${segments.map(encodeURIComponent).join("/")}`;
}

async function inspectRoutes(
  server: ViteDevServer,
  root: string,
  integration: TesselaneIntegration
) {
  const routesDir = join(root, "src", "routes");
  const files = findRouteFilesSync(
    routesDir,
    integration.routeExtensions
  );
  const pageFiles = files.filter(isPageRouteFile);
  const specialFiles = files.filter(
    (file) => !isPageRouteFile(file)
  );
  const serverFiles: string[] = [];
  const documents = new Map<string, { hydration: "none" | "islands"; loader?: TesselaneServerLoader }>();

  for (const file of pageFiles) {
    const serverFile = getServerRouteFile(
      file,
      integration
    );
    const serverPath = join(routesDir, serverFile);

    if (!existsSync(serverPath)) continue;

    const module = await server.ssrLoadModule(
      `/src/routes/${serverFile}` +
        `?tesselane-dev=${statSync(serverPath).mtimeMs}&lang.ts`
    ) as TesselaneServerRouteModule;
    const render = module.render ?? "static";

    if (render !== "static" && render !== "server") {
      throw new Error(
        "TESSELANE: render must be \"static\" or \"server\".\n" +
        `File: ${serverFile}`
      );
    }

    if (
      render === "server" &&
      module.generateStaticParams !== undefined
    ) {
      throw new Error(
        "TESSELANE: generateStaticParams() cannot be used " +
        "with render = \"server\".\n" +
        `File: ${serverFile}`
      );
    }

    const hydration = getDocumentHydration(module.hydration, render, serverFile, integration);
    if (render === "server" || hydration) {
      if (
        module.load !== undefined &&
        typeof module.load !== "function"
      ) {
        throw new Error(
          "TESSELANE: load must be a function when provided.\n" +
          `File: ${serverFile}`
        );
      }

      if (hydration) documents.set(`./routes/${file}`, { hydration, loader: module.load as TesselaneServerLoader | undefined });
      else serverFiles.push(file);
    } else if (module.load !== undefined) {
      throw new Error(
        "TESSELANE: load() is only supported with " +
        "render = \"server\".\n" +
        `File: ${serverFile}`
      );
    }
  }

  const serverKeys = serverFiles.map(
    (file) => `./routes/${file}`
  );
  const serverKeySet = new Set(serverKeys);
  const staticPaths = pageFiles
    .filter(
      (file) =>
        !serverKeySet.has(`./routes/${file}`) && !documents.has(`./routes/${file}`)
    )
    .map((file) => toStaticPath(file, integration))
    .filter(
      (path): path is string => path !== undefined
    );

  return {
    pageFiles,
    specialFiles,
    serverFiles,
    serverKeys,
    serverKeySet,
    documents,
    staticPaths,
  };
}

async function loadSpecialRoute(
  server: ViteDevServer,
  files: readonly string[],
  name: string,
  integration: TesselaneIntegration
): Promise<TesselaneRouteModule | undefined> {
  const file = files.find(
    (candidate) =>
      stripRouteExtension(
        candidate,
        integration.routeExtensions
      ) === name
  );

  if (!file) return;

  return server.ssrLoadModule(
    `/src/routes/${file}`
  ) as Promise<TesselaneRouteModule>;
}

function isHtmlRequest(request: IncomingMessage): boolean {
  const method = request.method ?? "GET";
  const accept = request.headers.accept ?? "";

  try {
    const pathname = new URL(
      request.url ?? "/",
      "http://tesselane.local"
    ).pathname;

    const isDocumentPath =
      pathname === "/index.html" ||
      extname(pathname) === "";

    if (!isDocumentPath) return false;

    if (method !== "GET" && method !== "HEAD") {
      return true;
    }

    // SPA navigation asks the same URL for route data instead of HTML.
    return (
      request.headers[TESSELANE_DATA_HEADER] === "1" ||
      accept.includes("text/html")
    );
  } catch {
    return false;
  }
}

function sendClientDocument(
  response: ServerResponse,
  method: string,
  document: string
): void {
  response.statusCode = 200;
  response.setHeader(
    "Content-Type",
    "text/html; charset=utf-8"
  );
  response.end(method === "HEAD" ? undefined : document);
}

function isViteInternalPath(pathname: string): boolean {
  return (
    pathname.startsWith("/@") ||
    pathname.startsWith("/__") ||
    pathname.startsWith("/src/") ||
    pathname.startsWith("/node_modules/")
  );
}

function hasPublicFile(
  publicDir: string,
  pathname: string
): boolean {
  if (!publicDir) return false;
  try {
    const file = join(
      publicDir,
      decodeURIComponent(pathname)
    );

    return (
      file.startsWith(publicDir + sep) &&
      existsSync(file) &&
      statSync(file).isFile()
    );
  } catch {
    return false;
  }
}

/**
 * Serves API Routes in development with the same Core router as the
 * production server. Returns false when the request is not an API
 * request, so the normal page flow continues.
 */
async function handleDevApiRequest(
  server: ViteDevServer,
  root: string,
  integration: TesselaneIntegration,
  incoming: IncomingMessage,
  outgoing: ServerResponse
): Promise<boolean> {
  const method = incoming.method ?? "GET";
  let pathname: string;

  try {
    pathname = normalizePathname(
      new URL(
        incoming.url ?? "/",
        "http://tesselane.local"
      ).pathname
    );
  } catch {
    return false;
  }

  if (isViteInternalPath(pathname)) return false;

  const srcDir = join(root, "src");
  const routesDir = join(srcDir, "routes");
  const apiFiles = findApiRouteFilesSync(routesDir);
  const functionFiles = findServerFunctionFilesSync(srcDir);

  if (apiFiles.length === 0 && functionFiles.length === 0) {
    return false;
  }

  // Static files win for GET/HEAD, as they do in production.
  if (
    (method === "GET" || method === "HEAD") &&
    hasPublicFile(server.config.publicDir, pathname)
  ) {
    return false;
  }

  const pageFiles = findRouteFilesSync(
    routesDir,
    integration.routeExtensions
  ).filter(isPageRouteFile);

  try {
    assertNoRouteConflicts(
      pageFiles,
      apiFiles,
      integration.routeExtensions
    );
    assertNoReservedRoutes(
      pageFiles,
      apiFiles,
      integration.routeExtensions
    );
    assertUniqueServerFunctionModules(functionFiles);
  } catch (error) {
    console.error(error);
    return false;
  }

  const apiRoutes: Record<string, TesselaneApiRouteLoader> =
    Object.fromEntries(
      apiFiles.map((file) => [
        `./routes/${file}`,
        (() => server.ssrLoadModule(
          `/src/routes/${file}` +
            `?tesselane-dev=${statSync(join(routesDir, file)).mtimeMs}&lang.ts`
        )) as TesselaneApiRouteLoader,
      ])
    );
  const serverFunctions: Record<
    string,
    TesselaneServerFunctionModuleLoader
  > = Object.fromEntries(
    functionFiles.map((file) => [
      getServerFunctionModuleId(file),
      (() => server.ssrLoadModule(
        `/src/${file}` +
          `?tesselane-dev=${statSync(join(srcDir, file)).mtimeMs}&lang.ts`
      )) as TesselaneServerFunctionModuleLoader,
    ])
  );
  const router = createApiRouter({
    ...apiRoutes,
    ...(functionFiles.length > 0
      ? createServerFunctionRoutes(serverFunctions)
      : {}),
  });
  const match = router.match(
    pathname,
    pageFiles.map((file) => `./routes/${file}`),
    integration.routeExtensions
  );

  if (!match) return false;

  await sendNodeResponse(
    await router.handle(
      createNodeRequest(incoming),
      match
    ),
    outgoing
  );

  return true;
}

export function createTesselaneDevSsrPlugin({
  root,
  integration,
  site,
}: TesselaneDevSsrPluginOptions): Plugin {
  const serverExtension =
    integration.serverRouteExtension;
  let islandRunner: ModuleRunner | undefined;

  return {
    name: "tesselane:dev-ssr",

    configureServer(server) {
      server.middlewares.use(
        async (incoming, outgoing, next) => {
          try {
            if (
              await handleDevApiRequest(
                server,
                root,
                integration,
                incoming,
                outgoing
              )
            ) {
              return;
            }
          } catch (error) {
            console.error("TESSELANE: API Route failed.", error);

            if (!outgoing.headersSent) {
              outgoing.statusCode = 500;
              outgoing.setHeader(
                "Content-Type",
                "application/json; charset=utf-8"
              );
            }

            outgoing.end(
              JSON.stringify({
                error: {
                  status: 500,
                  message: "Internal Server Error",
                },
              })
            );
            return;
          }

          if (!isHtmlRequest(incoming)) {
            return next();
          }

          try {
            const routes = await inspectRoutes(
              server,
              root,
              integration
            );

            if (routes.serverFiles.length === 0 && routes.documents.size === 0) {
              return next();
            }

            if (routes.serverFiles.length && !integration.serverRuntimeEntry) {
              throw new Error(
                `TESSELANE: The ${integration.name} Integration ` +
                "does not provide a server runtime."
              );
            }

            const request = createNodeRequest(incoming);
            const url = new URL(request.url);
            const pathname = normalizePathname(
              url.pathname === "/index.html"
                ? "/"
                : url.pathname
            );
            const definitions = Object.fromEntries(
              routes.pageFiles.map((file) => [
                `./routes/${file}`,
                { default: null },
              ])
            );
            const match = matchRoute(
              definitions,
              pathname,
              {
                routeExtensions:
                  integration.routeExtensions,
              }
            );

            if (match && !routes.serverKeySet.has(match.file) &&
              request.method !== "GET" && request.method !== "HEAD") {
              await sendNodeResponse(new Response("Method Not Allowed", {
                status: 405,
                headers: { allow: "GET, HEAD", "cache-control": "no-store" },
              }), outgoing);
              return;
            }

            const document = match && routes.documents.get(match.file);
            if (match && document) {
              const loader = document.loader;
              const data = loader ? await loadStaticDocument(loader, pathname, match.params, site?.url) : undefined;
              const file = match.file.slice("./routes/".length);
              const rootFile = routes.specialFiles.find(file =>
                stripRouteExtension(file, integration.routeExtensions) === "__root");
              const islandsEnabled = document.hydration === "islands";
              const environment = server.environments.ssr;
              const runner = islandsEnabled && isRunnableDevEnvironment(environment)
                ? environment.runner
                : undefined;
              if (runner) islandRunner = runner;
              const loadPageModule = (source: string) =>
                runner ? runner.import(source) : server.ssrLoadModule(source);
              const modules: Record<string, TesselaneRouteModule> = {
                [match.file]: await loadPageModule(`/src/routes/${file}`) as TesselaneRouteModule,
              };
              if (rootFile) {
                modules[`./routes/${rootFile}`] = await loadPageModule(`/src/routes/${rootFile}`) as TesselaneRouteModule;
              }
              // The renderer and page share Vite's SSR module instance in linked workspaces.
              const runtime = runner && integration.serverRuntimeEntry
                ? await runner.import<Partial<TesselaneIntegration>>(integration.serverRuntimeEntry)
                : undefined;
              if (islandsEnabled && typeof runtime?.renderRouteToString !== "function") {
                throw new Error("TESSELANE: An islands Integration must expose its server route renderer in dev.");
              }
              const render = runtime?.renderRouteToString ?? integration.renderRouteToString;
              const page = render(modules, pathname, { site, islands: islandsEnabled, ...data });
              const styles = await getStaticDocumentStyles(server, rootFile ? [rootFile, file] : [file]);
              const islands = await prepareDocumentIslands(root, page, integration, async source => {
                const module = await environment.moduleGraph.getModuleByUrl(source);
                return module?.id ? runner?.evaluatedModules.getModuleById(module.id)?.exports : undefined;
              });
              const entry = islands ? { id: islands.entry, dev: true } as const : undefined;
              const template = await server.transformIndexHtml(pathname, createHtmlTemplate(true, styles, entry));
              const html = renderTesselaneDocument(template, page.html, [], {
                mode: "ssg", staticDocument: true, metadata: page.metadata, islandManifest: islands?.manifest,
              }).replace("</body>", `<script type="module">
import { createHotContext } from "/@vite/client";
createHotContext("/@tesselane/static-document").on("tesselane:document-reload", () => location.reload());
</script></body>`);
              sendClientDocument(outgoing, request.method, html);
              return;
            }

            let baseTemplate =
              injectTesselaneServerRoutes(
                createHtmlTemplate(),
                routes.serverKeys,
                integration.routeExtensions
              );
            if (routes.documents.size) {
              baseTemplate = injectDocumentRoutes(baseTemplate, {
                files: Object.keys(definitions),
                documents: [...routes.documents.keys()],
                routeExtensions: integration.routeExtensions,
              });
            }
            const template =
              await server.transformIndexHtml(
                pathname,
                baseTemplate
              );

            if (
              match &&
              !routes.serverKeySet.has(match.file)
            ) {
              sendClientDocument(
                outgoing,
                request.method,
                template
              );
              return;
            }

            if (!integration.serverRuntimeEntry) return next();
            const runtime = await server.ssrLoadModule(
              integration.serverRuntimeEntry
            ) as TesselaneServerRuntimeModule;

            if (
              typeof runtime.createServerRenderer !==
              "function"
            ) {
              throw new Error(
                `TESSELANE: The ${integration.name} Integration ` +
                "server runtime must export createServerRenderer()."
              );
            }

            const routeLoaders = Object.fromEntries(
              routes.serverFiles.map((file) => [
                `./routes/${file}`,
                (() => server.ssrLoadModule(
                  `/src/routes/${file}`
                )) as TesselaneServerRouteLoader,
              ])
            );
            const serverModules = Object.fromEntries(
              routes.serverFiles.map((file) => {
                const serverFile = getServerRouteFile(
                  file,
                  integration
                );
                const serverPath = join(
                  root,
                  "src",
                  "routes",
                  serverFile
                );

                return [
                  `./routes/${file}`,
                  () => server.ssrLoadModule(
                    `/src/routes/${serverFile}` +
                      `?tesselane-dev=${statSync(serverPath).mtimeMs}&lang.ts`
                  ),
                ];
              })
            );
            const handler = createRequestHandler({
              routes: routeLoaders,
              serverModules,
              routeExtensions:
                integration.routeExtensions,
              renderer: runtime.createServerRenderer(),
              template,
              staticPaths: routes.staticPaths,
              rootModule: await loadSpecialRoute(
                server,
                routes.specialFiles,
                "__root",
                integration
              ),
              notFoundModule: await loadSpecialRoute(
                server,
                routes.specialFiles,
                "__not-found",
                integration
              ),
              errorModule: await loadSpecialRoute(
                server,
                routes.specialFiles,
                "__error",
                integration
              ),
              site,
            });

            await sendNodeResponse(
              await handler(request),
              outgoing
            );
          } catch (error) {
            next(
              error instanceof Error
                ? error
                : new Error(String(error))
            );
          }
        }
      );
    },

    hotUpdate({ type, file }) {
      if (this.environment.name !== "client") return;
      if (file.startsWith(join(root, "src") + sep) || configFilenames.some(name => file === join(root, name))) {
        // The browser can request the new document before Vite broadcasts SSR HMR.
        islandRunner?.clearCache();
        // Only dev document pages listen to this message. Hydrated pages keep Fast Refresh.
        this.environment.hot.send({ type: "custom", event: "tesselane:document-reload", data: {} });
      }
      if (!file.endsWith(serverExtension)) return;

      if (
        type === "create" ||
        type === "delete" ||
        type === "update"
      ) {
        this.environment.hot.send({
          type: "full-reload",
        });
      }
    },
  };
}
