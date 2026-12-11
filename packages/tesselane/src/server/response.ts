import { TESSELANE_DATA_HEADER } from "../router/data.js";

export type TesselaneRedirectStatus =
  | 301
  | 302
  | 303
  | 307
  | 308;

export type TesselaneSameSite =
  | "lax"
  | "strict"
  | "none";

export interface TesselaneCookieOptions {
  domain?: string;
  expires?: Date;
  httpOnly?: boolean;
  maxAge?: number;
  path?: string;
  sameSite?: TesselaneSameSite;
  secure?: boolean;
}

export type TesselaneCookieDeleteOptions = Omit<
  TesselaneCookieOptions,
  "expires" | "maxAge"
>;

export interface TesselaneResponseCookies {
  set(
    name: string,
    value: string,
    options?: TesselaneCookieOptions
  ): void;
  delete(
    name: string,
    options?: TesselaneCookieDeleteOptions
  ): void;
}

export interface TesselaneResponseController {
  readonly headers: Headers;
  readonly cookies: TesselaneResponseCookies;
  setStatus(status: number): void;
  redirect(
    location: string,
    status?: TesselaneRedirectStatus
  ): never;
}

export interface TesselaneResponseState {
  status?: number;
  headers: Headers;
  cookies: string[];
}

const redirectStatuses = new Set<number>([
  301,
  302,
  303,
  307,
  308,
]);

const bodylessStatuses = new Set([
  204,
  205,
  304,
]);

const reservedHeaders = new Set([
  "connection",
  "content-length",
  "content-type",
  "keep-alive",
  "location",
  "set-cookie",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-tesselane-rendered",
]);

const cookieNamePattern =
  /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function invalidCookie(
  name: string,
  message: string
): never {
  throw new Error(
    `TESSELANE: Cookie ${JSON.stringify(name)} ${message}.`
  );
}

function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);

    if (code <= 31 || code === 127) return true;
  }

  return false;
}

function validateCookieName(name: string): void {
  if (!cookieNamePattern.test(name)) {
    invalidCookie(name, "has an invalid name");
  }
}

function validateCookieDomain(
  name: string,
  domain: string
): void {
  const normalized = domain.startsWith(".")
    ? domain.slice(1)
    : domain;
  const labels = normalized.split(".");

  if (
    normalized.length === 0 ||
    normalized.length > 253 ||
    labels.some(
      (label) =>
        label.length === 0 ||
        label.length > 63 ||
        !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(
          label
        )
    )
  ) {
    invalidCookie(name, "has an invalid Domain option");
  }
}

function validateCookiePath(
  name: string,
  path: string
): void {
  if (
    !path.startsWith("/") ||
    path.includes(";") ||
    hasControlCharacters(path)
  ) {
    invalidCookie(name, "has an invalid Path option");
  }
}

function encodeCookieValue(
  name: string,
  value: string
): string {
  try {
    return encodeURIComponent(value);
  } catch {
    return invalidCookie(name, "has an invalid value");
  }
}

function serializeCookie(
  request: Request,
  name: string,
  value: string,
  options: TesselaneCookieOptions,
  deletion: boolean
): string {
  if (typeof name !== "string") {
    throw new Error("TESSELANE: Cookie name must be a string.");
  }

  if (typeof value !== "string") {
    invalidCookie(name, "requires a string value");
  }

  if (
    typeof options !== "object" ||
    options === null ||
    Array.isArray(options)
  ) {
    invalidCookie(name, "requires a valid options object");
  }

  validateCookieName(name);

  const path = options.path ?? "/";
  const secure = options.secure ??
    new URL(request.url).protocol === "https:";
  const httpOnly = options.httpOnly ?? true;
  const sameSite = options.sameSite ?? "lax";

  if (
    typeof options.httpOnly !== "boolean" &&
    options.httpOnly !== undefined
  ) {
    invalidCookie(name, "requires httpOnly to be a boolean");
  }

  if (
    typeof options.secure !== "boolean" &&
    options.secure !== undefined
  ) {
    invalidCookie(name, "requires secure to be a boolean");
  }

  if (
    sameSite !== "lax" &&
    sameSite !== "strict" &&
    sameSite !== "none"
  ) {
    invalidCookie(name, "has an invalid SameSite option");
  }

  if (options.domain !== undefined) {
    if (typeof options.domain !== "string") {
      invalidCookie(name, "requires Domain to be a string");
    }

    validateCookieDomain(name, options.domain);

    const requestHost = new URL(request.url)
      .hostname.toLowerCase();
    const cookieDomain = options.domain
      .replace(/^\./, "")
      .toLowerCase();

    if (
      requestHost !== cookieDomain &&
      !requestHost.endsWith(`.${cookieDomain}`)
    ) {
      invalidCookie(
        name,
        "cannot target a Domain outside the request host"
      );
    }
  }

  if (typeof path !== "string") {
    invalidCookie(name, "requires Path to be a string");
  }

  validateCookiePath(name, path);

  if (
    options.maxAge !== undefined &&
    (
      !Number.isInteger(options.maxAge) ||
      options.maxAge < 0
    )
  ) {
    invalidCookie(
      name,
      "requires maxAge to be a non-negative integer"
    );
  }

  if (
    options.expires !== undefined &&
    (
      !(options.expires instanceof Date) ||
      Number.isNaN(options.expires.getTime())
    )
  ) {
    invalidCookie(name, "has an invalid Expires option");
  }

  if (sameSite === "none" && !secure) {
    invalidCookie(
      name,
      "requires Secure when SameSite is None"
    );
  }

  if (
    name.startsWith("__Secure-") &&
    !secure
  ) {
    invalidCookie(
      name,
      "requires the Secure option"
    );
  }

  if (name.startsWith("__Host-")) {
    if (
      !secure ||
      path !== "/" ||
      options.domain !== undefined
    ) {
      invalidCookie(
        name,
        "requires Secure, Path=/, and no Domain"
      );
    }
  }

  const parts = [
    `${name}=${deletion ? "" : encodeCookieValue(name, value)}`,
    `Path=${path}`,
  ];

  if (options.domain !== undefined) {
    parts.push(`Domain=${options.domain}`);
  }

  if (deletion) {
    parts.push("Max-Age=0");
    parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  } else {
    if (options.maxAge !== undefined) {
      parts.push(`Max-Age=${options.maxAge}`);
    }

    if (options.expires !== undefined) {
      parts.push(
        `Expires=${options.expires.toUTCString()}`
      );
    }
  }

  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");

  parts.push(
    `SameSite=${sameSite[0].toUpperCase()}${sameSite.slice(1)}`
  );

  const serialized = parts.join("; ");

  if (new TextEncoder().encode(serialized).byteLength > 4096) {
    invalidCookie(name, "exceeds the 4096-byte limit");
  }

  return serialized;
}

