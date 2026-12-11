import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

import {
  open,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";

import { basename, join } from "node:path";

import {
  build,
  createServer,
  isRunnableDevEnvironment,
} from "vite";

import type { Plugin } from "vite";

import {
  createHtmlTemplate,
  injectTesselaneServerRoutes,
  injectDocumentRoutes,
  renderTesselaneDocument,
} from "../core/html.js";

import type {
  TesselaneResolvedMetadata,
  TesselaneSiteConfig,
} from "../metadata.js";

import {
  getFrameworkPackageName,
} from "../core/package-identity.js";

import {
  loadTesselaneConfig,
} from "../core/config.js";
import type { TesselaneCssConfig } from "../config/index.js";
import { loadViteAssetSettings } from "../core/vite-assets.js";
import type { ViteAssetSettings } from "../core/vite-assets.js";
import { createMediaAssets } from "../core/media-assets.js";
import type { MediaAssets } from "../core/media-assets.js";
import { resolveResponsiveSettings } from "../core/css/responsive.js";
import { createTesselanePlugins } from "../core/vite-css.js";
import { createTesselaneDomPlugin } from "../core/vite-dom.js";
import { documentBuildStyles, getDocumentHydration, getStaticDocumentStyles, keepStaticDocumentCssModules, loadStaticDocument, prepareDocumentIslands } from "../core/static-document.js";
import type { TesselaneServerLoader } from "../server/data.js";
import { createCssContext } from "../core/css.js";

import {
  resolveIntegration,
} from "../integrations/index.js";

import type {
  TesselaneIntegration,
  TesselaneRouteModule,
  TesselaneRouteModules,
} from "../integrations/index.js";

import {
  assertNoReservedRoutes,
  assertNoRouteConflicts,
  assertUniqueServerFunctionModules,
  findApiRouteFilesSync,
  findRouteFiles,
  findServerFunctionFilesSync,
  getRouteExtension,
  getServerFunctionModuleId,
  isPageRouteFile,
  stripRouteExtension,
} from "../router/files.js";

import {
  writeSeoFiles,
} from "./seo-files.js";

// ---------------------------------------------
// 型定義
// ---------------------------------------------

type StaticParams = Record<string, string>;

interface PageModule extends TesselaneRouteModule {
  generateStaticParams?: unknown;
}

interface ServerRouteModule {
  hydration?: unknown;
  render?: unknown;
  load?: unknown;
  generateStaticParams?: () =>
    | StaticParams[]
    | Promise<StaticParams[]>;
}

interface RenderTarget {
  pathname: string;
  source: string;
  params: StaticParams;
}

function getServerRouteFile(
  file: string,
  integration: TesselaneIntegration
): string {
  const extension = getRouteExtension(
    file,
    integration.routeExtensions
  );

  if (!extension) {
    throw new Error(
      `TESSELANE: Unsupported route file: ${file}`
    );
  }

  return file.slice(0, -extension.length) +
    integration.serverRouteExtension;
}

// ---------------------------------------------
// 動的パラメータ名の取得
// ---------------------------------------------

function getDynamicKeys(
  file: string,
  extensions: readonly string[]
): string[] {
  const segments = stripRouteExtension(
    file,
    extensions
  )
    .split("/");

  const keys: string[] = [];

  for (const segment of segments) {
    if (
      !segment.includes("[") &&
      !segment.includes("]")
    ) {
      continue;
    }

    const match = segment.match(
      /^\[([a-zA-Z0-9_-]+)\]$/
    );

    if (!match) {
      throw new Error(
        `Unsupported dynamic route: ${file}`
      );
    }

    if (keys.includes(match[1])) {
      throw new Error(
        `Duplicate route parameter: ${match[1]}`
      );
    }

    keys.push(match[1]);
  }

  return keys;
}

// ---------------------------------------------
// パラメータ値の検証
// ---------------------------------------------

function validateParam(
  key: string,
  value: unknown
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\") ||
    [...value].some(
      (character) => character.charCodeAt(0) <= 0x1f
    )
  ) {
    throw new Error(
      `Invalid static parameter: ${key}`
    );
  }
}

