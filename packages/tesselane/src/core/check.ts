import { loadViteAssetSettings } from "./vite-assets.js";
import { existsSync } from "node:fs";
import {
  readFile,
  readdir,
  realpath,
  stat,
} from "node:fs/promises";

import {
  join,
  relative,
  resolve,
  sep,
} from "node:path";

// ---------------------------------------------
// dist内のHTMLファイルを検索
// ---------------------------------------------

async function findHtmlFiles(
  directory: string
): Promise<string[]> {
  const entries = await readdir(directory, {
    withFileTypes: true,
  });

  const results = await Promise.all(
    entries.map(async (entry) => {
      const file = join(directory, entry.name);

      if (entry.isDirectory()) {
        return findHtmlFiles(file);
      }

      if (
        entry.isFile() &&
        entry.name === "index.html"
      ) {
        return [file];
      }

      return [];
    })
  );

  return results.flat().sort();
}

// ---------------------------------------------
// 生成HTMLのファイルパスをURLへ変換
// ---------------------------------------------

function toPathname(
  outDir: string,
  file: string
): string {
  const parts = relative(outDir, file)
    .split(sep)
    .slice(0, -1);

  if (parts.length === 0) {
    return "/";
  }

  return (
    "/" +
    parts.map(encodeURIComponent).join("/")
  );
}

// ---------------------------------------------
// HTML属性を取得
// ---------------------------------------------

function getAttribute(
  tag: string,
  name: string
): string | undefined {
  const pattern = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    "i"
  );

  const match = tag.match(pattern);

  return match?.[1] ?? match?.[2];
}

// ---------------------------------------------
// JavaScript・CSS参照先を抽出
// ---------------------------------------------

function getAssetReferences(
  html: string
): string[] {
  const tags = html.match(
    /<(?:script|link)\b[^>]*>/gi
  ) ?? [];

  const references: string[] = [];

  for (const tag of tags) {
    if (/^<script\b/i.test(tag)) {
      const src = getAttribute(tag, "src");

      if (src) {
        references.push(src);
      }

      continue;
    }

    const rel = getAttribute(tag, "rel") ?? "";

    if (
      /(?:^|\s)(stylesheet|modulepreload|icon|apple-touch-icon)(?:\s|$)/i
        .test(rel)
    ) {
      const href = getAttribute(tag, "href");

      if (href) {
        references.push(href);
      }
    }
  }

  return references;
}

// ---------------------------------------------
// SSGルート一覧を取得
// ---------------------------------------------

