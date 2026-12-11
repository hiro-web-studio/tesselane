import {
  TESSELANE_FUNCTION_HEADER,
  TESSELANE_FUNCTION_VERSION,
} from "../router/functions.js";

import {
  isTesselaneHttpError,
  TesselaneHttpError,
  readJsonBody,
} from "./api.js";

import type {
  TesselaneApiConfig,
  TesselaneApiContext,
  TesselaneApiRouteLoader,
} from "./api.js";

import { assertSerializableData } from "./data.js";

import {
  createResponseController,
  isTesselaneRedirectError,
} from "./response.js";

/** What a server function receives besides its input. */
export type TesselaneServerFunctionContext = Pick<
  TesselaneApiContext,
  "request" | "url" | "signal" | "response"
>;

interface StandardSchemaResult<TOutput> {
  value?: TOutput;
  issues?: readonly unknown[];
}

/** The part of Standard Schema (Zod, Valibot, ArkType, ...) TESSELANE uses. */
export interface TesselaneStandardSchema<TOutput = unknown> {
  readonly "~standard": {
    validate(
      value: unknown
    ):
      | StandardSchemaResult<TOutput>
      | Promise<StandardSchemaResult<TOutput>>;
  };
}

export type TesselaneInputValidator<TInput> =
  | ((value: unknown) => TInput | Promise<TInput>)
  | TesselaneStandardSchema<TInput>;

export type TesselaneServerFunctionHandler<TInput, TOutput> = (
  input: TInput,
  context: TesselaneServerFunctionContext
) => TOutput | Promise<TOutput>;

export interface TesselaneServerFunctionDefinition<
  TInput,
  TOutput,
> {
  /**
   * Validates the untrusted input. Without it the declared `TInput` type is
   * NOT enforced at runtime. Throw (or return issues) to reject with 400.
   */
  input?: TesselaneInputValidator<TInput>;
  handler: TesselaneServerFunctionHandler<TInput, TOutput>;
}

/**
 * The callable seen by components. On the client this is a stub that calls
 * the server; on the server a direct call runs the function without a
 * request (see `runServerFunction` to pass one).
 */
export type TesselaneServerFunction<
  TInput = undefined,
  TOutput = unknown,
> = [TInput] extends [undefined]
  ? (input?: undefined) => Promise<TOutput>
  : undefined extends TInput
    ? (input?: TInput) => Promise<TOutput>
    : (input: TInput) => Promise<TOutput>;

export type TesselaneServerFunctionInput<T> =
  T extends (input: infer TInput) => Promise<unknown>
    ? TInput
    : never;

export type TesselaneServerFunctionOutput<T> =
  T extends (...args: never[]) => Promise<infer TOutput>
    ? TOutput
    : never;

const functionBrand = Symbol.for("tesselane.server-function");

interface ServerFunctionInternals {
  handler: TesselaneServerFunctionHandler<unknown, unknown>;
  input?: TesselaneInputValidator<unknown>;
}

type BrandedFunction = {
  [functionBrand]?: ServerFunctionInternals;
};

function getServerFunction(
  value: unknown
): ServerFunctionInternals | undefined {
  if (typeof value !== "function") return;

  const internals = (value as BrandedFunction)[functionBrand];

  return internals && typeof internals.handler === "function"
    ? internals
    : undefined;
}

const invalidInput = () =>
  new TesselaneHttpError(400, "Invalid input.");

async function validateInput(
  internals: ServerFunctionInternals,
  input: unknown
): Promise<unknown> {
  const validator = internals.input;

  if (validator === undefined) return input;

  try {
    if (typeof validator === "function") {
      return await validator(input);
    }

    const result = await validator["~standard"].validate(
      input
    );

    if (result.issues !== undefined) {
      throw invalidInput();
    }

    return result.value;
  } catch (error) {
    // Only an explicit TesselaneHttpError may expose its own message.
    if (isTesselaneHttpError(error)) throw error;

    throw invalidInput();
  }
}

/**
 * Defines a server function. Export it from a `*.fn.ts` module with
 * `export const name = defineServerFunction(...)`; that is what makes it
 * callable from the browser.
 *
 * Every function is a public HTTP endpoint. Its id is not a secret and not
 * authorization: check the caller inside the function.
 */
export function defineServerFunction<
  TInput = undefined,
  TOutput = unknown,