// ---------------------------------------------
// ファイル名・パラメータからURLを生成
// ---------------------------------------------

function toPathname(
  file: string,
  extensions: readonly string[],
  params: StaticParams = {}
): string {
  const segments = stripRouteExtension(
    file,
    extensions
  )
    .split("/");

  if (segments.at(-1) === "index") {
    segments.pop();
  }

  const result = segments.map(
    (segment) => {
      const dynamic = segment.match(
        /^\[([a-zA-Z0-9_-]+)\]$/
      );

      if (!dynamic) {
        return encodeURIComponent(segment);
      }

      const key = dynamic[1];
      const value = params[key];

      validateParam(key, value);

      return encodeURIComponent(value);
    }
  );

  return "/" + result.join("/");
}

// ---------------------------------------------
// 安全な出力先ディレクトリ
// ---------------------------------------------

function toOutputSegments(
  pathname: string
): string[] {
  return pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      const decoded =
        decodeURIComponent(segment);

      if (
        decoded === "." ||
        decoded === ".." ||
        decoded.includes("/") ||
        decoded.includes("\\") ||
        decoded.includes("\0")
      ) {
        throw new Error(
          `Unsafe output path: ${pathname}`
        );
      }

      return decoded;
    });
}

// ---------------------------------------------
// Viteクライアントビルド
// ---------------------------------------------

async function buildClient(
  root: string,
  outDir: string,
  integration: TesselaneIntegration,
  site: TesselaneSiteConfig | undefined,
  css: TesselaneCssConfig | undefined,
  cssContext: ReturnType<typeof createCssContext>,
  assets: ViteAssetSettings,
  media: MediaAssets,
  documentRouteFiles: readonly string[],
  documents: ReadonlyMap<string, { styles: readonly string[]; entry?: string }>
): Promise<Map<string, string>> {
  const entryFile = join(
    root,
    "index.html"
  );

  let created = false;
  const documentEntries = new Map<string, string>();
  const templates = new Map<string, string>();

  try {
    let handle: Awaited<ReturnType<typeof open>>;

    try {
      handle = await open(
        entryFile,
        "wx"
      );

      created = true;
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        throw new Error(
          "TESSELANE: index.html already exists.\n" +
          "Remove or rename the user-managed " +
          "index.html before building."
        );
      }

      throw error;
    }

    try {
      await handle.writeFile(
        createHtmlTemplate(),
        "utf8"
      );
    } finally {
      await handle.close();
    }

    console.log(
      "TESSELANE: Internal HTML entry created."
    );

    for (const [key, { styles, entry }] of documents) {
      const hash = createHash("sha256").update(key).digest("hex").slice(0, 20);
      const name = `tesselane-document-${hash}.html`;
      if (assets.publicDir && existsSync(join(assets.publicDir, name))) {
        throw new Error(`TESSELANE: public/${name} conflicts with an internal build template.`);
      }
      const candidate = join(root, name);
      const handle = await open(candidate, "wx");
      documentEntries.set(key, candidate);
      try {
        await handle.writeFile(createHtmlTemplate(true, documentBuildStyles(styles, hash), entry ? { id: entry } : undefined), "utf8");
      } finally {
        await handle.close();
      }
    }

    await build({
      configFile: false,
      root,
      base: assets.base,
      publicDir: assets.publicDir,

      plugins: [
        ...createTesselanePlugins(root, css, cssContext, { media }),
        ...(documentEntries.size ? [keepStaticDocumentCssModules()] : []),
        ...integration.createVitePlugins({ root, target: "client", site, documentRouteFiles }),
      ],

      build: {
        outDir,
        emptyOutDir: true,
        ...(documentEntries.size ? { rollupOptions: { input: [entryFile, ...documentEntries.values()] } } : {}),
      },
    });
    for (const [key, entry] of documentEntries) {
      const output = join(outDir, basename(entry));
      templates.set(key, await readFile(output, "utf8"));
      await rm(output);
    }
    return templates;
  } finally {
    await Promise.all([...documentEntries.values()].map(entry => rm(entry, { force: true })));
    if (created) {
      await rm(entryFile, {
        force: true,
      });

      console.log(
        "TESSELANE: Temporary HTML entry removed."
      );
    }
  }
}

