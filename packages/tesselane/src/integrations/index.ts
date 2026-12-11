import type { PluginOption } from "vite";
import type {
  TesselaneGenerateMetadata,
  TesselaneMetadata,
  TesselaneResolvedMetadata,
  TesselaneSiteConfig,
} from "../metadata.js";

export type TesselaneRouteModule = {
  default: unknown;
  metadata?: TesselaneMetadata;
  generateMetadata?: TesselaneGenerateMetadata;
};

export type TesselaneRouteModules = Record<
  string,
  TesselaneRouteModule
>;

export interface TesselaneStaticRenderResult {
  html: string;
  status: 200 | 404;
  metadata?: TesselaneResolvedMetadata;
  islands?: readonly TesselaneIslandInstance[];
}

/** Experimental integration protocol for pre-rendered component boundaries. */
export interface TesselaneIslandInstance {
  id: string;
  source: string;
  component: unknown;
  props: unknown;
  boundary?: "cmp-ui";
}

export interface TesselaneStaticRenderOptions {
  forceNotFound?: boolean;
  site?: TesselaneSiteConfig;
  loaderData?: { data: unknown };
  islands?: boolean;
}

export interface TesselaneIntegrationContext {
  root: string;
  target: "client" | "server";
  site?: TesselaneSiteConfig;
  documentRouteFiles?: readonly string[];
}

export interface TesselaneRouteFileContext {
  routeName: string;
  componentName: string;
}

export interface TesselaneGeneratedRouteFile {
  extension: string;
  content: string;
}

export interface TesselaneIntegration {
  name: string;
  packageName: string;
  routeExtensions: readonly string[];
  serverRouteExtension: string;
  specialRouteNames: readonly string[];
  serverRuntimeEntry?: string;
  supportsStaticDocuments?: true;
  createIslandEntry?(
    root: string,
    modules: ReadonlyMap<string, unknown>,
    load: (source: string) => Promise<unknown>
  ): Promise<string>;
  createVitePlugins(
    context: TesselaneIntegrationContext
  ): PluginOption[];
  generateRouteFile?(
    context: TesselaneRouteFileContext
  ): TesselaneGeneratedRouteFile;
  renderRouteToString(
    modules: TesselaneRouteModules,
    pathname: string,
    options?: TesselaneStaticRenderOptions
  ): TesselaneStaticRenderResult;
}

export function defineIntegration<
  T extends TesselaneIntegration,
>(integration: T): T {
  return integration;
}

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function invalidIntegration(
  path: string,
  expectation: string
): never {
  throw new Error(
    `TESSELANE: Invalid UI integration at ${path}: ` +
    `${expectation}.`
  );
}

function validateIntegration(
  value: unknown,
  index: number
): asserts value is TesselaneIntegration {
  const path = `integrations[${index}]`;

  if (!isRecord(value)) {
    invalidIntegration(
      path,
      "expected an Integration object"
    );
  }

  for (const key of ["name", "packageName"] as const) {
    if (
      typeof value[key] !== "string" ||
      value[key].trim() === ""
    ) {
      invalidIntegration(
        `${path}.${key}`,
        "expected a non-empty string"
      );
    }
  }

  if (
    !Array.isArray(value.routeExtensions) ||
    value.routeExtensions.length === 0 ||
    !value.routeExtensions.every(
      (extension) =>
        typeof extension === "string" &&
        /^\.[a-z0-9]+$/i.test(extension)
    )
  ) {
    invalidIntegration(
      `${path}.routeExtensions`,
      'expected a non-empty array such as [".tsx"]'
    );
  }

  if (
    new Set(value.routeExtensions).size !==
    value.routeExtensions.length
  ) {
    invalidIntegration(
      `${path}.routeExtensions`,
      "extensions must be unique"
    );
  }

  if (
    typeof value.serverRouteExtension !== "string" ||
    !/^\.[a-z0-9]+(?:\.[a-z0-9]+)*$/i.test(
      value.serverRouteExtension
    )
  ) {
    invalidIntegration(
      `${path}.serverRouteExtension`,
      'expected an extension such as ".server.ts"'
    );
  }

  if (
    !Array.isArray(value.specialRouteNames) ||
    !value.specialRouteNames.every(
      (name) =>
        typeof name === "string" &&
        name.trim() !== ""
    )
  ) {
    invalidIntegration(
      `${path}.specialRouteNames`,
      "expected an array of non-empty strings"
    );
  }

  if (
    new Set(value.specialRouteNames).size !==
    value.specialRouteNames.length
  ) {
    invalidIntegration(
      `${path}.specialRouteNames`,
      "route names must be unique"
    );
  }

  for (const key of [
    "createVitePlugins",
    "renderRouteToString",
  ] as const) {
    if (typeof value[key] !== "function") {
      invalidIntegration(
        `${path}.${key}`,
        "expected a function"
      );
    }
  }

  if (
    value.generateRouteFile !== undefined &&
    typeof value.generateRouteFile !== "function"
  ) {
    invalidIntegration(
      `${path}.generateRouteFile`,
      "expected a function when provided"
    );
  }

  if (
    value.serverRuntimeEntry !== undefined &&
    (typeof value.serverRuntimeEntry !== "string" ||
      value.serverRuntimeEntry.trim() === "")
  ) {
    invalidIntegration(
      `${path}.serverRuntimeEntry`,
      "expected a non-empty module id when provided"
    );
  }
}

export function validateTesselaneIntegrations(
  value: unknown
): asserts value is readonly TesselaneIntegration[] {
  if (!Array.isArray(value)) {
    throw new Error(
      "TESSELANE: integrations must be an array of Integration objects."
    );
  }

  if (value.length === 0) {
    throw new Error(
      "TESSELANE: No UI integration is configured.\n" +
      "Add one integration to tesselane.config.ts, for example:\n" +
      "  integrations: [react()]"
    );
  }

  if (value.length > 1) {
    throw new Error(
      "TESSELANE: Exactly one UI integration is supported per project."
    );
  }

  validateIntegration(value[0], 0);
}

export function resolveIntegration(
  integrations: readonly TesselaneIntegration[] | undefined
): TesselaneIntegration {
  if (integrations === undefined) {
    throw new Error(
      "TESSELANE: No UI integration is configured.\n" +
      "Add one integration to tesselane.config.ts, for example:\n" +
      "  integrations: [react()]"
    );
  }

  validateTesselaneIntegrations(integrations);

  return integrations[0];
}
