import {
  existsSync,
  readdirSync,
} from "node:fs";

import { readdir } from "node:fs/promises";
import { join } from "node:path";

import {
  apiRouteExtensions,
  getRouteSignature,
} from "./matcher.js";

const apiRoutePattern = /\.api\.[cm]?[jt]s$/;
const nonPageRoutePattern =
  /\.(?:server|api)\.[cm]?[jt]sx?$/;

export function isApiRouteFile(file: string): boolean {
  return apiRoutePattern.test(file);
}

function matchesExtension(
  file: string,
  extensions: readonly string[]
): boolean {
  return extensions.some(
    (extension) => file.endsWith(extension)
  );
}

export function getRouteExtension(
  file: string,
  extensions: readonly string[]
): string | undefined {
  return [...extensions]
    .sort((a, b) => b.length - a.length)
    .find((extension) => file.endsWith(extension));
}

export function stripRouteExtension(
  file: string,
  extensions: readonly string[]
): string {
  const extension = getRouteExtension(
    file,
    extensions
  );

  if (!extension) {
    throw new Error(
      `TESSELANE: Unsupported route file: ${file}`
    );
  }

  return file.slice(0, -extension.length);
}

export function isPageRouteFile(
  file: string
): boolean {
  return !file
    .split("/")
    .some((segment) => segment.startsWith("__"));
}

export async function findRouteFiles(
  directory: string,
  extensions: readonly string[],
  prefix = ""
): Promise<string[]> {
  if (!existsSync(directory)) {
    return [];
  }

  const entries = await readdir(directory, {
    withFileTypes: true,
  });

  const groups = await Promise.all(
    entries.map(async (entry) => {
      const file = prefix
        ? `${prefix}/${entry.name}`
        : entry.name;

      if (entry.isDirectory()) {
        return findRouteFiles(
          join(directory, entry.name),
          extensions,
          file
        );
      }

      return entry.isFile() &&
        matchesExtension(file, extensions) &&
        !nonPageRoutePattern.test(file)
        ? [file]
        : [];
    })
  );

  return groups.flat().sort();
}

export function findRouteFilesSync(
  directory: string,
  extensions: readonly string[],
  prefix = ""
): string[] {
  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory, {
    withFileTypes: true,
  })
    .flatMap((entry) => {
      const file = prefix
        ? `${prefix}/${entry.name}`
        : entry.name;

      if (entry.isDirectory()) {
        return findRouteFilesSync(
          join(directory, entry.name),
          extensions,
          file
        );
      }

      return entry.isFile() &&
        matchesExtension(file, extensions) &&
        !nonPageRoutePattern.test(file)
        ? [file]
        : [];
    })
    .sort();
}

/**
 * Finds `*.api.ts` API Route files below the routes directory. Files and
 * directories whose name starts with `__` are reserved and ignored.
 */
export function findApiRouteFilesSync(
  directory: string,
  prefix = ""
): string[] {
  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const file = prefix
        ? `${prefix}/${entry.name}`
        : entry.name;

      if (entry.name.startsWith("__")) return [];

      if (entry.isDirectory()) {
        return findApiRouteFilesSync(
          join(directory, entry.name),
          file
        );
      }

      return entry.isFile() && isApiRouteFile(file)
        ? [file]
        : [];
    })
    .sort();
}

/**
 * Rejects API Routes that share a URL with another API Route or a page.
 * Overlapping but different patterns (`/a/new` and `/a/[id]`) are allowed;
 * the more specific route wins at request time.
 */