function serializeForModule(value: unknown): string {
  const serialized = JSON.stringify(value);

  if (serialized === undefined) {
    return "undefined";
  }

  return serialized.replace(
    /</g,
    "\\u003c"
  );
}

async function buildServerBundle({
  root,
  outDir,
  integration,
  site,
  template,
  staticPaths,
  serverRouteFiles,
  apiRouteFiles,
  serverFunctionFiles,
  specialFiles,
  port,
  cssContext,
  media,
  mediaBreakpoint,
  assetPrefix,
}: {
  root: string;
  outDir: string;
  integration: TesselaneIntegration;
  site: TesselaneSiteConfig | undefined;
  template: string;
  staticPaths: string[];
  serverRouteFiles: string[];
  apiRouteFiles: string[];
  serverFunctionFiles: string[];
  specialFiles: string[];
  port: number | undefined;
  cssContext: ReturnType<typeof createCssContext>;
  media: MediaAssets;
  mediaBreakpoint: string;
  assetPrefix: string;
}): Promise<void> {
  const runtimeEntry =
    integration.serverRuntimeEntry;

  if (!runtimeEntry) {
    throw new Error(
      `TESSELANE: The ${integration.name} Integration ` +
      "does not provide a server runtime."
    );
  }

  const virtualId =
    "virtual:tesselane-server-entry";
  const resolvedId = "\0" + virtualId;

  const specialImports = specialFiles
    .map(
      (file, index) =>
        `import * as special${index} from ${JSON.stringify(
          `/src/routes/${file}`
        )};`
    )
    .join("\n");

  const specialEntries = specialFiles
    .map(
      (file, index) =>
        `${JSON.stringify(`./routes/${file}`)}: special${index}`
    )
    .join(",\n");

  const routeEntries = serverRouteFiles
    .map(
      (file) =>
        `${JSON.stringify(`./routes/${file}`)}: ` +
        `() => import(${JSON.stringify(`/src/routes/${file}`)})`
    )
    .join(",\n");

  const serverModuleEntries = serverRouteFiles
    .map((file) => {
      const serverFile = getServerRouteFile(
        file,
        integration
      );

      return `${JSON.stringify(`./routes/${file}`)}: ` +
        `() => import(${JSON.stringify(`/src/routes/${serverFile}`)})`;
    })
    .join(",\n");

  const apiEntries = apiRouteFiles
    .map(
      (file) =>
        `${JSON.stringify(`./routes/${file}`)}: ` +
        `() => import(${JSON.stringify(`/src/routes/${file}`)})`
    )
    .join(",\n");

  const serverFunctionEntries = serverFunctionFiles
    .map(
      (file) =>
        `${JSON.stringify(getServerFunctionModuleId(file))}: ` +
        `() => import(${JSON.stringify(`/src/${file}`)})`
    )
    .join(",\n");

  const rootFile = specialFiles.find(
    (file) => stripRouteExtension(
      file,
      integration.routeExtensions
    ) === "__root"
  );

  const notFoundFile = specialFiles.find(
    (file) => stripRouteExtension(
      file,
      integration.routeExtensions
    ) === "__not-found"
  );

  const errorFile = specialFiles.find(
    (file) => stripRouteExtension(
      file,
      integration.routeExtensions
    ) === "__error"
  );

  const source = `
    import { fileURLToPath } from "node:url";
    import { startNodeServer } from "tesselane/adapter/node";
    import { createRequestHandler } from "tesselane/server";
    import { createServerRenderer } from ${JSON.stringify(runtimeEntry)};

    ${specialImports}

    const specialModules = {
      ${specialEntries}
    };

    const routes = {
      ${routeEntries}
    };

    const serverModules = {
      ${serverModuleEntries}
    };

    const apiRoutes = {
      ${apiEntries}
    };

    const serverFunctions = {
      ${serverFunctionEntries}
    };

    export const handler = createRequestHandler({
      routes,
      serverModules,
      apiRoutes,
      serverFunctions,
      routeExtensions: ${serializeForModule(integration.routeExtensions)},
      renderer: createServerRenderer(),
      template: ${serializeForModule(template)},
      staticPaths: ${serializeForModule(staticPaths)},
      rootModule: ${rootFile ? `specialModules[${JSON.stringify(`./routes/${rootFile}`)}]` : "undefined"},
      notFoundModule: ${notFoundFile ? `specialModules[${JSON.stringify(`./routes/${notFoundFile}`)}]` : "undefined"},
      errorModule: ${errorFile ? `specialModules[${JSON.stringify(`./routes/${errorFile}`)}]` : "undefined"},
      site: ${serializeForModule(site)},
    });

    export function start() {
      return startNodeServer({
        handler,
        root: fileURLToPath(new URL("../", import.meta.url)),
        host: "localhost",
        assetBase: ${serializeForModule(assetPrefix)},
        port: ${serializeForModule(port ?? 3000)},
      });
    }
  `;

  const entryPlugin: Plugin = {
    name: "tesselane:server-entry",

    resolveId(id) {
      if (id === virtualId) return resolvedId;
    },

    load(id) {
      if (id === resolvedId) return source;
    },
  };

  const serverOutDir = join(outDir, "server");

  await build({
    configFile: false,
    root,
    mode: "production",
    publicDir: false,
    plugins: [
      createTesselaneDomPlugin(root, {
        media, mediaBreakpoint: () => mediaBreakpoint,
        resolver: () => cssContext.resolve,
        layout: () => cssContext.layout,
      }),
      ...integration.createVitePlugins({
        root,
        target: "server",
        site,
      }),
      entryPlugin,
    ],
    build: {
      ssr: true,
      outDir: serverOutDir,
      emptyOutDir: true,
      rollupOptions: {
        input: virtualId,
        output: {
          entryFileNames: "entry.mjs",
          chunkFileNames:
            "chunks/[name]-[hash].mjs",
        },
      },
    },
  });

  await writeFile(
    join(serverOutDir, "manifest.json"),
    JSON.stringify(
      {
        version: 1,
        entry: "entry.mjs",
        routes: serverRouteFiles,
        apiRoutes: apiRouteFiles,
        functions: serverFunctionFiles.map(
          getServerFunctionModuleId
        ),
        staticPaths,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  console.log(
    `TESSELANE: ${serverRouteFiles.length} SSR route` +
    `${serverRouteFiles.length === 1 ? "" : "s"} bundled.`
  );

  if (apiRouteFiles.length > 0) {
    console.log(
      `TESSELANE: ${apiRouteFiles.length} API route` +
      `${apiRouteFiles.length === 1 ? "" : "s"} bundled.`
    );
  }

  if (serverFunctionFiles.length > 0) {
    console.log(
      `TESSELANE: ${serverFunctionFiles.length} server function ` +
      `module${serverFunctionFiles.length === 1 ? "" : "s"} bundled.`
    );
  }
}

// ---------------------------------------------
// TESSELANE SSG Build
// ---------------------------------------------

export async function buildStaticSite() {
  const root = process.cwd();

  const routesDir = join(
    root,
    "src",
    "routes"
  );

  const outDir = join(
    root,
    "dist"
  );

  const packageName =
    getFrameworkPackageName();

  const config = await loadTesselaneConfig(
    root,
    {
      command: "build",
      mode: "production",
    }
  );

  const integration = resolveIntegration(
    config.integrations
  );
  const cssContext = createCssContext(config.css);
  const assets = await loadViteAssetSettings(root, "build");
  const media = createMediaAssets(assets.publicDir, assets.base);
  const mediaBreakpoint = resolveResponsiveSettings(config.css?.responsive).pc;

  // A failed build must never leave an older site looking current.
  await rm(outDir, {
    recursive: true,
    force: true,
  });

  console.log(
    "TESSELANE: Starting production build..."
  );

  const files = await findRouteFiles(
    routesDir,
    integration.routeExtensions
  );

  const pageFiles = files.filter(
    isPageRouteFile
  );

  if (pageFiles.length === 0) {
    throw new Error("No routes found");
  }

  const apiRouteFiles = findApiRouteFilesSync(routesDir);

  assertNoRouteConflicts(
    pageFiles,
    apiRouteFiles,
    integration.routeExtensions
  );
  assertNoReservedRoutes(
    pageFiles,
    apiRouteFiles,
    integration.routeExtensions
  );

  const serverFunctionFiles = findServerFunctionFilesSync(
    join(root, "src")
  );

  assertUniqueServerFunctionModules(serverFunctionFiles);

  // -------------------------------------------
  // 1. Vite SSR環境
  // -------------------------------------------

  const vite = await createServer({
    configFile: false,
    root,
    mode: "production",
    publicDir: assets.publicDir,

    plugins: [
      createTesselaneDomPlugin(root, {
        media, mediaBreakpoint: () => mediaBreakpoint,
        resolver: () => cssContext.resolve,
        layout: () => cssContext.layout,
      }),
      ...integration.createVitePlugins({
        root,
        target: "server",
        site: config.site,
      }),
    ],

    ssr: {
      external: [
        packageName,
        integration.packageName,
      ],
    },

    server: {
      middlewareMode: true,
    },

    appType: "custom",
  });

  const documentRoutes = new Map<string, {
    loader?: TesselaneServerLoader;
    styles: readonly string[];
    hydration: "none" | "islands";
  }>();
  const documents = new Map<string, { styles: readonly string[]; entry?: string }>();
  const rendered: {
    pathname: string;
    documentTemplateKey?: string;
    islandManifest?: string;
    html: string;
    metadata?: TesselaneResolvedMetadata;
  }[] = [];

  const serverRouteFiles: string[] = [];
  let specialFiles: string[] = [];

  let notFoundHtml = "";
  let notFoundMetadata:
    | TesselaneResolvedMetadata
    | undefined;

  try {
    const environment =
      vite.environments.ssr;

    if (
      !isRunnableDevEnvironment(
        environment
      )
    ) {
      throw new Error(
        "TESSELANE SSR environment is not runnable"
      );
    }

    const modules: TesselaneRouteModules = {};

    // -----------------------------------------
    // 2. Integrationのページを読み込む
    // -----------------------------------------

    specialFiles = files.filter(
      (file) => {
        const name = stripRouteExtension(
          file,
          integration.routeExtensions
        );

        return (
          !name.includes("/") &&
          integration.specialRouteNames.includes(name)
        );
      }
    );
    const layouts = specialFiles.filter(file =>
      stripRouteExtension(file, integration.routeExtensions) === "__root");

    for (const file of [
      ...specialFiles,
      ...pageFiles,
    ]) {
      const loaded =
        (await environment.runner.import(
          `/src/routes/${file}`
        )) as PageModule;

      // 古い形式を禁止する
      if (loaded.generateStaticParams !== undefined) {
        throw new Error(
          "TESSELANE: generateStaticParams() " +
          "must not be exported from a route component.\n" +
          `File: ${file}\n` +
          "Move it to the corresponding " +
          ".server.ts file."
        );
      }

      modules[`./routes/${file}`] = {
        default: loaded.default,
        metadata: loaded.metadata,
        generateMetadata:
          loaded.generateMetadata,
      };

    }

    // -----------------------------------------
    // 3. 静的URLの収集
    // -----------------------------------------

    const targets: RenderTarget[] = [];

    const registered = new Map<
      string,
      string
    >();

    function addTarget(
      pathname: string,
      source: string,
      params: StaticParams = {}
    ) {
      const previous =
        registered.get(pathname);

      if (previous) {
        throw new Error(
          `Duplicate static path: ${pathname}\n` +
          `${previous} and ${source}`
        );
      }

      registered.set(pathname, source);

      targets.push({
        pathname,
        source,
        params,
      });
    }

    for (const file of pageFiles) {
      const serverFile = getServerRouteFile(
        file,
        integration
      );

      const serverPath = join(
        routesDir,
        serverFile
      );

      const serverModule = existsSync(serverPath)
        ? (await environment.runner.import(
            `/src/routes/${serverFile}`
          )) as ServerRouteModule
        : undefined;

      const renderMode =
        serverModule?.render ?? "static";

      if (
        renderMode !== "static" &&
        renderMode !== "server"
      ) {
        throw new Error(
          "TESSELANE: render must be \"static\" or \"server\".\n" +
          `File: ${serverFile}`
        );
      }

      const hydration = getDocumentHydration(serverModule?.hydration, renderMode, serverFile, integration);

      if (renderMode === "server") {
        if (
          serverModule?.load !== undefined &&
          typeof serverModule.load !== "function"
        ) {
          throw new Error(
            "TESSELANE: load must be a function when provided.\n" +
            `File: ${serverFile}`
          );
        }

        if (
          serverModule?.generateStaticParams !== undefined
        ) {
          throw new Error(
            "TESSELANE: generateStaticParams() cannot be used " +
            "with render = \"server\".\n" +
            `File: ${serverFile}`
          );
        }

        serverRouteFiles.push(file);
        continue;
      }

      if (hydration) {
        if (serverModule?.load !== undefined && typeof serverModule.load !== "function") {
          throw new Error(`TESSELANE: load must be a function when provided.\nFile: ${serverFile}`);
        }
        documentRoutes.set(file, {
          loader: serverModule?.load as TesselaneServerLoader | undefined,
          styles: await getStaticDocumentStyles(vite, [...layouts, file]),
          hydration,
        });
      } else if (serverModule?.load !== undefined) {
        throw new Error(
          "TESSELANE: load() is only supported with " +
          "render = \"server\".\n" +
          `File: ${serverFile}`
        );
      }

      const keys = getDynamicKeys(
        file,
        integration.routeExtensions
      );

      // ---------------------------------------
      // 固定ページ
      // ---------------------------------------

      if (keys.length === 0) {
        addTarget(
          toPathname(
            file,
            integration.routeExtensions
          ),
          file
        );

        continue;
      }

      // ---------------------------------------
      // 動的ページのサーバー専用ファイル
      // ---------------------------------------

      if (!serverModule) {
        throw new Error(
          "TESSELANE: Server route file not found.\n" +
          `Expected: src/routes/${serverFile}`
        );
      }

      const generate =
        serverModule.generateStaticParams;

      if (typeof generate !== "function") {
        throw new Error(
          "TESSELANE: generateStaticParams() " +
          "is required in the server file.\n" +
          `File: ${serverFile}`
        );
      }

      const paramList = await generate();

      if (!Array.isArray(paramList)) {
        throw new Error(
          "TESSELANE: generateStaticParams() " +
          "must return an array.\n" +
          `File: ${serverFile}`
        );
      }

      for (const params of paramList) {
        if (
          params === null ||
          typeof params !== "object" ||
          Array.isArray(params)
        ) {
          throw new Error(
            `Invalid parameter object: ${serverFile}`
          );
        }

        const receivedKeys =
          Object.keys(params);

        if (
          receivedKeys.length !== keys.length ||
          receivedKeys.some(
            (key) => !keys.includes(key)
          )
        ) {
          throw new Error(
            `Invalid parameter keys: ${serverFile}`
          );
        }

        for (const key of keys) {
          validateParam(
            key,
            params[key]
          );
        }

        addTarget(
          toPathname(
            file,
            integration.routeExtensions,
            params
          ),
          file,
          params
        );
      }
    }

    // -----------------------------------------
    // 4. Integrationで静的HTMLを生成
    // -----------------------------------------

    for (const target of targets) {
      const document = documentRoutes.get(target.source);
      const loader = document?.loader;
      const data = loader
        ? await loadStaticDocument(loader, target.pathname, target.params, config.site?.url)
        : undefined;
      const result = integration.renderRouteToString(
        modules,
        target.pathname,
        {
          site: config.site,
          islands: document?.hydration === "islands",
          ...data,
        }
      );

      if (result.status !== 200) {
        throw new Error(
          `Failed to render: ${target.pathname}`
        );
      }

      const islands = await prepareDocumentIslands(root, result, integration, async source => {
        const module = await environment.moduleGraph.getModuleByUrl(source);
        return module?.id ? environment.runner.evaluatedModules.getModuleById(module.id)?.exports : undefined;
      });
      const documentTemplateKey = document && JSON.stringify([document.styles, islands?.entry]);
      if (documentTemplateKey !== undefined && document) {
        documents.set(documentTemplateKey, { styles: document.styles, entry: islands?.entry });
      }
      rendered.push({
        pathname: target.pathname,
        documentTemplateKey,
        islandManifest: islands?.manifest,
        html: result.html,
        metadata: result.metadata,
      });
    }

    // -----------------------------------------
    // 5. カスタム404 HTML
    // -----------------------------------------

    const notFound = integration.renderRouteToString(
      modules,
      "/404",
      {
        forceNotFound: true,
        site: config.site,
      }
    );

    notFoundHtml = notFound.html;
    notFoundMetadata = notFound.metadata;
  } finally {
    await vite.close();
  }

  // -------------------------------------------
  // 6. クライアントJavaScript・CSS生成
  // -------------------------------------------

  const documentTemplates = await buildClient(
    root,
    outDir,
    integration,
    config.site,
    config.css,
    cssContext,
    assets, media,
    [...documentRoutes.keys()],
    documents
  );

  // -------------------------------------------
  // 7. 本番HTMLテンプレート
  // -------------------------------------------

  let template = await readFile(
    join(outDir, "index.html"),
    "utf8"
  );

  const staticPaths = rendered.filter(page => page.documentTemplateKey === undefined).map(page => page.pathname).sort();
  const documentPaths = rendered.filter(page => page.documentTemplateKey !== undefined).map(page => page.pathname).sort();
  if (documentPaths.length) template = injectDocumentRoutes(template, { paths: documentPaths });

  // -------------------------------------------
  // 8. 各ページの静的HTML出力
  // -------------------------------------------

  for (const {
    pathname,
    html,
    metadata,
    documentTemplateKey,
    islandManifest,
  } of rendered) {
    const pageTemplate = documentTemplateKey === undefined ? template : documentTemplates.get(documentTemplateKey);
    if (pageTemplate === undefined) {
      throw new Error("TESSELANE: Missing static document build template.");
    }
    const segments =
      toOutputSegments(pathname);

    const directory = join(
      outDir,
      ...segments
    );

    await mkdir(directory, {
      recursive: true,
    });

    await writeFile(
      join(directory, "index.html"),
      renderTesselaneDocument(
        pageTemplate,
        html,
        staticPaths,
        {
          mode: "ssg",
          staticDocument: documentTemplateKey !== undefined,
          islandManifest,
          metadata,
        }
      ),
      "utf8"
    );

    console.log(
      `Generated: ${pathname}`
    );
  }

  // -------------------------------------------
  // 9. カスタム404 HTML出力
  // -------------------------------------------

  await writeFile(
    join(outDir, "404.html"),
    renderTesselaneDocument(
      template,
      notFoundHtml,
      staticPaths,
      {
        mode: "ssg",
        metadata: notFoundMetadata,
      }
    ),
    "utf8"
  );

  console.log("Generated: /404.html");

  // -------------------------------------------
  // 10. sitemap.xml・robots.txt出力
  // -------------------------------------------

  await writeSeoFiles({
    outDir,
    siteUrl: config.site?.url,
    pages: rendered,
  });

  if (
    serverRouteFiles.length > 0 ||
    apiRouteFiles.length > 0 ||
    serverFunctionFiles.length > 0
  ) {
    await buildServerBundle({
      root,
      outDir,
      integration,
      site: config.site,
      // SSR documents carry the server route manifest so the client
      // can navigate between SSR pages without a document reload.
      template: injectTesselaneServerRoutes(
        template,
        serverRouteFiles.map((file) => `./routes/${file}`),
        integration.routeExtensions
      ),
      staticPaths,
      serverRouteFiles,
      apiRouteFiles,
      serverFunctionFiles,
      specialFiles,
      port: config.server?.port,
      cssContext, media, mediaBreakpoint, assetPrefix: assets.prefix,
    });
  }

  if (!staticPaths.includes("/") && !documentPaths.includes("/")) {
    await rm(join(outDir, "index.html"), {
      force: true,
    });
  }

  console.log(
    `TESSELANE: ${rendered.length} static page` +
    `${rendered.length === 1 ? "" : "s"} generated.`
  );
}
