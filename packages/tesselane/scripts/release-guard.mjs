import { readFile, readdir, stat } from "node:fs/promises";
import { resolve, relative, sep, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(
  fileURLToPath(
    new URL("../", import.meta.url)
  )
);

const publishMode = process.argv.includes("--publish");

const pkg = JSON.parse(
  await readFile(
    join(packageRoot, "package.json"),
    "utf8"
  )
);

const errors = [];
const pending = [];

// ---------------------------------------------
// ファイル存在確認
// ---------------------------------------------

async function isFile(pathname) {
  const fullPath = resolve(packageRoot, pathname);

  if (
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

// ---------------------------------------------
// 配布対象の安全確認
// ---------------------------------------------

async function scanDirectory(directory) {
  const entries = await readdir(directory, {
    withFileTypes: true,
  });

  for (const entry of entries) {
    const fullPath = join(directory, entry.name);

    if (entry.isDirectory()) {
      await scanDirectory(fullPath);
      continue;
    }

    const relativePath = relative(
      packageRoot,
      fullPath
    ).replace(/\\/g, "/");

    if (
      /(^|\/)(\.env(?:\..*)?|id_rsa|credentials\.json)$/i
        .test(relativePath) ||
      /\.(pem|p12|pfx)$/i.test(relativePath)
    ) {
      errors.push(
        `Potentially sensitive file: ${relativePath}`
      );
    }
  }
}

// ---------------------------------------------
// 1. npmパッケージの基本設定
// ---------------------------------------------

if (pkg.type !== "module") {
  errors.push("Package type must be module");
}

if (!pkg.bin?.tesselane) {
  errors.push("TESSELANE CLI entry is missing");
}

if (
  !pkg.files?.includes("dist") ||
  !pkg.files?.includes("tsconfigs") ||
  !pkg.files?.includes("README.md") ||
  !pkg.files?.includes("scripts")
) {
  errors.push("Package files configuration is incomplete");
}

if (!pkg.dependencies?.vite) {
  errors.push("Vite dependency is missing");
}

if (!pkg.dependencies?.typescript) {
  errors.push("TypeScript dependency is missing");
}

for (const dependency of [
  "react",
  "react-dom",
  "@vitejs/plugin-react",
  "@tesselane/react",
]) {
  if (
    pkg.dependencies?.[dependency] ||
    pkg.peerDependencies?.[dependency]
  ) {
    errors.push(
      `UI dependency must not be in TESSELANE core: ${dependency}`
    );
  }
}

// ---------------------------------------------
// 2. 配布に必要なファイル
// ---------------------------------------------

const requiredFiles = [
  "README.md",
  "scripts/release-guard.mjs",
  "dist/index.js",
  "dist/index.d.ts",
  "dist/dom/index.js",
  "dist/dom/index.d.ts",
  "dist/cli/index.js",
  "dist/config/index.js",
  "dist/build/index.js",
  "dist/integration.js",
  "dist/router.js",
  "tsconfigs/base.json",
  "tsconfigs/strict.json",
];

for (const file of requiredFiles) {
  if (!(await isFile(file))) {
    errors.push(`Required file missing: ${file}`);
  }
}

// ---------------------------------------------
// 3. exportsの参照先を検査
// ---------------------------------------------

for (const [key, entry] of Object.entries(
  pkg.exports ?? {}
)) {
  const paths =
    typeof entry === "string"
      ? [entry]
      : [
          entry?.types,
          entry?.import,
        ].filter(Boolean);

  for (const pathname of paths) {
    if (!(await isFile(pathname))) {
      errors.push(
        `Invalid export ${key}: ${pathname}`
      );
    }
  }
}

// ---------------------------------------------
// 4. 機密ファイル名の検査
// ---------------------------------------------

try {
  await scanDirectory(
    join(packageRoot, "dist")
  );
} catch {
  errors.push("Cannot inspect dist directory");
}

// ---------------------------------------------
// 5. 正式公開に必要な設定
// ---------------------------------------------

if (pkg.name !== "tesselane") {
  errors.push("Core npm package name must be tesselane");
}

if (pkg.private === true) {
  pending.push("Set private to false");
}

if (
  !pkg.license ||
  pkg.license === "UNLICENSED"
) {
  pending.push("Choose a distribution license");
}

const hasLicenseFile =
  (await isFile("LICENSE")) ||
  (await isFile("LICENSE.md"));

if (!hasLicenseFile) {
  pending.push("Add a LICENSE file");
}

if (pkg.publishConfig?.access !== "public") {
  pending.push("Set publishConfig.access to public");
}

// ---------------------------------------------
// 6. 公開時は未決定事項を許可しない
// ---------------------------------------------

if (publishMode && pending.length > 0) {
  errors.push(
    ...pending.map(
      (item) => `Publication blocked: ${item}`
    )
  );
}

// ---------------------------------------------
// 7. 結果を表示
// ---------------------------------------------

console.log("");
console.log("TESSELANE Release Guard");
console.log("--------------------");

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

  if (publishMode) {
    console.log("Release guard: PASSED");
  } else {
    console.log(
      "Pre-release check: PASSED"
    );
    console.log(
      "No package has been published."
    );
  }
}
