import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(
  fileURLToPath(new URL("../", import.meta.url))
);

const publishMode = process.argv.includes("--publish");
const pkg = JSON.parse(
  await readFile(
    resolve(packageRoot, "package.json"),
    "utf8"
  )
);

const errors = [];
const pending = [];

async function isFile(pathname) {
  const fullPath = resolve(packageRoot, pathname);

  if (
    fullPath === packageRoot ||
    !fullPath.startsWith(packageRoot + sep)
  ) {
    return false;
  }

  try {
    return (await stat(fullPath)).isFile();
  } catch {
    return false;
  }
}

if (pkg.name !== "@tesselane/react") {
  errors.push("React Integration package name must be @tesselane/react");
}

if (pkg.private === true) {
  pending.push("Set private to false");
}

if (pkg.publishConfig?.access !== "public") {
  pending.push("Set publishConfig.access to public");
}

if (!pkg.dependencies?.["@vitejs/plugin-react"]) {
  errors.push("React Vite plugin dependency is missing");
}

for (const dependency of [
  "tesselane",
  "react",
  "react-dom",
  "vite",
]) {
  if (!pkg.peerDependencies?.[dependency]) {
    errors.push(`Peer dependency is missing: ${dependency}`);
  }
}

const requiredFiles = [
  "README.md",
  "LICENSE",
  "scripts/release-guard.mjs",
  "dist/index.js",
  "dist/index.d.ts",
  "dist/dom/index.js",
  "dist/dom/index.d.ts",
  "dist/runtime-entry.js",
  "dist/render/server.js",
  "types/client.d.ts",
  "tsconfigs/react.json",
];

for (const file of requiredFiles) {
  if (!(await isFile(file))) {
    errors.push(`Required file missing: ${file}`);
  }
}

for (const [key, entry] of Object.entries(
  pkg.exports ?? {}
)) {
  const paths =
    typeof entry === "string"
      ? [entry]
      : Object.values(entry).filter(
          (value) => typeof value === "string"
        );

  for (const pathname of paths) {
    if (!(await isFile(pathname))) {
      errors.push(`Invalid export ${key}: ${pathname}`);
    }
  }
}

if (publishMode && pending.length > 0) {
  errors.push(
    ...pending.map(
      (item) => `Publication blocked: ${item}`
    )
  );
}

console.log("");
console.log("TESSELANE React Release Guard");
console.log("--------------------------");
console.log(`Package: ${pkg.name}`);
console.log(`Version: ${pkg.version}`);
console.log(`Mode: ${publishMode ? "publish" : "check"}`);

if (pending.length > 0 && !publishMode) {
  console.log("\nPending release decisions:");

  for (const item of pending) {
    console.log(`  - ${item}`);
  }
}

if (errors.length > 0) {
  console.error("\nFAILED:");

  for (const error of errors) {
    console.error(`  - ${error}`);
  }

  process.exitCode = 1;
} else {
  console.log("\nPackage structure: OK");
  console.log("No package has been published.");
}