>(
  definition:
    | TesselaneServerFunctionHandler<TInput, TOutput>
    | TesselaneServerFunctionDefinition<TInput, TOutput>
): TesselaneServerFunction<TInput, Awaited<TOutput>> {
  const internals: ServerFunctionInternals =
    typeof definition === "function"
      ? {
          handler: definition as TesselaneServerFunctionHandler<
            unknown,
            unknown
          >,
        }
      : {
          handler: definition.handler as TesselaneServerFunctionHandler<
            unknown,
            unknown
          >,
          input: definition.input as
            | TesselaneInputValidator<unknown>
            | undefined,
        };

  if (typeof internals.handler !== "function") {
    throw new TypeError(
      "TESSELANE: defineServerFunction() requires a handler function."
    );
  }

  const direct = async (input?: unknown) => {
    // A direct call has no request: cookies and headers are absent, so a
    // function that authorizes from the request fails closed.
    const request = new Request("http://tesselane.invalid/");
    const control = createResponseController(request);

    return internals.handler(
      await validateInput(internals, input),
      {
        request,
        url: new URL(request.url),
        signal: new AbortController().signal,
        response: {
          headers: control.response.headers,
          cookies: control.response.cookies,
          redirect: control.response.redirect,
        },
      }
    );
  };

  Object.defineProperty(direct, functionBrand, {
    value: internals,
  });

  return direct as unknown as TesselaneServerFunction<
    TInput,
    Awaited<TOutput>
  >;
}

/**
 * Runs a server function on the server with the caller's context, so the
 * function sees the same request (cookies, headers) and its cookies and
 * redirects reach the same response. Use it from Loaders and API Routes.
 */
export async function runServerFunction<
  TInput,
  TOutput,
>(
  serverFunction: TesselaneServerFunction<TInput, TOutput>,
  input: TInput,
  context: TesselaneServerFunctionContext
): Promise<TOutput> {
  const internals = getServerFunction(serverFunction);

  if (!internals) {
    throw new TypeError(
      "TESSELANE: runServerFunction() requires a function created " +
      "with defineServerFunction()."
    );
  }

  return (await internals.handler(
    await validateInput(internals, input),
    context
  )) as TOutput;
}

export type TesselaneServerFunctionModuleLoader = () => Promise<
  Record<string, unknown>
>;

export const serverFunctionRouteKey =
  "./routes/_tesselane/fn/[id].api.ts";

const exportNamePattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

/**
 * The HTTP side: a virtual API Route at `/_tesselane/fn/[id]`. Because it is
 * an API Route, method handling, the Origin check, the body size limit, and
 * generic error responses are the same code that protects API Routes.
 */
export function createServerFunctionRoutes(
  modules: Record<string, TesselaneServerFunctionModuleLoader>
): Record<string, TesselaneApiRouteLoader> {
  const config: TesselaneApiConfig = {
    maxBodySize: 1024 * 1024,
    originCheck: true,
  };

  const post = async ({
    request,
    url,
    params,
    signal,
    response,
  }: TesselaneApiContext): Promise<Response> => {
    if (request.headers.get(TESSELANE_FUNCTION_HEADER) !== "1") {
      throw new TesselaneHttpError(
        400,
        "Missing server function header."
      );
    }

    // Only ids that name a registered module export are resolved, and
    // every miss looks the same.
    const id = params.id ?? "";
    const separator = id.lastIndexOf("#");
    const moduleId = separator === -1
      ? ""
      : id.slice(0, separator);
    const exportName = separator === -1
      ? ""
      : id.slice(separator + 1);
    const notFound = () =>
      new TesselaneHttpError(404, "Server function not found.");

    if (
      !exportNamePattern.test(exportName) ||
      !Object.hasOwn(modules, moduleId)
    ) {
      throw notFound();
    }

    const moduleExports = await modules[moduleId]();
    const internals = Object.hasOwn(moduleExports, exportName)
      ? getServerFunction(moduleExports[exportName])
      : undefined;

    if (!internals) throw notFound();

    const body = await readJsonBody(request);

    if (
      !isRecord(body) ||
      Object.keys(body).some((key) => key !== "input")
    ) {
      throw new TesselaneHttpError(400, "Invalid request body.");
    }

    // An omitted input arrives as `undefined`.
    if (body.input !== undefined) {
      try {
        assertSerializableData(body.input, "input");
      } catch {
        throw invalidInput();
      }
    }

    try {
      const result = await internals.handler(
        await validateInput(internals, body.input),
        { request, url, signal, response }
      );

      // A function without a result returns `undefined`.
      if (result !== undefined) {
        try {
          assertSerializableData(result, "result");
        } catch (error) {
          throw new Error(
            "TESSELANE: A server function returned data that is not " +
            "JSON-compatible. " +
            (error instanceof Error ? error.message : ""),
            { cause: error }
          );
        }
      }

      return Response.json({
        tesselane: TESSELANE_FUNCTION_VERSION,
        kind: "ok",
        hasData: result !== undefined,
        ...(result !== undefined ? { data: result } : {}),
      });
    } catch (error) {
      // fetch() cannot read a 3xx Location, so a redirect travels in the
      // JSON body. Cookies set before it are kept by the router.
      if (isTesselaneRedirectError(error)) {
        return Response.json({
          tesselane: TESSELANE_FUNCTION_VERSION,
          kind: "redirect",
          location: error.location,
          status: error.status,
        });
      }

      throw error;
    }
  };

  return {
    [serverFunctionRouteKey]: async () => ({
      POST: post,
      config,
    }),
  };
}
