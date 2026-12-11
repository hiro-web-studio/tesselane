import {
  apiRouteExtensions,
  matchRoute,
} from "../router/matcher.js";

import {
  assertUnreservedHeaders,
  createResponseController,
  isTesselaneRedirectError,
} from "./response.js";

import type {
  TesselaneResponseController,
  TesselaneResponseState,
} from "./response.js";

export const tesselaneApiMethods = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;

export type TesselaneApiMethod = (typeof tesselaneApiMethods)[number];

/**
 * The part of the response controller that makes sense for an API Route.
 * The route returns its own `Response`; these controls only add safe
 * cookies, default headers, and same-origin redirects to it.
 */
export type TesselaneApiResponseController = Pick<
  TesselaneResponseController,
  "headers" | "cookies" | "redirect"
>;

export interface TesselaneApiContext {
  request: Request;
  url: URL;
  params: Readonly<Record<string, string>>;
  signal: AbortSignal;
  response: TesselaneApiResponseController;
}

export type TesselaneApiHandler = (
  context: TesselaneApiContext
) => Response | Promise<Response>;

export interface TesselaneApiConfig {
  /** Maximum request body size in bytes. Defaults to 1 MiB. */
  maxBodySize?: number;
  /**
   * Reject cross-origin browser requests with unsafe methods (POST, PUT,
   * PATCH, DELETE). Defaults to true. Turn it off only for endpoints that
   * authenticate every request themselves and that you want other origins
   * to call; TESSELANE never adds CORS headers on its own.
   */
  originCheck?: boolean;
}

export interface TesselaneApiModule {
  GET?: TesselaneApiHandler;
  POST?: TesselaneApiHandler;
  PUT?: TesselaneApiHandler;
  PATCH?: TesselaneApiHandler;
  DELETE?: TesselaneApiHandler;
  HEAD?: TesselaneApiHandler;
  OPTIONS?: TesselaneApiHandler;
  config?: TesselaneApiConfig;
}

export type TesselaneApiRouteLoader = () => Promise<TesselaneApiModule>;

export function defineApiHandler(
  handler: TesselaneApiHandler
): TesselaneApiHandler {
  return handler;
}

export const defaultMaxBodySize = 1024 * 1024;

const unsafeMethods = new Set([
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

const statusMessages: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
};

// A route module may be loaded as a separate copy of this module (the dev
// module runner, or a bundle), so errors are recognized by a shared brand
// instead of `instanceof`.
const httpErrorBrand = Symbol.for("tesselane.http-error");

export function isTesselaneHttpError(
  error: unknown
): error is TesselaneHttpError {
  return (
    error instanceof Error &&
    (error as { [httpErrorBrand]?: unknown })[
      httpErrorBrand
    ] === true &&
    Number.isInteger((error as TesselaneHttpError).status) &&
    (error as TesselaneHttpError).status >= 400 &&
    (error as TesselaneHttpError).status <= 599
  );
}

/**
 * Throw from an API Route to answer with a JSON error. The message is sent
 * to the client, so never put internal details in it.
 */
export class TesselaneHttpError extends Error {
  readonly [httpErrorBrand] = true;
  readonly status: number;
  readonly headers: HeadersInit | undefined;

  constructor(
    status: number,
    message?: string,
    options: { headers?: HeadersInit } = {}
  ) {
    if (
      !Number.isInteger(status) ||
      status < 400 ||
      status > 599
    ) {
      throw new TypeError(
        "TESSELANE: TesselaneHttpError status must be an integer " +
        "between 400 and 599."
      );
    }

    super(
      message ?? statusMessages[status] ?? "Request failed"
    );
    this.name = "TesselaneHttpError";
    this.status = status;
    this.headers = options.headers;
  }
}

class TesselaneBodyTooLargeError extends Error {
  constructor() {
    super("TESSELANE: Request body exceeds the size limit.");
    this.name = "TesselaneBodyTooLargeError";
  }
}

function isBodyTooLarge(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth++) {
    if (current instanceof TesselaneBodyTooLargeError) {
      return true;
    }

    if (!(current instanceof Error) || !current.cause) {
      return false;
    }

    current = current.cause;
  }

  return false;
}

/**
 * Reads a JSON request body. Rejects other content types (415), empty or
 * malformed bodies (400), and bodies above the route's size limit (413).
 */
