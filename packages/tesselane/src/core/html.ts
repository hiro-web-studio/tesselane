/**
 * TESSELANEが管理するHTMLテンプレート。
 *
 * 一般ユーザーがindex.htmlを用意する必要はない。
 * React起動スクリプトはViteプラグインが自動挿入する。
 */
export function createHtmlTemplate(
  staticDocument = false,
  styles: readonly string[] = [],
  islandEntry?: { id: string; dev?: true }
): string {
  const styleLinks = styles.map(url => `    <link rel="stylesheet" href="${url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}" />\n`).join("");
  const script = !islandEntry ? "" : islandEntry.dev
    ? `    <script type="module" src="/@id/__x00__${encodeURIComponent(islandEntry.id).replace(/%3A/gi, ":")}"></script>\n`
    : `    <script type="module">import ${JSON.stringify(islandEntry.id).replace(/</g, "\\u003c")};</script>\n`;
  return `<!doctype html>
<html lang="ja"${staticDocument ? " data-tsl-static-document" : ""}${islandEntry ? " data-tsl-islands-document" : ""}>
  <head>
    <meta charset="UTF-8" />
    <meta
      name="viewport"
      content="width=device-width, initial-scale=1.0"
    />
    <title>TESSELANE</title>
${styleLinks}  </head>
  <body>
    <div id="root"></div>
${script}  </body>
</html>
`;
}
import {
  applyTesselaneMetadataToHtml,
} from "../metadata.js";

import type {
  TesselaneResolvedMetadata,
} from "../metadata.js";

function injectIntoHead(
  document: string,
  content: string
): string {
  if (!document.includes("</head>")) {
    throw new Error(
      "TESSELANE HTML head not found"
    );
  }

  return document.replace(
    "</head>",
    () => `${content}\n</head>`
  );
}

export function injectTesselaneServerRoutes(
  document: string,
  files: readonly string[],
  routeExtensions: readonly string[]
): string {
  const manifest = JSON.stringify({
    files,
    routeExtensions,
  }).replace(/</g, "\\u003c");

  return injectIntoHead(
    document,
    `<script id="tesselane-server-routes" ` +
      `type="application/json">${manifest}</script>`
  );
}

export function injectDocumentRoutes(
  template: string,
  manifest: { paths: readonly string[] } | {
    files: readonly string[];
    documents: readonly string[];
    routeExtensions: readonly string[];
  }
): string {
  return injectIntoHead(template,
    `<script id="tesselane-document-routes" type="application/json">` +
    JSON.stringify(manifest).replace(/</g, "\\u003c") + "</script>");
}

export function renderTesselaneDocument(
  template: string,
  html: string,
  clientPaths: readonly string[],
  options: {
    mode: "ssg" | "ssr";
    metadata?: TesselaneResolvedMetadata;
    serializedLoaderData?: string;
    staticDocument?: boolean;
    islandManifest?: string;
  }
): string {
  const placeholder =
    /<div\s+id=["']root["']\s*>\s*<\/div>/i;

  if (!placeholder.test(template)) {
    throw new Error(
      "TESSELANE root placeholder not found"
    );
  }

  const manifest = JSON.stringify(
    [...clientPaths]
  ).replace(/</g, "\\u003c");

  const manifestScript =
    `<script id="tesselane-static-paths" ` +
    `type="application/json">${manifest}</script>`;
  const loaderDataScript =
    options.serializedLoaderData === undefined
      ? ""
      : `<script id="tesselane-loader-data" ` +
        `type="application/json">` +
        `${options.serializedLoaderData}</script>\n`;

  const marker = options.mode === "ssr"
    ? "data-tsl-ssr"
    : "data-tsl-ssg";

  let document = template.replace(
    placeholder,
    () =>
      options.staticDocument
        ? `<div id="root">${html}</div>`
        : `<div id="root" ${marker}="true">${html}</div>`
  );

  if (options.metadata) {
    document = applyTesselaneMetadataToHtml(
      document,
      options.metadata
    );
  }

  if (options.islandManifest !== undefined) {
    const manifest = options.islandManifest
      .replace(/</g, "\\u003c")
      .replace(/&/g, "\\u0026")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
    return injectIntoHead(document, `<script id="tesselane-islands" type="application/json">${manifest}</script>`);
  }
  return options.staticDocument ? document : injectIntoHead(
    document,
    loaderDataScript + manifestScript
  );
}
