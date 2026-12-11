/**
 * Route data protocol for SSR-to-SSR SPA navigation.
 *
 * A client requests the same URL as the page with the
 * `x-tesselane-data: 1` request header. The server answers with a JSON
 * envelope instead of an HTML document. The route is always derived
 * from the request URL on the server; the client never names a route.
 *
 * This module is browser-safe and UI-agnostic.
 */

export const TESSELANE_DATA_HEADER = "x-tesselane-data";
export const TESSELANE_DATA_VERSION = 1;

export type TesselaneRouteDataResult =
  | {
      kind: "page";
      route: string;
      status: number;
      hasData: boolean;
      data?: unknown;
    }
  | {
      kind: "redirect";
      location: string;
      status: number;
    }
  | {
      kind: "not-found";
    };

export type TesselaneRouteDataFailureReason =
  | "network"
  | "server"
  | "protocol";

/**
 * - `network`: the request could not reach the server
 * - `server`: the Loader (or the server) failed
 * - `protocol`: the response is not a TESSELANE data envelope, so the
 *   caller should fall back to a normal document navigation
 */
export class TesselaneRouteDataError extends Error {
  readonly reason: TesselaneRouteDataFailureReason;
  readonly status?: number;

  constructor(
    reason: TesselaneRouteDataFailureReason,
    message: string,
    status?: number,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "TesselaneRouteDataError";
    this.reason = reason;
    this.status = status;
  }
}

export interface FetchTesselaneRouteDataOptions {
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
  status?: number
): TesselaneRouteDataError {
  return new TesselaneRouteDataError(
    "protocol",
    `TESSELANE: ${message}`,
    status
  );
}

export function parseTesselaneRouteDataEnvelope(
  value: unknown,
  requestUrl: URL,
  status: number
): TesselaneRouteDataResult {
  if (
    !isRecord(value) ||
    value.tesselane !== TESSELANE_DATA_VERSION ||
    typeof value.kind !== "string"
  ) {
    throw protocolError(
      "Unsupported route data response.",
      status
    );
  }

  switch (value.kind) {
    case "page": {
      if (
        typeof value.route !== "string" ||
        !Number.isInteger(value.status) ||
        typeof value.hasData !== "boolean" ||
        (value.hasData && !("data" in value))
      ) {
        throw protocolError(
          "Invalid route data page response.",
          status
        );
      }

      return {
        kind: "page",
        route: value.route,
        status: value.status as number,
        hasData: value.hasData,
        ...(value.hasData ? { data: value.data } : {}),
      };
    }

    case "redirect": {
      if (
        typeof value.location !== "string" ||
        !Number.isInteger(value.status)
      ) {
        throw protocolError(
          "Invalid route data redirect response.",
          status
        );
      }

      let target: URL;

      try {
        target = new URL(value.location, requestUrl);
      } catch {
        throw protocolError(
          "Invalid route data redirect location.",
          status
        );
      }

      // Never follow a redirect that leaves the current origin.
      if (target.origin !== requestUrl.origin) {
        throw protocolError(
          "Cross-origin route data redirects are not allowed.",
          status
        );
      }

      return {
        kind: "redirect",
        location:
          target.pathname + target.search + target.hash,
        status: value.status as number,
      };
    }

    case "not-found":
      return { kind: "not-found" };

    case "error":
      throw new TesselaneRouteDataError(
        "server",
        "TESSELANE: The server failed to load this route.",
        status
      );

    default:
      throw protocolError(
        "Unknown route data response kind.",
        status
      );
  }
}

/**
 * Fetches the server data for the given same-origin URL.
 * Aborting `signal` rejects with the platform's AbortError, which
 * callers are expected to ignore.
 */
export async function fetchTesselaneRouteData(
  input: string | URL,
  {
    signal,
    fetch: fetchImplementation = globalThis.fetch,
  }: FetchTesselaneRouteDataOptions = {}
): Promise<TesselaneRouteDataResult> {
  const requestUrl = new URL(
    input,
    globalThis.location?.href
  );

  let response: Response;

  try {
    response = await fetchImplementation(requestUrl, {
      method: "GET",
      headers: {
        accept: "application/json",
        [TESSELANE_DATA_HEADER]: "1",
      },
      cache: "no-store",
      credentials: "same-origin",
      // A real 3xx would hide its Location from script. TESSELANE
      // reports redirects inside the JSON envelope instead.
      redirect: "manual",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;

    throw new TesselaneRouteDataError(
      "network",
      "TESSELANE: Could not reach the server.",
      undefined,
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
        "Route data response is not valid JSON.",
        response.status
      );
    }
  } else if (response.status >= 500) {
    throw new TesselaneRouteDataError(
      "server",
      "TESSELANE: The server failed to load this route.",
      response.status
    );
  } else {
    throw protocolError(
      "Route data response is not a TESSELANE envelope.",
      response.status
    );
  }

  return parseTesselaneRouteDataEnvelope(
    body,
    requestUrl,
    response.status
  );
}