export async function readJsonBody(
  request: Request
): Promise<unknown> {
  const contentType = (
    request.headers.get("content-type") ?? ""
  ).split(";")[0].trim().toLowerCase();

  if (
    contentType !== "application/json" &&
    !contentType.endsWith("+json")
  ) {
    throw new TesselaneHttpError(
      415,
      "Content-Type must be application/json."
    );
  }

  const text = await request.text();

  if (text.trim() === "") {
    throw new TesselaneHttpError(400, "Request body is empty.");
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new TesselaneHttpError(
      400,
      "Request body is not valid JSON."
    );
  }
}

function jsonError(
  status: number,
  method: string,
  extraHeaders?: HeadersInit,
  message?: string
): Response {
  const headers = new Headers(extraHeaders);

  if (status === 413) {
    // Do not keep reading an oversized upload on a reused connection.
    headers.set("connection", "close");
  }

  headers.set(
    "content-type",
    "application/json; charset=utf-8"
  );
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");

  return new Response(
    method === "HEAD"
      ? null
      : JSON.stringify({
          error: {
            status,
            message: message ?? statusMessages[status] ??
              "Request failed",
          },
        }),
    { status, headers }
  );
}

function isCrossOriginRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");

  if (
    site !== null &&
    site !== "same-origin" &&
    site !== "none"
  ) {
    return true;
  }

  const origin = request.headers.get("origin");

  if (origin === null) {
    // Not a browser request, so there is no ambient credential to abuse.
    return false;
  }

  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    return true;
  }
}

function readConfig(module: TesselaneApiModule): {
  maxBodySize: number;
  originCheck: boolean;
} {
  const config: unknown = module.config;

  if (config === undefined) {
    return {
      maxBodySize: defaultMaxBodySize,
      originCheck: true,
    };
  }

  if (
    typeof config !== "object" ||
    config === null ||
    Array.isArray(config)
  ) {
    throw new Error(
      "TESSELANE: API Route config must be an object."
    );
  }

  const { maxBodySize, originCheck } = config as Record<
    string,
    unknown
  >;

  if (
    maxBodySize !== undefined &&
    (!Number.isInteger(maxBodySize) ||
      (maxBodySize as number) < 0)
  ) {
    throw new Error(
      "TESSELANE: API Route config.maxBodySize must be a " +
      "non-negative integer."
    );
  }

  if (
    originCheck !== undefined &&
    typeof originCheck !== "boolean"
  ) {
    throw new Error(
      "TESSELANE: API Route config.originCheck must be a boolean."
    );
  }

  return {
    maxBodySize: (maxBodySize as number | undefined) ??
      defaultMaxBodySize,
    originCheck: (originCheck as boolean | undefined) ?? true,
  };
}

function limitBody(
  request: Request,
  maxBodySize: number
): Request {
  if (request.body === null) return request;

  let received = 0;

  const limited = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;

        if (received > maxBodySize) {
          controller.error(new TesselaneBodyTooLargeError());
          return;
        }

        controller.enqueue(chunk);
      },
    })
  );

  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: limited,
    signal: request.signal,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

function finalizeResponse(
  result: Response,
  state: TesselaneResponseState,
  method: string,
  stripBody: boolean
): Response {
  assertUnreservedHeaders(state.headers);

  const headers = new Headers(result.headers);

  // Handler-set headers win over controller defaults.
  state.headers.forEach((value, name) => {
    if (!headers.has(name)) headers.set(name, value);
  });

  for (const cookie of state.cookies) {
    headers.append("set-cookie", cookie);
  }

  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-store");
  }

  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }

  if (stripBody || method === "HEAD") {
    void result.body?.cancel();
  }

  return new Response(
    stripBody || method === "HEAD" ? null : result.body,
    {
      status: result.status,
      statusText: result.statusText,
      headers,
    }
  );
}

export interface TesselaneApiMatch {
  file: string;
  params: Record<string, string>;
}

export interface TesselaneApiRouter {
  /**
   * Matches a pathname against the API Routes and the given page routes
   * together, so the most specific route wins. Returns null when a page
   * (or nothing) owns the URL.
   */
  match(
    pathname: string,
    pageFiles?: readonly string[],
    pageExtensions?: readonly string[]
  ): TesselaneApiMatch | null;
  handle(
    request: Request,
    match: TesselaneApiMatch
  ): Promise<Response>;
}

