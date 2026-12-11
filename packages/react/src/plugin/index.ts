import { join } from "node:path";

import type { Plugin } from "vite";
import type {
  TesselaneSiteConfig,
} from "tesselane/integration";

import {
  findRouteFilesSync,
} from "tesselane/integration";

import {
  getReactIntegrationPackageName,
} from "../package-identity.js";

export const reactClientEntryId =
  "virtual:tesselane-react-entry";

const resolvedEntryId =
  "\0" + reactClientEntryId;

const specialRouteFiles = new Set([
  "__root.tsx",
  "__not-found.tsx",
  "__error.tsx",
]);

export function tesselaneReactRoutesPlugin(
  root: string,
  site?: TesselaneSiteConfig,
  documentRouteFiles: readonly string[] = []
): Plugin {
  const routesDir = join(
    root,
    "src",
    "routes"
  );

  const packageName =
    getReactIntegrationPackageName();

  return {
    name: "tesselane:react-routes",

    resolveId(id) {
      if (id === reactClientEntryId) {
        return resolvedEntryId;
      }
    },

    load(id) {
      if (id !== resolvedEntryId) {
        return;
      }

      const files = findRouteFilesSync(
        routesDir,
        [".tsx"]
      );

      const specialFiles = files.filter(
        (file) => specialRouteFiles.has(file)
      );

      const pageFiles = files.filter(
        (file) => !specialRouteFiles.has(file) && !documentRouteFiles.includes(file)
      );

      const imports = specialFiles
        .map(
          (file, index) =>
            `import * as special${index} from ${JSON.stringify(
              `/src/routes/${file}`
            )};`
        )
        .join("\n");

      const specialEntries = specialFiles
        .map(
          (file, index) =>
            `${JSON.stringify(
              `./routes/${file}`
            )}: special${index}`
        )
        .join(",\n");

      const loaderEntries = pageFiles
        .map(
          (file) =>
            `${JSON.stringify(
              `./routes/${file}`
            )}: () => import(${JSON.stringify(
              `/src/routes/${file}`
            )})`
        )
        .join(",\n");

      const serializedSite = site === undefined
        ? "undefined"
        : JSON.stringify(site).replace(
            /</g,
            "\\u003c"
          );

      return `
        import { createElement } from "react";
        import {
          createRoot,
          hydrateRoot
        } from "react-dom/client";
        import {
          TesselaneRouter
        } from ${JSON.stringify(packageName)};
        import {
          observeTesselaneHeadingIds,
          withTesselaneFormState,
          withTesselaneHeadingIds
        } from ${JSON.stringify(packageName + "/dom")};
        import {
          matchRoute
        } from "tesselane/router";

        ${imports}

        const specialModules = {
          ${specialEntries}
        };

        const routeLoaders = {
          ${loaderEntries}
        };

        const routeDefinitions =
          Object.fromEntries(
            Object.keys(routeLoaders).map(
              (file) => [file, { default: null }]
            )
          );

        function isGeneratedPath(pathname) {
          const element = document.getElementById(
            "tesselane-static-paths"
          );

          if (!element) return true;

          try {
            const paths = JSON.parse(
              element.textContent ?? "[]"
            );

            return Array.isArray(paths) &&
              paths.includes(pathname);
          } catch {
            return false;
          }
        }

        function readInitialLoaderData() {
          const element = document.getElementById(
            "tesselane-loader-data"
          );

          if (!element) return undefined;

          try {
            const value = JSON.parse(
              element.textContent ?? "{}"
            );

            if (
              typeof value !== "object" ||
              value === null ||
              typeof value.route !== "string" ||
              !("data" in value)
            ) {
              throw new Error(
                "TESSELANE Loader data has an invalid shape"
              );
            }

            return value;
          } catch (error) {
            throw new Error(
              "TESSELANE: Cannot parse initial Loader data.",
              { cause: error }
            );
          }
        }

        async function start() {
          const container =
            document.getElementById("root");

          if (!container) {
            throw new Error(
              "TESSELANE root element not found"
            );
          }

          const pathname = location.pathname
            .replace(/\\/+$/, "") || "/";

          const initialMatch = isGeneratedPath(pathname)
            ? matchRoute(routeDefinitions, pathname, {
                routeExtensions: [".tsx"]
              })
            : null;

          const modules = {
            ...specialModules
          };

          if (initialMatch) {
            modules[initialMatch.file] =
              await routeLoaders[initialMatch.file]();
          }

          const app = createElement(
            TesselaneRouter,
            {
              modules,
              routeLoaders,
              site: ${serializedSite},
              initialLoaderData: readInitialLoaderData()
            }
          );

          observeTesselaneHeadingIds(container);
          if (
            container.hasAttribute("data-tsl-ssg") ||
            container.hasAttribute("data-tsl-ssr")
          ) {
            hydrateRoot(container, withTesselaneFormState(container, withTesselaneHeadingIds(container, app)));
          } else {
            createRoot(container).render(app);
          }
        }

        start().catch((error) => {
          setTimeout(() => {
            throw error;
          });
        });
      `;
    },
  };
}
