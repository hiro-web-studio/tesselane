import {
  extname,
  isAbsolute,
  join,
  relative,
  sep,
} from "node:path";

import type { Plugin } from "vite";

import { createHtmlTemplate } from "./html.js";
import {
  createServerFunctionStubModule,
  isServerFunctionModuleId,
} from "./server-functions.js";

function isServerOnlyModule(
  id: string
): boolean {
  const filename = id
    .split("?")[0]
    .replace(/\\/g, "/");

  return /\.(?:server|api)\.[cm]?[jt]sx?$/.test(filename);
}

export interface TesselaneVitePluginOptions {
  root: string;
  routeExtensions: readonly string[];
  virtualEntryId: string;
}

export function createTesselaneVitePlugin({
  root,
  routeExtensions,
  virtualEntryId,
}: TesselaneVitePluginOptions): Plugin {
  const routesDir = join(root, "src", "routes");
  const resolvedEntryId = "\0" + virtualEntryId;

  return {
    name: "tesselane:core",

    transform(code, id) {
      // Client builds never see a server function body: the module is
      // replaced by stubs before its imports are resolved.
      if (
        this.environment.name === "client" &&
        isServerFunctionModuleId(id)
      ) {
        const file = id.split("?")[0];
        const srcDir = join(root, "src");
        const relativePath = relative(srcDir, file);

        if (
          relativePath === ".." ||
          relativePath.startsWith(`..${sep}`) ||
          isAbsolute(relativePath)
        ) {
          throw new Error(
            "TESSELANE: Server function modules must be inside src/.\n" +
            `File: ${file}`
          );
        }

        return {
          code: createServerFunctionStubModule(
            this.parse(code),
            file,
            srcDir
          ),
          map: null,
        };
      }

      if (
        this.environment.name === "client" &&
        isServerOnlyModule(id)
      ) {
        throw new Error(
          "TESSELANE: Server-only module cannot " +
          "be imported into client code.\n" +
          `File: ${id}\n` +
          "Move the server-side operation into " +
          "a .server.ts or .api.ts module and do not import " +
          "that module from UI components."
        );
      }
    },

    transformIndexHtml: {
      order: "pre",

      handler(html, context) {
        if (/^<html\b[^>]*\bdata-tsl-static-document\b/im.test(html)) return;
        if (context.server) {
          return [
            {
              tag: "script",
              attrs: {
                type: "module",
                src:
                  `/@id/__x00__${virtualEntryId}`,
              },
              injectTo: "body",
            },
          ];
        }

        return [
          {
            tag: "script",
            attrs: {
              type: "module",
            },
            children:
              `import ${JSON.stringify(virtualEntryId)};`,
            injectTo: "body",
          },
        ];
      },
    },

    configureServer(server) {
      server.middlewares.use(
        async (req, res, next) => {
          const method = req.method ?? "GET";

          if (method !== "GET" && method !== "HEAD") {
            return next();
          }

          const accept = req.headers.accept ?? "";

          if (!accept.includes("text/html")) {
            return next();
          }

          const rawUrl = req.url ?? "/";

          let pathname: string;

          try {
            pathname = new URL(
              rawUrl,
              "http://tesselane.local"
            ).pathname;
          } catch {
            return next();
          }

          if (
            pathname !== "/index.html" &&
            extname(pathname) !== ""
          ) {
            return next();
          }

          try {
            const html =
              await server.transformIndexHtml(
                pathname,
                createHtmlTemplate()
              );

            res.statusCode = 200;
            res.setHeader(
              "Content-Type",
              "text/html; charset=utf-8"
            );

            if (method === "HEAD") {
              res.end();
            } else {
              res.end(html);
            }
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

    hotUpdate({
      type,
      file,
      timestamp,
    }) {
      if (
        this.environment.name !== "client" ||
        (type !== "create" && type !== "delete")
      ) {
        return;
      }

      const routePath = relative(routesDir, file);

      if (
        routePath === ".." ||
        routePath.startsWith(`..${sep}`) ||
        isAbsolute(routePath) ||
        !routeExtensions.some(
          (extension) => routePath.endsWith(extension)
        ) ||
        /\.(?:server|api)\.[cm]?[jt]sx?$/.test(routePath)
      ) {
        return;
      }

      const module =
        this.environment.moduleGraph
          .getModuleById(resolvedEntryId);

      if (module) {
        this.environment.moduleGraph.invalidateModule(
          module,
          new Set(),
          timestamp,
          true
        );
      }

      this.environment.hot.send({
        type: "full-reload",
      });

      return [];
    },
  };
}
