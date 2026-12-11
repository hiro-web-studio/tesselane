import reactPlugin from "@vitejs/plugin-react";
import type { PluginOption } from "vite";

import {
  createTesselaneVitePlugin,
  defineIntegration,
} from "tesselane/integration";

import {
  getReactIntegrationPackageName,
} from "./package-identity.js";

import {
  tesselaneReactRoutesPlugin,
  reactClientEntryId,
} from "./plugin/index.js";

import {
  renderRouteToString,
} from "./render/server.js";
import { createIslandEntries } from "./plugin/islands.js";

export const TESSELANE_REACT_VERSION = "0.0.1";

export default function react() {
  const islandEntries = createIslandEntries();
  const packageName =
    getReactIntegrationPackageName();

  return defineIntegration({
    name: "react",
    packageName,
    routeExtensions: [".tsx"],
    serverRouteExtension: ".server.ts",
    specialRouteNames: [
      "__root",
      "__not-found",
      "__error",
    ],
    serverRuntimeEntry: `${packageName}/server`,
    supportsStaticDocuments: true,
    createIslandEntry: islandEntries.createIslandEntry,

    generateRouteFile({ componentName }) {
      return {
        extension: ".tsx",
        content:
          `export default function ${componentName}() {\n` +
          `  return (\n` +
          `    <>\n` +
          `      <h1>${componentName}</h1>\n` +
          `    </>\n` +
          `  );\n` +
          `}\n`,
      };
    },

    createVitePlugins({ root, target, site, documentRouteFiles }) {
      const plugins: PluginOption[] = [
        reactPlugin(),
      ];

      if (target === "client") {
        plugins.push(
          createTesselaneVitePlugin({
            root,
            routeExtensions: [".tsx"],
            virtualEntryId: reactClientEntryId,
          }),
          tesselaneReactRoutesPlugin(root, site, documentRouteFiles),
          islandEntries.plugin
        );
      }

      return plugins;
    },

    renderRouteToString,
  });
}

export {
  TesselaneRouter,
} from "./runtime/router.js";

export type {
  TesselaneRouteLoader,
  TesselaneRouteLoaders,
} from "./runtime/router.js";

export {
  Link,
  navigate,
} from "./runtime/navigation.js";

export type {
  NavigateOptions,
} from "./runtime/navigation.js";

export {
  useParams,
} from "./runtime/params.js";

export {
  useLoaderData,
} from "./runtime/loader-data.js";

export type {
  LoaderData,
} from "./runtime/loader-data.js";

export type {
  RouteParams,
} from "./runtime/params.js";
