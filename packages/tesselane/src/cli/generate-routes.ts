import {
  mkdir,
  open,
  readdir,
  rm,
} from "node:fs/promises";
import { resolve } from "node:path";

import { loadTesselaneConfig } from "../core/config.js";
import {
  resolveIntegration,
} from "../integrations/index.js";

const routeNamePattern =
  /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;

const reservedWindowsName =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function validateRouteNames(
  routeNames: readonly string[]
): void {
  if (routeNames.length === 0) {
    throw new Error(
      "TESSELANE: Usage: tesselane generate routes <route...>"
    );
  }

  const received = new Set<string>();

  for (const routeName of routeNames) {
    if (
      routeName.length > 200 ||
      !routeNamePattern.test(routeName) ||
      reservedWindowsName.test(routeName)
    ) {
      throw new Error(
        `TESSELANE: Invalid route name "${routeName}". ` +
        "Use one lowercase file segment containing letters, " +
        "numbers, hyphens, or underscores."
      );
    }

    if (received.has(routeName)) {
      throw new Error(
        `TESSELANE: Duplicate route name "${routeName}".`
      );
    }

    received.add(routeName);
  }
}

function toPascalCase(routeName: string): string {
  return routeName
    .split(/[-_]/)
    .map(
      (part) =>
        part.charAt(0).toUpperCase() +
        part.slice(1)
    )
    .join("");
}

async function readRouteDirectory(
  routesDir: string
): Promise<string[]> {
  try {
    return await readdir(routesDir);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return [];
    }

    throw error;
  }
}

export interface GenerateRoutesOptions {
  root?: string;
}

export async function generateRoutes(
  routeNames: readonly string[],
  options: GenerateRoutesOptions = {}
): Promise<string[]> {
  validateRouteNames(routeNames);

  const root = resolve(options.root ?? process.cwd());
  const config = await loadTesselaneConfig(root);
  const integration = resolveIntegration(
    config.integrations
  );
  const generateRouteFile =
    integration.generateRouteFile;

  if (!generateRouteFile) {
    throw new Error(
      `TESSELANE: The ${integration.name} integration ` +
      "does not support route generation."
    );
  }

  const routesDir = resolve(root, "src", "routes");
  const plans = routeNames.map((routeName) => {
    const generated = generateRouteFile({
      routeName,
      componentName: toPascalCase(routeName),
    });

    if (
      !generated ||
      !/^\.[a-z0-9]+$/i.test(generated.extension) ||
      typeof generated.content !== "string" ||
      generated.content.length === 0
    ) {
      throw new Error(
        `TESSELANE: The ${integration.name} integration ` +
        "returned an invalid route file."
      );
    }

    const filename =
      `${routeName}${generated.extension}`;

    return {
      filename,
      file: resolve(routesDir, filename),
      content: generated.content,
    };
  });

  const existing = new Set(
    (await readRouteDirectory(routesDir))
      .map((filename) => filename.toLowerCase())
  );

  for (const plan of plans) {
    if (existing.has(plan.filename.toLowerCase())) {
      throw new Error(
        `TESSELANE: Route file already exists: ` +
        `src/routes/${plan.filename}`
      );
    }
  }

  await mkdir(routesDir, { recursive: true });

  const reserved: {
    file: string;
    handle: Awaited<ReturnType<typeof open>>;
  }[] = [];

  try {
    for (const plan of plans) {
      reserved.push({
        file: plan.file,
        handle: await open(plan.file, "wx"),
      });
    }

    for (let index = 0; index < reserved.length; index++) {
      await reserved[index].handle.writeFile(
        plans[index].content,
        "utf8"
      );
    }

    await Promise.all(
      reserved.map(({ handle }) => handle.close())
    );
  } catch (error) {
    await Promise.allSettled(
      reserved.map(({ handle }) => handle.close())
    );
    await Promise.allSettled(
      reserved.map(({ file }) =>
        rm(file, { force: true })
      )
    );

    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "EEXIST"
    ) {
      throw new Error(
        "TESSELANE: A route file was created while generation was in progress. " +
        "No route files were generated."
      );
    }

    throw error;
  }

  const generatedFiles = plans.map(
    (plan) => `src/routes/${plan.filename}`
  );

  for (const file of generatedFiles) {
    console.log(`Generated: ${file}`);
  }

  console.log(
    `TESSELANE: ${generatedFiles.length} route file` +
    `${generatedFiles.length === 1 ? "" : "s"} generated.`
  );

  return generatedFiles;
}