export function assertNoRouteConflicts(
  pageFiles: readonly string[],
  apiFiles: readonly string[],
  pageExtensions: readonly string[]
): void {
  const owners = new Map<string, string[]>();

  const add = (
    signature: string,
    label: string
  ) => {
    owners.set(signature, [
      ...(owners.get(signature) ?? []),
      label,
    ]);
  };

  for (const file of apiFiles) {
    const signature = getRouteSignature(
      `./routes/${file}`,
      apiRouteExtensions
    );

    if (signature === null) {
      throw new Error(
        `TESSELANE: Invalid API route file name: src/routes/${file}\n` +
        "Use plain segments or [param] segments."
      );
    }

    add(signature, `src/routes/${file} (API)`);
  }

  if (apiFiles.length === 0) return;

  for (const file of pageFiles) {
    const signature = getRouteSignature(
      `./routes/${file}`,
      pageExtensions
    );

    if (signature !== null) {
      add(signature, `src/routes/${file} (page)`);
    }
  }

  for (const [signature, labels] of owners) {
    if (
      labels.length > 1 &&
      labels.some((label) => label.endsWith("(API)"))
    ) {
      throw new Error(
        `TESSELANE: Route conflict for ${signature}:\n` +
        labels.map((label) => `  ${label}`).join("\n") +
        "\nGive each URL a single owner."
      );
    }
  }
}

const serverFunctionPattern = /\.fn\.[cm]?[jt]s$/;

export function isServerFunctionFile(file: string): boolean {
  return serverFunctionPattern.test(file);
}

/**
 * The id of a server function module: its path below `src`, without the
 * `.fn.<ext>` suffix and always with `/` separators. Client stubs and the
 * server registry both derive ids with this function.
 */
export function getServerFunctionModuleId(
  relativeFile: string
): string {
  return relativeFile
    .replace(/\\/g, "/")
    .replace(serverFunctionPattern, "");
}

/**
 * Finds `*.fn.ts` server function modules below `src` (not only in routes).
 * Paths are relative to `src`. Dependencies and dot directories are skipped.
 */
export function findServerFunctionFilesSync(
  directory: string,
  prefix = ""
): string[] {
  if (!existsSync(directory)) {
    return [];
  }

  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const file = prefix
        ? `${prefix}/${entry.name}`
        : entry.name;

      if (
        entry.name === "node_modules" ||
        entry.name.startsWith(".")
      ) {
        return [];
      }

      if (entry.isDirectory()) {
        return findServerFunctionFilesSync(
          join(directory, entry.name),
          file
        );
      }

      return entry.isFile() && isServerFunctionFile(file)
        ? [file]
        : [];
    })
    .sort();
}

/**
 * Rejects server function modules that would share an id, for example
 * `a.fn.ts` and `a.fn.js`.
 */
export function assertUniqueServerFunctionModules(
  files: readonly string[]
): void {
  const seen = new Map<string, string>();

  for (const file of files) {
    const id = getServerFunctionModuleId(file);
    const previous = seen.get(id);

    if (previous) {
      throw new Error(
        `TESSELANE: Server function module conflict for "${id}":\n` +
        `  src/${previous}\n  src/${file}\n` +
        "Keep a single *.fn.* file per module."
      );
    }

    seen.set(id, file);
  }
}

/**
 * `/_tesselane/*` belongs to the framework. Pages and API Routes may not
 * use it.
 */
export function assertNoReservedRoutes(
  pageFiles: readonly string[],
  apiFiles: readonly string[],
  pageExtensions: readonly string[]
): void {
  const reserved = (signature: string | null) =>
    signature !== null &&
    (signature === "/_tesselane" ||
      signature.startsWith("/_tesselane/"));

  for (const file of pageFiles) {
    if (
      reserved(
        getRouteSignature(`./routes/${file}`, pageExtensions)
      )
    ) {
      throw new Error(
        `TESSELANE: src/routes/${file} uses the reserved /_tesselane URL space.`
      );
    }
  }

  for (const file of apiFiles) {
    if (
      reserved(
        getRouteSignature(
          `./routes/${file}`,
          apiRouteExtensions
        )
      )
    ) {
      throw new Error(
        `TESSELANE: src/routes/${file} uses the reserved /_tesselane URL space.`
      );
    }
  }
}
