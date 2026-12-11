import type {
  TesselaneResponseController,
} from "./response.js";

export interface TesselaneLoaderContext {
  request: Request;
  url: URL;
  params: Readonly<Record<string, string>>;
  signal: AbortSignal;
  response: TesselaneResponseController;
}

export type TesselaneServerLoader<TData = unknown> = (
  context: TesselaneLoaderContext
) => TData | Promise<TData>;

export type TesselaneSerializableData =
  | null
  | boolean
  | number
  | string
  | readonly TesselaneSerializableData[]
  | {
      readonly [key: string]: TesselaneSerializableData;
    };

export function defineLoader<
  TData extends TesselaneSerializableData,
>(
  loader: TesselaneServerLoader<TData>
): TesselaneServerLoader<TData> {
  return loader;
}

const forbiddenKeys = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function invalidLoaderData(
  path: string,
  message: string
): never {
  throw new Error(
    `TESSELANE: Loader data at ${path} ${message}. ` +
    "Return only JSON-compatible plain objects, arrays, " +
    "strings, finite numbers, booleans, and null."
  );
}

function validateLoaderData(
  value: unknown,
  path: string,
  seen: Set<object>,
  depth: number
): void {
  if (depth > 100) {
    invalidLoaderData(path, "exceeds the maximum depth of 100");
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      invalidLoaderData(path, "must be a finite number");
    }

    return;
  }

  if (typeof value !== "object") {
    invalidLoaderData(
      path,
      `has unsupported type ${describeValue(value)}`
    );
  }

  if (seen.has(value)) {
    invalidLoaderData(path, "contains a circular reference");
  }

  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const keys = Reflect.ownKeys(value);

      for (const key of keys) {
        if (
          key === "length" ||
          (typeof key === "string" && /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < value.length)
        ) {
          continue;
        }

        invalidLoaderData(
          path,
          "contains a non-index array property"
        );
      }

      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor) {
          invalidLoaderData(
            `${path}[${index}]`,
            "is a sparse array entry"
          );
        }
        if (!descriptor.enumerable || !("value" in descriptor)) {
          invalidLoaderData(`${path}[${index}]`, "must be an enumerable data property");
        }

        validateLoaderData(
          descriptor.value,
          `${path}[${index}]`,
          seen,
          depth + 1
        );
      }

      return;
    }

    const prototype = Object.getPrototypeOf(value);

    if (
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      invalidLoaderData(
        path,
        "must be a plain object"
      );
    }

    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") {
        invalidLoaderData(
          path,
          "contains a symbol property"
        );
      }

      if (forbiddenKeys.has(key)) {
        invalidLoaderData(
          `${path}.${key}`,
          "uses a reserved property name"
        );
      }

      const descriptor = Object.getOwnPropertyDescriptor(
        value,
        key
      );

      if (
        !descriptor?.enumerable ||
        !("value" in descriptor)
      ) {
        invalidLoaderData(
          `${path}.${key}`,
          "must be an enumerable data property"
        );
      }

      validateLoaderData(
        descriptor.value,
        `${path}.${key}`,
        seen,
        depth + 1
      );
    }
  } finally {
    seen.delete(value);
  }
}

/**
 * Throws unless `value` is plain JSON-compatible data (objects, arrays,
 * strings, finite numbers, booleans, null) without reserved keys. Shared by
 * Loader data and Server Function input/output.
 */
export function assertSerializableData(
  value: unknown,
  path = "data"
): void {
  validateLoaderData(value, path, new Set(), 0);
}

export function serializeLoaderData(
  route: string,
  data: unknown
): string {
  validateLoaderData(data, "data", new Set(), 0);

  const serialized = JSON.stringify({
    route,
    data,
  });

  const bytes = new TextEncoder()
    .encode(serialized).byteLength;

  if (bytes > 1024 * 1024) {
    throw new Error(
      "TESSELANE: Serialized Loader data exceeds the 1 MiB limit."
    );
  }

  return serialized
    .replace(/</g, "\\u003c")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export class TesselaneRequestAbortedError extends Error {
  constructor() {
    super("TESSELANE: Request aborted while running the Loader.");
    this.name = "TesselaneRequestAbortedError";
  }
}

export async function runLoader<TData>(
  loader: TesselaneServerLoader<TData>,
  context: TesselaneLoaderContext
): Promise<TData> {
  if (context.signal.aborted) {
    throw new TesselaneRequestAbortedError();
  }

  return new Promise<TData>((resolve, reject) => {
    const abort = () => {
      reject(new TesselaneRequestAbortedError());
    };

    context.signal.addEventListener(
      "abort",
      abort,
      { once: true }
    );

    Promise.resolve()
      .then(() => loader(context))
      .then(resolve, reject)
      .finally(() => {
        context.signal.removeEventListener(
          "abort",
          abort
        );
      });
  });
}
