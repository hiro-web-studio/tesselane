import {
  renderTesselaneDocument,
} from "../core/html.js";

import type {
  TesselaneResolvedMetadata,
  TesselaneSiteConfig,
} from "../metadata.js";

import type {
  TesselaneRouteModule,
} from "../integrations/index.js";

import { matchRoute } from "../router/matcher.js";
import {
  TESSELANE_DATA_HEADER,
  TESSELANE_DATA_VERSION,
} from "../router/data.js";
import {
  TesselaneRequestAbortedError,
  runLoader,
  serializeLoaderData,
} from "./data.js";

import type {
  TesselaneServerLoader,
} from "./data.js";
import {
  createControlledHeaders,
  createResponseController,
  isTesselaneRedirectError,
} from "./response.js";
import type {
  TesselaneRedirectError,
} from "./response.js";
import { createApiRouter } from "./api.js";
import type {
  TesselaneApiRouteLoader,
} from "./api.js";
import {
  createServerFunctionRoutes,
} from "./functions.js";
import type {
  TesselaneServerFunctionModuleLoader,
} from "./functions.js";

import type {
  TesselaneResponseState,
} from "./response.js";

export {
  defineLoader,
} from "./data.js";

export type {
  TesselaneLoaderContext,
  TesselaneSerializableData,
  TesselaneServerLoader,
} from "./data.js";

export {
  createApiRouter,
  defineApiHandler,
  TesselaneHttpError,
  tesselaneApiMethods,
  readJsonBody,
} from "./api.js";

export {
  createServerFunctionRoutes,
  defineServerFunction,
  runServerFunction,
} from "./functions.js";

export type {
  TesselaneInputValidator,
  TesselaneServerFunction,
  TesselaneServerFunctionContext,
  TesselaneServerFunctionDefinition,
  TesselaneServerFunctionHandler,
  TesselaneServerFunctionInput,
  TesselaneServerFunctionModuleLoader,
  TesselaneServerFunctionOutput,
  TesselaneStandardSchema,
} from "./functions.js";

export type {
  TesselaneApiConfig,
  TesselaneApiContext,
  TesselaneApiHandler,
  TesselaneApiMatch,
  TesselaneApiMethod,
  TesselaneApiModule,
  TesselaneApiResponseController,
  TesselaneApiRouteLoader,
  TesselaneApiRouter,
} from "./api.js";

export type {
  TesselaneCookieDeleteOptions,
  TesselaneCookieOptions,
  TesselaneRedirectStatus,
  TesselaneResponseController,
  TesselaneResponseCookies,
  TesselaneSameSite,
} from "./response.js";

export type TesselaneServerRouteLoader = () =>
  Promise<TesselaneRouteModule>;

export interface TesselaneServerDataModule {
  load?: TesselaneServerLoader;
}

export type TesselaneServerDataModuleLoader = () =>
  Promise<TesselaneServerDataModule>;

export interface TesselaneLoadedRouteMatch {
  file: string;
  params: Record<string, string>;
  module: TesselaneRouteModule;
}

export interface TesselaneServerRenderContext {
  request: Request;
  url: URL;
  pathname: string;
  match: TesselaneLoadedRouteMatch | null;
  rootModule?: TesselaneRouteModule;
  notFoundModule?: TesselaneRouteModule;
  errorModule?: TesselaneRouteModule;
  site?: TesselaneSiteConfig;
  hasLoaderData?: boolean;
  loaderData?: unknown;
}

export interface TesselaneServerRenderResult {
  html: string;
  metadata?: TesselaneResolvedMetadata;
}

export interface TesselaneServerRenderer {
  render(
    context: TesselaneServerRenderContext
  ): Promise<TesselaneServerRenderResult>;
}

export type TesselaneRequestHandler = (
  request: Request
) => Promise<Response>;