function getStaticPaths(
  html: string,
  file: string,
  documents = false
): string[] {
  const match = documents
    ? html.match(/<script\s+id=["']tesselane-document-routes["'][^>]*>([\s\S]*?)<\/script>/i)
    : html.match(/<script\s+id=["']tesselane-static-paths["'][^>]*>([\s\S]*?)<\/script>/i);

  if (!match) {
    if (documents) return [];
    throw new Error(
      `Static route manifest not found:\n${file}`
    );
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(match[1]);
  } catch {
    throw new Error(
      `Invalid static route JSON:\n${file}`
    );
  }

  if (documents) {
    parsed = typeof parsed === "object" && parsed !== null && "paths" in parsed
      ? parsed.paths
      : undefined;
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (item) => typeof item === "string"
    )
  ) {
    throw new Error(
      `Invalid static route manifest:\n${file}`
    );
  }

  const paths = parsed as string[];

  if (new Set(paths).size !== paths.length) {
    throw new Error(
      `Duplicate static routes:\n${file}`
    );
  }

  return [...paths].sort();
}

// ---------------------------------------------
// HTML構造の検証
// ---------------------------------------------

function validateHtml(
  html: string,
  file: string,
  assetBase: string,
  staticDocument = false
): void {
  if (!/<!doctype html>/i.test(html)) {
    throw new Error(
      `HTML doctype missing:\n${file}`
    );
  }

  if (
    !/<div\s+id=["']root["'][^>]*>/i.test(html)
  ) {
    throw new Error(
      `React root missing:\n${file}`
    );
  }

  const hydrated = html.includes('data-tsl-ssg="true"');
  if (staticDocument && (hydrated ||
    /<script\s+id=["']tesselane-(?:static-paths|document-routes|loader-data)["']/i.test(html))) {
    throw new Error(`Hydration data found on a static document:\n${file}`);
  }
  if (!staticDocument && !hydrated) {
    throw new Error(
      `Hydration marker missing:\n${file}`
    );
  }

  const islandManifest = html.match(
    /<script\s+id=["']tesselane-islands["'][^>]*>([\s\S]*?)<\/script>/i
  );
  const entries = (html.match(/<script\b[^>]*>/gi) ?? []).filter(tag =>
    /\sdata-tsl-islands-entry(?=[\s=>])/i.test(tag));
  const roots = [...html.matchAll(/<div\b[^>]*\sdata-tsl-island=["']([^"']+)["'][^>]*>/gi)];
  const ids = roots.map(match => match[1]);
  const islandDocument = /<html\b[^>]*\sdata-tsl-islands-document(?=[\s=>])/i.test(html);
  if (!islandDocument && !islandManifest && entries.length === 0 && ids.length === 0) return;
  if (!staticDocument || !islandDocument || !islandManifest || entries.length !== 1 ||
    getAttribute(entries[0], "type") !== "module" || !getAttribute(entries[0], "src")?.startsWith(assetBase + "assets/")) {
    throw new Error(`Invalid island client entry or manifest:\n${file}`);
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(islandManifest[1]);
  } catch (cause) {
    throw new Error(`Invalid island manifest:\n${file}`, { cause });
  }
  if (!Array.isArray(manifest) || ids.length === 0 || new Set(ids).size !== ids.length ||
    manifest.length !== ids.length || manifest.some((island, index) =>
      !island || island.id !== ids[index] || typeof island.source !== "string" ||
      (island.boundary !== undefined && (island.boundary !== "cmp-ui" ||
        !getAttribute(roots[index][0], "class")?.split(/\s+/).includes("cmp-ui"))) ||
      !/^\/src\/islands\/(?:[\w-]+\/)*[\w-]+\.tsx$/.test(island.source) ||
      !island.props || typeof island.props !== "object" || Array.isArray(island.props))) {
    throw new Error(`Invalid island manifest or duplicate island identifier:\n${file}`);
  }
}

// ---------------------------------------------
// 本番アセットの存在検証
// ---------------------------------------------

async function validateAssets(
  html: string,
  pathname: string,
  outDir: string,
  realOutDir: string,
  assetBase: string,
  staticDocument = false
): Promise<number> {
  const references = getAssetReferences(html);

  let localAssets = 0;
  let javascriptFiles = 0;

  const baseUrl = new URL(
    pathname.endsWith("/")
      ? pathname
      : pathname + "/",
    "https://tesselane.local"
  );

  const assetUrl = new URL(assetBase, baseUrl);
  const assetPrefix = assetUrl.pathname;
  for (const reference of references) {
    const url = new URL(reference, baseUrl);

    // 外部CDNなどは対象外
    if (url.origin !== baseUrl.origin && (url.origin !== assetUrl.origin || !url.pathname.startsWith(assetPrefix))) {
      continue;
    }

    // ローカルの参照先ファイルを検証
    const relativePath = decodeURIComponent(
      url.pathname.startsWith(assetPrefix) ? url.pathname.slice(assetPrefix.length) : url.pathname
    ).replace(/^\/+/, "");

    const assetFile = resolve(
      outDir,
      relativePath
    );

    // distの外側にアクセスしない
    if (
      !assetFile.startsWith(outDir + sep)
    ) {
      throw new Error(
        `Unsafe asset path: ${reference}`
      );
    }

    let realAssetFile: string;

    try {
      realAssetFile = await realpath(assetFile);
    } catch {
      throw new Error(
        `Asset not found:\n` +
        `Page: ${pathname}\n` +
        `Reference: ${reference}`
      );
    }

    if (
      !realAssetFile.startsWith(realOutDir + sep)
    ) {
      throw new Error(
        `Unsafe asset path: ${reference}`
      );
    }

    const info = await stat(realAssetFile);

    if (!info.isFile()) {
      throw new Error(
        `Asset is not a file: ${reference}`
      );
    }

    localAssets++;

    if (url.pathname.endsWith(".js")) {
      javascriptFiles++;
    }
  }

  if (!staticDocument && javascriptFiles === 0) {
    throw new Error(
      `Production JavaScript missing: ${pathname}`
    );
  }

  return localAssets;
}

// ---------------------------------------------
// TESSELANE Production Check
// ---------------------------------------------

export async function checkStaticSite() {
  const root = process.cwd();
  const outDir = resolve(root, "dist");
  const { base } = await loadViteAssetSettings(root, "build");

  console.log(
    "TESSELANE: Checking production build..."
  );

  let htmlFiles: string[];

  try {
    htmlFiles = await findHtmlFiles(outDir);
  } catch {
    throw new Error(
      "TESSELANE: dist directory not found.\n" +
      "Run `tesselane build` first."
    );
  }

  if (
    htmlFiles.length === 0 &&
    !existsSync(
      join(outDir, "server", "entry.mjs")
    )
  ) {
    throw new Error(
      "TESSELANE: No generated HTML pages found."
    );
  }

  const realOutDir = await realpath(outDir);

  const pages = await Promise.all(htmlFiles.map(async (file) => {
    const html = await readFile(file, "utf8");
    return {
      file,
      pathname: toPathname(outDir, file),
      html,
      staticDocument: /<html\b[^>]*\sdata-tsl-static-document(?=[\s=>])/i.test(html),
    };
  }));
  const generatedPaths = pages.map(page => page.pathname);
  const hydratedPaths = pages.filter(page => !page.staticDocument).map(page => page.pathname).sort();
  const documentPaths = pages.filter(page => page.staticDocument).map(page => page.pathname).sort();

  if (
    new Set(generatedPaths).size !==
    generatedPaths.length
  ) {
    throw new Error(
      "TESSELANE: Duplicate output URLs found."
    );
  }

  // 404も検証対象
  const notFoundFile = join(
    outDir,
    "404.html"
  );

  let notFoundHtml: string;

  try {
    const realNotFoundFile = await realpath(
      notFoundFile
    );

    if (
      !realNotFoundFile.startsWith(realOutDir + sep)
    ) {
      throw new Error(
        "TESSELANE: Unsafe 404 output path."
      );
    }

    notFoundHtml = await readFile(
      realNotFoundFile,
      "utf8"
    );
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "TESSELANE: Unsafe 404 output path."
    ) {
      throw error;
    }

    throw new Error(
      "TESSELANE: 404.html not found."
    );
  }

  let totalAssets = 0;

  // 通常ページを検証
  for (const { file, pathname, html, staticDocument } of pages) {
    validateHtml(html, file, base, staticDocument);

    if (
      !staticDocument &&
      (JSON.stringify(getStaticPaths(html, file)) !== JSON.stringify(hydratedPaths) ||
        JSON.stringify(getStaticPaths(html, file, true)) !== JSON.stringify(documentPaths))
    ) {
      throw new Error(
        `Static route manifest mismatch:\n${file}`
      );
    }

    totalAssets += await validateAssets(
      html,
      pathname,
      outDir,
      realOutDir,
      base,
      staticDocument
    );

    console.log(`OK HTML   ${pathname}`);
  }

  // 404ページを検証
  validateHtml(
    notFoundHtml,
    notFoundFile,
    base
  );

  if (
    JSON.stringify(getStaticPaths(notFoundHtml, notFoundFile)) !== JSON.stringify(hydratedPaths) ||
    JSON.stringify(getStaticPaths(notFoundHtml, notFoundFile, true)) !== JSON.stringify(documentPaths)
  ) {
    throw new Error(
      "404.html static route manifest mismatch."
    );
  }

  totalAssets += await validateAssets(
    notFoundHtml,
    "/404.html",
    outDir,
    realOutDir,
    base
  );

  console.log("OK HTML   /404.html");

  // 結果表示
  console.log("");
  console.log(
    `Pages checked: ${htmlFiles.length}`
  );
  console.log(
    `Asset references checked: ${totalAssets}`
  );
  console.log("Custom 404: OK");
  console.log(
    "TESSELANE: All production checks passed!"
  );
}