function normalizeRedirectLocation(
  request: Request,
  location: string
): string {
  if (
    typeof location !== "string" ||
    location.length === 0 ||
    hasControlCharacters(location)
  ) {
    throw new Error(
      "TESSELANE: Redirect location must be a valid same-origin URL."
    );
  }

  const requestUrl = new URL(request.url);
  let target: URL;

  try {
    target = new URL(location, requestUrl);
  } catch {
    throw new Error(
      "TESSELANE: Redirect location must be a valid same-origin URL."
    );
  }

  if (
    target.origin !== requestUrl.origin ||
    target.username !== "" ||
    target.password !== ""
  ) {
    throw new Error(
      "TESSELANE: Cross-origin redirects are not allowed."
    );
  }

  const normalized =
    target.pathname + target.search + target.hash;

  // WHATWG URL normalization can leave "//host" in the path for inputs
  // such as "/.//host". Browsers would read that Location value as a
  // protocol-relative URL, so keep it anchored to the current origin.
  return normalized.startsWith("//")
    ? `/.${normalized}`
    : normalized;
}

// A route or function module may load a separate copy of this module (the
// dev module runner, or a bundle), so redirects are recognized by a shared
// brand instead of `instanceof`.
const redirectErrorBrand = Symbol.for(
  "tesselane.redirect-error"
);

export function isTesselaneRedirectError(
  error: unknown
): error is TesselaneRedirectError {
  return (
    error instanceof Error &&
    (error as { [redirectErrorBrand]?: unknown })[
      redirectErrorBrand
    ] === true &&
    typeof (error as TesselaneRedirectError).location ===
      "string"
  );
}

export class TesselaneRedirectError extends Error {
  readonly [redirectErrorBrand] = true;
  readonly location: string;
  readonly status: TesselaneRedirectStatus;

  constructor(
    location: string,
    status: TesselaneRedirectStatus
  ) {
    super("TESSELANE: Redirect response requested.");
    this.name = "TesselaneRedirectError";
    this.location = location;
    this.status = status;
  }
}

export function createResponseController(
  request: Request
): {
  response: TesselaneResponseController;
  state: TesselaneResponseState;
} {
  const state: TesselaneResponseState = {
    headers: new Headers(),
    cookies: [],
  };

  const appendCookie = (value: string) => {
    if (state.cookies.length >= 50) {
      throw new Error(
        "TESSELANE: An SSR response cannot set more than 50 cookies."
      );
    }

    state.cookies.push(value);
  };

  const cookies: TesselaneResponseCookies = {
    set(name, value, options = {}) {
      appendCookie(
        serializeCookie(
          request,
          name,
          value,
          options,
          false
        )
      );
    },
    delete(name, options = {}) {
      appendCookie(
        serializeCookie(
          request,
          name,
          "",
          options,
          true
        )
      );
    },
  };

  const response: TesselaneResponseController = {
    headers: state.headers,
    cookies,
    setStatus(status) {
      if (
        !Number.isInteger(status) ||
        status < 200 ||
        status > 599 ||
        bodylessStatuses.has(status)
      ) {
        throw new Error(
          "TESSELANE: SSR status must be an integer between " +
          "200 and 599 that permits an HTML response body."
        );
      }

      if (redirectStatuses.has(status)) {
        throw new Error(
          "TESSELANE: Use response.redirect() for redirect statuses."
        );
      }

      state.status = status;
    },
    redirect(location, status = 302) {
      if (!redirectStatuses.has(status)) {
        throw new Error(
          "TESSELANE: Redirect status must be 301, 302, 303, 307, or 308."
        );
      }

      throw new TesselaneRedirectError(
        normalizeRedirectLocation(request, location),
        status
      );
    },
  };

  return { response, state };
}

export function assertUnreservedHeaders(
  headers: Headers
): void {
  for (const name of reservedHeaders) {
    if (headers.has(name)) {
      throw new Error(
        `TESSELANE: Response header ${JSON.stringify(name)} ` +
        "is controlled by the framework."
      );
    }
  }
}

export function createControlledHeaders(
  state: TesselaneResponseState
): Headers {
  assertUnreservedHeaders(state.headers);

  const headers = new Headers(state.headers);

  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-store");
  }

  // The same URL serves HTML and, with this request header, route
  // data. Caches must keep the two representations apart.
  headers.append("vary", TESSELANE_DATA_HEADER);

  for (const cookie of state.cookies) {
    headers.append("set-cookie", cookie);
  }

  return headers;
}
