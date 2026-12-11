import { createElement } from "react";

import type {
  ComponentType,
  ReactNode,
} from "react";

import { renderToString } from "react-dom/server";
import { matchRoute } from "tesselane/router";
import {
  resolveTesselaneMetadata,
} from "tesselane/metadata";

import type {
  TesselaneLoadedRouteMatch,
  TesselaneRouteModules,
  TesselaneServerRenderContext,
  TesselaneServerRenderer,
  TesselaneStaticRenderOptions,
  TesselaneStaticRenderResult,
} from "tesselane/integration";

import {
  RouteParamsContext,
} from "../runtime/params.js";
import {
  TesselaneLoaderDataProvider,
} from "../runtime/loader-data.js";
import { assignPageHeadingIds } from "./heading-ids.js";
import { renderIslandDocument } from "./islands.js";

function renderReactRoute({
  pathname,
  match,
  rootModule,
  notFoundModule,
  site,
  hasLoaderData = false,
  loaderData,
  islands,
}: {
  pathname: string;
  match: TesselaneLoadedRouteMatch | null;
  rootModule?: TesselaneRouteModules[string];
  notFoundModule?: TesselaneRouteModules[string];
  site?: TesselaneStaticRenderOptions["site"];
  hasLoaderData?: boolean;
  loaderData?: unknown;
  islands?: boolean;
}) {
  const RootLayout = rootModule?.default as
    | ComponentType<{ children: ReactNode }>
    | undefined;

  const NotFound = notFoundModule?.default as
    | ComponentType
    | undefined;

  const routeModule = match?.module ?? notFoundModule;

  const content = match
    ? createElement(match.module.default as ComponentType)
    : NotFound
      ? createElement(NotFound)
      : createElement("h1", null, "404 Not Found");

  const page = RootLayout
    ? createElement(RootLayout, null, content)
    : content;

  const pageWithData = hasLoaderData
    ? createElement(
        TesselaneLoaderDataProvider,
        { data: loaderData },
        page
      )
    : page;

  const app = createElement(
    RouteParamsContext.Provider,
    { value: match?.params ?? {} },
    pageWithData
  );

  const rendered = islands ? renderIslandDocument(app) : { html: renderToString(app) };
  return {
    ...rendered,
    html: assignPageHeadingIds(rendered.html),
    metadata: resolveTesselaneMetadata(
      site,
      routeModule,
      {
        pathname,
        params: match?.params ?? {},
      }
    ),
  };
}

export function renderRouteToString(
  modules: TesselaneRouteModules,
  pathname: string,
  options: TesselaneStaticRenderOptions = {}
): TesselaneStaticRenderResult {
  const path =
    new URL(pathname, "http://tesselane.local")
      .pathname.replace(/\/+$/, "") || "/";

  const match = options.forceNotFound
    ? null
    : matchRoute(modules, path, {
        routeExtensions: [".tsx"],
      });

  const rendered = renderReactRoute({
    pathname: path,
    match: match
      ? {
          file: match.file,
          params: match.params,
          module: match.module,
        }
      : null,
    rootModule: modules["./routes/__root.tsx"],
    notFoundModule:
      modules["./routes/__not-found.tsx"],
    site: options.site,
    hasLoaderData: options.loaderData !== undefined,
    loaderData: options.loaderData?.data,
    islands: options.islands,
  });

  return {
    ...rendered,
    status: match ? 200 : 404,
  };
}

export function createServerRenderer(): TesselaneServerRenderer {
  return {
    async render(
      context: TesselaneServerRenderContext
    ) {
      return renderReactRoute({
        pathname: context.pathname,
        match: context.match,
        rootModule: context.rootModule,
        notFoundModule: context.notFoundModule,
        site: context.site,
        hasLoaderData: context.hasLoaderData,
        loaderData: context.loaderData,
      });
    },
  };
}

export const createReactServerRenderer =
  createServerRenderer;
