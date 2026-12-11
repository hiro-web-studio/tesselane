import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import { basename, resolve } from "node:path";
import { configFilenames, resolveTesselaneConfigPath } from "../core/config.js";

import {
  getFrameworkPackageMetadata,
} from "../core/package-identity.js";

type PackageManager = "npm" | "pnpm";

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

async function readPackageJson(
  root: string
): Promise<JsonObject> {
  const file = resolve(root, "package.json");

  let content: string;

  try {
    content = await readFile(file, "utf8");
  } catch {
    throw new Error(
      "TESSELANE: package.json not found in the current directory."
    );
  }

  const parsed: unknown = JSON.parse(content);

  if (!isRecord(parsed)) {
    throw new Error("TESSELANE: Invalid package.json.");
  }

  return parsed;
}

export async function detectPackageManager(
  root: string,
  environment: NodeJS.ProcessEnv = process.env
): Promise<PackageManager> {
  const manifest = await readPackageJson(root);
  const declared = manifest.packageManager;

  if (typeof declared === "string") {
    if (declared.startsWith("pnpm@")) return "pnpm";
    if (declared.startsWith("npm@")) return "npm";
  }

  const hasPnpm = existsSync(
    resolve(root, "pnpm-lock.yaml")
  );
  const hasNpm = existsSync(
    resolve(root, "package-lock.json")
  );

  if (hasPnpm && hasNpm) {
    throw new Error(
      "TESSELANE: Both pnpm-lock.yaml and package-lock.json exist. " +
      "Remove the unused lockfile or declare packageManager."
    );
  }

  if (hasPnpm) return "pnpm";
  if (hasNpm) return "npm";

  const userAgent = environment.npm_config_user_agent ?? "";

  if (userAgent.startsWith("pnpm/")) return "pnpm";
  if (userAgent.startsWith("npm/")) return "npm";

  throw new Error(
    "TESSELANE: Cannot determine the package manager. " +
    "Add a packageManager field or create an npm/pnpm lockfile."
  );
}

function getDependencySpecifier(
  manifest: JsonObject,
  name: string
): string | undefined {
  for (const field of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
  ]) {
    const dependencies = manifest[field];

    if (
      isRecord(dependencies) &&
      typeof dependencies[name] === "string"
    ) {
      return dependencies[name];
    }
  }
}

function validateReactVersion(
  manifest: JsonObject,
  name: "react" | "react-dom"
) {
  const specifier = getDependencySpecifier(
    manifest,
    name
  );

  if (
    specifier &&
    !/(?:^|\D)19(?:\D|$)/.test(specifier)
  ) {
    throw new Error(
      `TESSELANE React requires ${name} 19. ` +
      `Current declaration: ${specifier}`
    );
  }
}

function runPackageManager(
  manager: PackageManager,
  args: string[],
  root: string
): Promise<void> {
  const executable =
    process.platform === "win32"
      ? `${manager}.cmd`
      : manager;

  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, {
      cwd: root,
      stdio: "inherit",
      shell: false,
    });

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise();
        return;
      }

      reject(
        new Error(
          signal
            ? `${manager} was terminated by ${signal}`
            : `${manager} failed with exit code ${code}`
        )
      );
    });
  });
}

function getReactPackageName(
  frameworkPackageName: string
): string {
  if (frameworkPackageName.startsWith("@")) {
    const slash = frameworkPackageName.indexOf("/");
    return `${frameworkPackageName.slice(0, slash)}/react`;
  }

  return `@${frameworkPackageName}/react`;
}

async function installReactPackages(
  root: string,
  manager: PackageManager,
  manifest: JsonObject,
  from: string | undefined
) {
  const framework = getFrameworkPackageMetadata();
  const integrationName = getReactPackageName(
    framework.name
  );

  let integrationSpecifier: string;

  if (from) {
    const archive = resolve(root, from);

    if (!existsSync(archive)) {
      throw new Error(
        `TESSELANE: React integration archive not found: ${archive}`
      );
    }

    integrationSpecifier = archive;
  } else {
    if (framework.private) {
      throw new Error(
        "TESSELANE is currently private. " +
        "Use `tesselane add react --from <local-tarball>` " +
        "during pre-release testing."
      );
    }

    integrationSpecifier =
      `${integrationName}@${framework.version}`;
  }

  validateReactVersion(manifest, "react");
  validateReactVersion(manifest, "react-dom");

  const runtimePackages = [integrationSpecifier];

  if (!getDependencySpecifier(manifest, "react")) {
    runtimePackages.push("react@^19.0.0");
  }

  if (!getDependencySpecifier(manifest, "react-dom")) {
    runtimePackages.push("react-dom@^19.0.0");
  }

  await runPackageManager(
    manager,
    manager === "pnpm"
      ? ["add", ...runtimePackages]
      : ["install", ...runtimePackages],
    root
  );

  const typeScriptVersion =
    framework.dependencies.typescript ?? "^7.0.0";

  const developmentPackages: string[] = [];

  if (!getDependencySpecifier(manifest, "@types/react")) {
    developmentPackages.push("@types/react@^19.0.0");
  }

  if (!getDependencySpecifier(manifest, "@types/react-dom")) {
    developmentPackages.push("@types/react-dom@^19.0.0");
  }

  if (!getDependencySpecifier(manifest, "typescript")) {
    developmentPackages.push(
      `typescript@${typeScriptVersion}`
    );
  }

  if (developmentPackages.length > 0) {
    await runPackageManager(
      manager,
      manager === "pnpm"
        ? ["add", "--save-dev", ...developmentPackages]
        : ["install", "--save-dev", ...developmentPackages],
      root
    );
  }
}

