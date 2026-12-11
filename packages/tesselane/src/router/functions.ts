/**
 * Browser side of Server Functions.
 *
 * A server function module (`*.fn.ts`) is replaced in client builds by stubs
 * created with `createServerFunctionStub()`. Calling a stub sends
 * `POST /_tesselane/fn/<id>` with the `x-tesselane-fn: 1` header and a JSON body.
 * The function body never reaches the client; only its id does.
 *
 * This module is browser-safe and UI-agnostic.
 */

export const TESSELANE_FUNCTION_HEADER = "x-tesselane-fn";
export const TESSELANE_FUNCTION_PATH = "/_tesselane/fn/";
export const TESSELANE_FUNCTION_VERSION = 1;

export type TesselaneServerFunctionErrorCode =
  | "network"
  | "http"
  | "protocol";

/**
 * Thrown by a stub when the call fails.
 *
 * - `network`: the server could not be reached (`status` is 0)
 * - `http`: the server answered an error; `message` is the text the server
 *   function chose to expose with `TesselaneHttpError`, or a generic one
 * - `protocol`: the response was not a TESSELANE function response
 */
export class TesselaneServerFunctionError extends Error {
  readonly code: TesselaneServerFunctionErrorCode;
  readonly status: number;

  constructor(
    code: TesselaneServerFunctionErrorCode,
    message: string,
    status = 0,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "TesselaneServerFunctionError";
    this.code = code;
    this.status = status;
  }
}

export type TesselaneServerFunctionRedirectHandler = (
  location: string,
  status: number
) => void;

const redirectHandlerKey = Symbol.for(
  "tesselane.server-function.redirect-handler"
);

type RedirectRegistry = typeof globalThis & {
  [redirectHandlerKey]?: TesselaneServerFunctionRedirectHandler;
};

/**
 * UI Integrations register how a server function redirect navigates (for
 * example with SPA navigation). Without a handler the browser performs a
 * normal document navigation.
 */
export function setServerFunctionRedirectHandler(
  handler: TesselaneServerFunctionRedirectHandler | undefined
): void {
  const registry = globalThis as RedirectRegistry;

  if (handler) {
    registry[redirectHandlerKey] = handler;
  } else {
    delete registry[redirectHandlerKey];
  }
}

export interface CallServerFunctionOptions {
  signal?: AbortSignal;
  fetch?: typeof globalThis.fetch;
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

function protocolError(
  message: string,
  status: number
): TesselaneServerFunctionError {
  return new TesselaneServerFunctionError(
    "protocol",
    `TESSELANE: ${message}`,
    status
  );
}

/**
 * Calls a server function by id. Resolves with the function's result.
 * A server redirect navigates and then never settles, mirroring the server
 * where `response.redirect()` ends the function.
 */
export async function callServerFunction(
  id: string,
  input?: unknown,
  {
    signal,
    fetch: fetchImplementation = globalThis.fetch,
  }: CallServerFunctionOptions = {}
): Promise<unknown> {
  const requestUrl = new URL(
    TESSELANE_FUNCTION_PATH + encodeURIComponent(id),
    globalThis.location?.href ?? "http://localhost/"
  );

  let response: Response;

  try {
    response = await fetchImplementation(requestUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        [TESSELANE_FUNCTION_HEADER]: "1",
      },
      body: JSON.stringify(
        input === undefined ? {} : { input }
      ),
      cache: "no-store",
      credentials: "same-origin",
      redirect: "manual",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;

    throw new TesselaneServerFunctionError(
      "network",
      "TESSELANE: Could not reach the server.",
      0,
      { cause: error }
    );
  }

  const contentType =
    response.headers.get("content-type") ?? "";
  let body: unknown;

  if (contentType.includes("application/json")) {
    try {
      body = await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;

      throw protocolError(
        "Server function response is not valid JSON.",
        response.status
      );
    }
  } else {
    throw protocolError(
      "Server function response is not a TESSELANE response.",
      response.status
    );
  }

  if (!response.ok) {
    const failure = isRecord(body) && isRecord(body.error)
      ? body.error
      : undefined;
    const message =
      typeof failure?.message === "string"
        ? failure.message
        : `Server function failed with status ${response.status}.`;

    throw new TesselaneServerFunctionError(
      "http",
      message,
      response.status
    );
  }

  if (
    !isRecord(body) ||
    body.tesselane !== TESSELANE_FUNCTION_VERSION ||
    typeof body.kind !== "string"
  ) {
    throw protocolError(
      "Unsupported server function response.",
      response.status
    );
  }

  if (body.kind === "ok") {
    return body.hasData === true ? body.data : undefined;
  }

  if (
    body.kind === "redirect" &&
    typeof body.location === "string" &&
    Number.isInteger(body.status)
  ) {
    let target: URL;

    try {
      target = new URL(body.location, requestUrl);
    } catch {
      throw protocolError(
        "Invalid server function redirect location.",
        response.status
      );
    }

    // Never follow a redirect that leaves the current origin.
    if (target.origin !== requestUrl.origin) {
      throw protocolError(
        "Cross-origin server function redirects are not allowed.",
        response.status
      );
    }

    const location =
      target.pathname + target.search + target.hash;
    const handler = (globalThis as RedirectRegistry)[
      redirectHandlerKey
    ];

    if (handler) {
      handler(location, body.status as number);
    } else {
      globalThis.location.assign(location);
    }

    return new Promise<never>(() => {});
  }

  throw protocolError(
    "Unknown server function response kind.",
    response.status
  );
}

/** Creates the client stub for a server function id. */
export function createServerFunctionStub(
  id: string
): (input?: unknown) => Promise<unknown> {
  return (input) => callServerFunction(id, input);
}