export function createApiRouter(
  apiRoutes: Record<string, TesselaneApiRouteLoader>
): TesselaneApiRouter {
  const apiFiles = Object.keys(apiRoutes);
  const apiFileSet = new Set(apiFiles);
  const apiDefinitions = Object.fromEntries(
    apiFiles.map((file) => [file, { default: null }])
  );

  return {
    match(pathname, pageFiles = [], pageExtensions = []) {
      const found = matchRoute(
        {
          ...Object.fromEntries(
            pageFiles.map((file) => [
              file,
              { default: null },
            ])
          ),
          ...apiDefinitions,
        },
        pathname,
        {
          routeExtensions: [
            ...pageExtensions,
            ...apiRouteExtensions,
          ],
        }
      );

      return found && apiFileSet.has(found.file)
        ? { file: found.file, params: found.params }
        : null;
    },

    async handle(request, match) {
      const control = createResponseController(request);
      const method = request.method.toUpperCase();

      try {
        const module = await apiRoutes[match.file]();
        const handlers = new Map<string, TesselaneApiHandler>();

        for (const name of tesselaneApiMethods) {
          const handler: unknown = module[name];

          if (handler === undefined) continue;

          if (typeof handler !== "function") {
            throw new Error(
              `TESSELANE: API Route export ${name} must be a function.`
            );
          }

          handlers.set(name, handler as TesselaneApiHandler);
        }

        const allowed = new Set<string>(handlers.keys());

        if (allowed.has("GET")) allowed.add("HEAD");
        allowed.add("OPTIONS");

        const allow = [...allowed].sort().join(", ");

        if (!allowed.has(method)) {
          return jsonError(405, method, { allow });
        }

        if (method === "OPTIONS" && !handlers.has("OPTIONS")) {
          // No CORS headers: cross-origin access is opt-in per route.
          return new Response(null, {
            status: 204,
            headers: {
              allow,
              "cache-control": "no-store",
            },
          });
        }

        const config = readConfig(module);

        if (
          unsafeMethods.has(method) &&
          config.originCheck &&
          isCrossOriginRequest(request)
        ) {
          return jsonError(
            403,
            method,
            undefined,
            "Cross-origin requests are not allowed."
          );
        }

        const declaredLength = Number(
          request.headers.get("content-length")
        );

        if (
          Number.isFinite(declaredLength) &&
          declaredLength > config.maxBodySize
        ) {
          return jsonError(413, method);
        }

        const handler = handlers.get(method) ??
          handlers.get("GET");

        if (!handler) {
          return jsonError(405, method, { allow });
        }

        const result: unknown = await handler({
          request: limitBody(request, config.maxBodySize),
          url: new URL(request.url),
          params: match.params,
          signal: request.signal,
          response: {
            headers: control.response.headers,
            cookies: control.response.cookies,
            redirect: control.response.redirect,
          },
        });

        if (!(result instanceof Response)) {
          throw new Error(
            `TESSELANE: API Route ${method} must return a Response.`
          );
        }

        return finalizeResponse(
          result,
          control.state,
          method,
          method === "HEAD" && !handlers.has("HEAD")
        );
      } catch (error) {
        if (isBodyTooLarge(error)) {
          return jsonError(413, method);
        }

        if (request.signal.aborted) {
          return new Response(null, {
            status: 499,
            headers: { "cache-control": "no-store" },
          });
        }

        if (isTesselaneRedirectError(error)) {
          try {
            assertUnreservedHeaders(control.state.headers);

            const headers = new Headers(control.state.headers);

            for (const cookie of control.state.cookies) {
              headers.append("set-cookie", cookie);
            }

            headers.set("location", error.location);
            headers.set("cache-control", "no-store");

            return new Response(null, {
              status: error.status,
              headers,
            });
          } catch (responseError) {
            console.error(
              "TESSELANE: API Route failed.",
              responseError
            );

            return jsonError(500, method);
          }
        }

        if (isTesselaneHttpError(error)) {
          return jsonError(
            error.status,
            method,
            error.headers,
            error.message
          );
        }

        console.error("TESSELANE: API Route failed.", error);

        return jsonError(500, method);
      }
    },
  };
}