export interface TesselaneRequestHandlerOptions {
  routes: Record<string, TesselaneServerRouteLoader>;
  routeExtensions: readonly string[];
  renderer: TesselaneServerRenderer;
  template: string;
  staticPaths: readonly string[];
  serverModules?: Record<
    string,
    TesselaneServerDataModuleLoader
  >;
  /** API Routes keyed by `./routes/<path>.api.ts`. */
  apiRoutes?: Record<string, TesselaneApiRouteLoader>;
  /** Server function modules keyed by module id (`path/below/src`). */
  serverFunctions?: Record<
    string,
    TesselaneServerFunctionModuleLoader
  >;
  rootModule?: TesselaneRouteModule;
  notFoundModule?: TesselaneRouteModule;
  errorModule?: TesselaneRouteModule;
  site?: TesselaneSiteConfig;
}

function normalizePathname(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function htmlResponse(
  document: string,
  status: number,
  method: string,
  state: TesselaneResponseState
): Response {
  const headers = createControlledHeaders(state);

  headers.set(
    "content-type",
    "text/html; charset=utf-8"
  );
  headers.set("x-tesselane-rendered", "server");

  return new Response(
    method === "HEAD" ? null : document,
    {
      status,
      headers,
    }
  );
}

function redirectResponse(
  redirect: TesselaneRedirectError,
  state: TesselaneResponseState
): Response {
  const headers = createControlledHeaders(state);

  headers.set("location", redirect.location);
  headers.set("x-tesselane-rendered", "server");

  return new Response(null, {
    status: redirect.status,
    headers,
  });
}

function internalServerErrorResponse(
  method: string,
  isDataRequest = false
): Response {
  if (isDataRequest) {
    return dataResponse(
      { kind: "error" },
      500,
      method
    );
  }

  return new Response(
    method === "HEAD"
      ? null
      : "Internal Server Error",
    {
      status: 500,
      headers: {
        "cache-control": "no-store",
        "content-type":
          "text/plain; charset=utf-8",
      },
    }
  );
}

function dataResponse(
  body: Record<string, unknown>,
  status: number,
  method: string,
  state?: TesselaneResponseState
): Response {
  const headers = state
    ? createControlledHeaders(state)
    : new Headers({
        "cache-control": "no-store",
        vary: TESSELANE_DATA_HEADER,
      });

  headers.set(
    "content-type",
    "application/json; charset=utf-8"
  );
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-tesselane-rendered", "data");

  return new Response(
    method === "HEAD"
      ? null
      : JSON.stringify({
          tesselane: TESSELANE_DATA_VERSION,
          ...body,
        }),
    { status, headers }
  );
}

async function loadRouteLoader(
  serverModules: Record<
    string,
    TesselaneServerDataModuleLoader
  >,
  file: string
): Promise<TesselaneServerLoader | undefined> {
  const serverModule = serverModules[file]
    ? await serverModules[file]()
    : undefined;
  const loader = serverModule?.load;

  if (
    loader !== undefined &&
    typeof loader !== "function"
  ) {
    throw new Error(
      "TESSELANE: load must be a function when provided."
    );
  }

  return loader;
}

export function createRequestHandler({
  routes,
  routeExtensions,
  renderer,
  template,
  staticPaths,
  serverModules = {},
  apiRoutes: userApiRoutes,
  serverFunctions,
  rootModule,
  notFoundModule,
  errorModule,
  site,
}: TesselaneRequestHandlerOptions): TesselaneRequestHandler {
  const definitions = Object.fromEntries(
    Object.keys(routes).map((file) => [
      file,
      { default: null },
    ])
  );

  const apiRoutes = {
    ...userApiRoutes,
    ...(serverFunctions &&
    Object.keys(serverFunctions).length > 0
      ? createServerFunctionRoutes(serverFunctions)
      : {}),
  };
  const api = Object.keys(apiRoutes).length > 0
    ? createApiRouter(apiRoutes)
    : undefined;
  const pageKeys = Object.keys(routes);

  return async (request) => {
    // API Routes own their URLs for every method. Page routes only
    // answer GET and HEAD.
    if (api) {
      const apiMatch = api.match(
        normalizePathname(new URL(request.url).pathname),
        pageKeys,
        routeExtensions
      );

      if (apiMatch) {
        return api.handle(request, apiMatch);
      }
    }

    if (
      request.method !== "GET" &&
      request.method !== "HEAD"
    ) {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: {
          allow: "GET, HEAD",
          "cache-control": "no-store",
        },
      });
    }

    const isDataRequest =
      request.headers.get(TESSELANE_DATA_HEADER) === "1";

    // Route data is for same-origin script only. Browsers always
    // send Sec-Fetch-Site; other clients may omit it.
    const fetchSite = request.headers.get("sec-fetch-site");

    if (
      isDataRequest &&
      fetchSite !== null &&
      fetchSite !== "same-origin"
    ) {
      return new Response("Forbidden", {
        status: 403,
        headers: {
          "cache-control": "no-store",
          vary: TESSELANE_DATA_HEADER,
        },
      });
    }

    const url = new URL(request.url);
    const pathname = normalizePathname(url.pathname);
    const control = createResponseController(request);

    try {
      const routeMatch = matchRoute(
        definitions,
        pathname,
        { routeExtensions }
      );

      if (isDataRequest) {
        if (!routeMatch) {
          return dataResponse(
            { kind: "not-found" },
            404,
            request.method
          );
        }

        const dataLoader = await loadRouteLoader(
          serverModules,
          routeMatch.file
        );
        const routeData = dataLoader
          ? await runLoader(dataLoader, {
              request,
              url,
              params: routeMatch.params,
              signal: request.signal,
              response: control.response,
            })
          : undefined;
        const serialized = dataLoader
          ? (JSON.parse(
              serializeLoaderData(
                routeMatch.file,
                routeData
              )
            ) as { route: string; data: unknown })
          : undefined;

        return dataResponse(
          {
            kind: "page",
            route: routeMatch.file,
            status: control.state.status ?? 200,
            hasData: serialized !== undefined,
            ...(serialized
              ? { data: serialized.data }
              : {}),
          },
          control.state.status ?? 200,
          request.method,
          control.state
        );
      }

      const loadedMatch = routeMatch
        ? {
            file: routeMatch.file,
            params: routeMatch.params,
            module: await routes[routeMatch.file](),
          }
        : null;

      const loader = routeMatch
        ? await loadRouteLoader(
            serverModules,
            routeMatch.file
          )
        : undefined;

      const hasLoaderData =
        typeof loader === "function";
      const loaderData = loader
        ? await runLoader(loader, {
            request,
            url,
            params: routeMatch?.params ?? {},
            signal: request.signal,
            response: control.response,
          })
        : undefined;
      const serializedLoaderData =
        hasLoaderData && routeMatch
          ? serializeLoaderData(
              routeMatch.file,
              loaderData
            )
          : undefined;

      const result = await renderer.render({
        request,
        url,
        pathname,
        match: loadedMatch,
        rootModule,
        notFoundModule,
        errorModule,
        site,
        hasLoaderData,
        loaderData,
      });

      const clientPaths = [
        ...new Set([
          ...staticPaths,
          pathname,
        ]),
      ].sort();

      const document = renderTesselaneDocument(
        template,
        result.html,
        clientPaths,
        {
          mode: "ssr",
          metadata: result.metadata,
          serializedLoaderData,
        }
      );

      return htmlResponse(
        document,
        control.state.status ??
          (loadedMatch ? 200 : 404),
        request.method,
        control.state
      );
    } catch (error) {
      if (
        error instanceof TesselaneRequestAbortedError ||
        request.signal.aborted
      ) {
        return new Response(null, {
          status: 499,
          headers: { "cache-control": "no-store" },
        });
      }

      if (isTesselaneRedirectError(error)) {
        try {
          if (isDataRequest) {
            return dataResponse(
              {
                kind: "redirect",
                location: error.location,
                status: error.status,
              },
              200,
              request.method,
              control.state
            );
          }

          return redirectResponse(
            error,
            control.state
          );
        } catch (responseError) {
          console.error(
            "TESSELANE: SSR request failed.",
            responseError
          );

          return internalServerErrorResponse(
            request.method,
            isDataRequest
          );
        }
      }

      console.error(
        "TESSELANE: SSR request failed.",
        error
      );

      return internalServerErrorResponse(
        request.method,
        isDataRequest
      );
    }
  };
}