async function writeNewFile(
  file: string,
  content: string
): Promise<boolean> {
  try {
    await writeFile(file, content, {
      encoding: "utf8",
      flag: "wx",
    });
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "EEXIST"
    ) {
      return false;
    }

    throw error;
  }
}

async function updateScripts(root: string) {
  const manifest = await readPackageJson(root);
  const scripts = isRecord(manifest.scripts)
    ? { ...manifest.scripts }
    : {};

  const tesselaneScripts = {
    dev: "tesselane dev",
    build: "tesselane build",
    preview: "tesselane preview",
    check: "tesselane check",
  };

  for (const [name, command] of Object.entries(
    tesselaneScripts
  )) {
    scripts[name] ??= command;
  }

  manifest.scripts = scripts;

  await writeFile(
    resolve(root, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8"
  );
}

export interface AddReactOptions {
  root?: string;
  from?: string;
  install?: boolean;
  packageManager?: PackageManager;
  environment?: NodeJS.ProcessEnv;
}

export async function addReactIntegration(
  options: AddReactOptions = {}
) {
  const root = resolve(options.root ?? process.cwd());
  const configFile = resolveTesselaneConfigPath(root) ?? resolve(root, configFilenames[0]);
  const manifest = await readPackageJson(root);
  const integrationPackageName = getReactPackageName(
    getFrameworkPackageMetadata().name
  );
  const manager =
    options.packageManager ??
    await detectPackageManager(
      root,
      options.environment
    );

  if (options.install !== false) {
    await installReactPackages(
      root,
      manager,
      manifest,
      options.from
    );
  }

  await updateScripts(root);

  const configCreated = await writeNewFile(
    configFile,
    `import { defineTesselaneConfig } from "tesselane/config";\n` +
    `import react from ${JSON.stringify(
      integrationPackageName
    )};\n\n` +
    `export default defineTesselaneConfig({\n` +
    `  integrations: [react()],\n` +
    `});\n`
  );

  if (!configCreated) {
    const config = await readFile(configFile, "utf8");

    if (!config.includes(integrationPackageName)) {
      console.warn(
        `TESSELANE: ${basename(configFile)} was preserved. ` +
        `Add the ${integrationPackageName} import and ` +
        "`integrations: [react()]` manually."
      );
    }
  }

  const tsconfigFile = resolve(root, "tsconfig.json");
  const tsconfigCreated = await writeNewFile(
    tsconfigFile,
    JSON.stringify(
      {
        extends:
          `${integrationPackageName}/tsconfigs/react`,
        include: ["src", basename(configFile)],
      },
      null,
      2
    ) + "\n"
  );

  if (!tsconfigCreated) {
    const tsconfig = await readFile(
      tsconfigFile,
      "utf8"
    );

    const reactConfig =
      `${integrationPackageName}/tsconfigs/react`;

    if (!tsconfig.includes(reactConfig)) {
      console.warn(
        "TESSELANE: tsconfig.json was preserved. " +
        `Extend \`${reactConfig}\` manually if needed.`
      );
    }
  }

  const routesDir = resolve(root, "src", "routes");
  await mkdir(routesDir, { recursive: true });

  await writeNewFile(
    resolve(routesDir, "__root.tsx"),
    `import type { ReactNode } from "react";\n\n` +
    `export default function RootLayout({ children }: { children: ReactNode }) {\n` +
    `  return <main>{children}</main>;\n` +
    `}\n`
  );

  await writeNewFile(
    resolve(routesDir, "index.tsx"),
    `export default function Home() {\n` +
    `  return <h1>Hello TESSELANE!</h1>;\n` +
    `}\n`
  );

  console.log(
    `TESSELANE: React integration configured with ${manager}.`
  );
}
