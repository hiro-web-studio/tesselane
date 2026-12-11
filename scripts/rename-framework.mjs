import {
  readFile,
  writeFile,
  readdir,
} from "node:fs/promises";

import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(
  new URL("../", import.meta.url)
);

const nextName = process.argv[2];

// npm名の基本形式を検証
const validName =
  /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

if (
  !nextName ||
  !validName.test(nextName)
) {
  throw new Error(
    "Usage: node scripts/rename-framework.mjs " +
    "@your-scope/your-package"
  );
}

const packageFile = join(
  root,
  "packages/tesselane/package.json"
);

const reactPackageFile = join(
  root,
  "packages/react/package.json"
);

async function readJson(path) {
  return JSON.parse(
    await readFile(path, "utf8")
  );
}

async function writeJson(path, data) {
  await writeFile(
    path,
    JSON.stringify(data, null, 2) + "\n",
    "utf8"
  );
}

const pkg = await readJson(packageFile);
const reactPackage = await readJson(
  reactPackageFile
);
const previousName = pkg.name;
const previousReactName = reactPackage.name;

const nextReactName = nextName.startsWith("@")
  ? `${nextName.slice(0, nextName.indexOf("/"))}/react`
  : `@${nextName}/react`;

if (
  previousName === nextName &&
  previousReactName === nextReactName
) {
  console.log("Package name is already set.");
  process.exit(0);
}

// 変更対象のソースファイルを収集
async function collect(directory) {
  const path = join(root, directory);

  let entries;

  try {
    entries = await readdir(path, {
      withFileTypes: true,
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const files = [];

  for (const entry of entries) {
    const relative = `${directory}/${entry.name}`;

    if (entry.isDirectory()) {
      files.push(...await collect(relative));
    } else if (
      /\.(ts|tsx|js|mjs|md)$/.test(entry.name)
    ) {
      files.push(relative);
    }
  }

  return files;
}

const sourceFiles = [
  ...await collect("examples/react/src"),
  ...await collect("examples/react/scripts"),
  ...await collect("packages/tesselane/src"),
  ...await collect("packages/react/src"),
  ...await collect("tests"),
  "examples/react/tesselane.config.ts",
  "packages/tesselane/README.md",
  "packages/react/README.md",
  "README.md",
];

function escapeRegex(value) {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
}

// ES Modulesのパッケージ参照を変更
function replacePackageImports(
  source,
  previousPackageName,
  nextPackageName
) {
  const importPattern = new RegExp(
    `\\b(from\\s+|import\\s*\\(\\s*|require\\s*\\(\\s*)` +
    `(["'])${escapeRegex(previousPackageName)}` +
    `(\\/[a-zA-Z0-9._~/-]+)?\\2`,
    "g"
  );

  return source.replace(
    importPattern,
    (_match, prefix, quote, suffix = "") =>
      `${prefix}${quote}${nextPackageName}${suffix}${quote}`
  );
}

let updatedFiles = 0;

for (const file of new Set(sourceFiles)) {
  const path = join(root, file);

  let source;

  try {
    source = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      continue;
    }
    throw error;
  }

  const changed = replacePackageImports(
    replacePackageImports(
      source,
      previousName,
      nextName
    ),
    previousReactName,
    nextReactName
  ).split(previousReactName).join(nextReactName);

  if (changed !== source) {
    await writeFile(path, changed, "utf8");
    updatedFiles++;
    console.log(`Updated: ${file}`);
  }
}

// 利用者側の依存パッケージ名も変更
const exampleFile = join(
  root,
  "examples/react/package.json"
);

const rootPackageFile = join(
  root,
  "package.json"
);

const example = await readJson(exampleFile);
const rootPackage = await readJson(rootPackageFile);

let foundDependency = false;

for (const field of [
  "dependencies",
  "devDependencies",
  "peerDependencies",
]) {
  const dependencies = example[field];

  if (
    dependencies &&
    Object.hasOwn(dependencies, previousName)
  ) {
    const version = dependencies[previousName];

    delete dependencies[previousName];
    dependencies[nextName] = version;

    foundDependency = true;
  }

  if (
    dependencies &&
    Object.hasOwn(dependencies, previousReactName)
  ) {
    const version = dependencies[previousReactName];

    delete dependencies[previousReactName];
    dependencies[nextReactName] = version;

    foundDependency = true;
  }
}

if (!foundDependency) {
  example.dependencies ??= {};
  example.dependencies[nextName] = pkg.version;
}

for (const manifest of [rootPackage]) {
  for (const field of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
  ]) {
    const dependencies = manifest[field];

    if (!dependencies) continue;

    for (const [previous, next] of [
      [previousName, nextName],
      [previousReactName, nextReactName],
    ]) {
      if (Object.hasOwn(dependencies, previous)) {
        dependencies[next] = dependencies[previous];
        delete dependencies[previous];
      }
    }
  }

  if (manifest.scripts) {
    for (const [name, command] of Object.entries(
      manifest.scripts
    )) {
      if (typeof command !== "string") continue;

      manifest.scripts[name] = command
        .replaceAll(
          `--filter ${previousReactName}`,
          `--filter ${nextReactName}`
        )
        .replaceAll(
          `--filter ${previousName}`,
          `--filter ${nextName}`
        );
    }
  }
}

// パッケージ自身の名前を変更
pkg.name = nextName;
reactPackage.name = nextReactName;

if (
  reactPackage.peerDependencies &&
  Object.hasOwn(
    reactPackage.peerDependencies,
    previousName
  )
) {
  reactPackage.peerDependencies[nextName] =
    reactPackage.peerDependencies[previousName];
  delete reactPackage.peerDependencies[previousName];
}

if (
  reactPackage.devDependencies &&
  Object.hasOwn(
    reactPackage.devDependencies,
    previousName
  )
) {
  reactPackage.devDependencies[nextName] =
    reactPackage.devDependencies[previousName];
  delete reactPackage.devDependencies[previousName];
}

// private、licenseなどの公開設定は変更しない
await writeJson(packageFile, pkg);
await writeJson(reactPackageFile, reactPackage);
await writeJson(exampleFile, example);
await writeJson(rootPackageFile, rootPackage);

console.log("");
console.log(`Previous: ${previousName}`);
console.log(`Current:  ${nextName}`);
console.log(`React:    ${nextReactName}`);
console.log(`Import files updated: ${updatedFiles}`);
console.log("");
console.log("Publication settings remain unchanged.");
console.log("Run npm install and all tests next.");
