import {
  existsSync,
  realpathSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import {
  join,
  resolve,
  sep,
} from "node:path";

import { preview } from "vite";
import type { Plugin } from "vite";
import { loadViteAssetSettings, viteAssetPrefix } from "./vite-assets.js";

// ---------------------------------------------
// カスタム404プラグイン
// ---------------------------------------------

function tesselaneNotFoundPlugin(
  outDir: string
): Plugin {
  const notFoundFile = join(outDir, "404.html");
  const realOutDir = realpathSync(outDir);

  function isInsideOutput(file: string) {
    return (
      file === realOutDir ||
      file.startsWith(realOutDir + sep)
    );
  }

  const realNotFoundFile = realpathSync(
    notFoundFile
  );

  if (!isInsideOutput(realNotFoundFile)) {
    throw new Error(
      "TESSELANE: Unsafe 404 output path."
    );
  }

  return {
    name: "tesselane:preview-not-found",

    configurePreviewServer(server) {
      // Reject symlinks that escape the generated output directory
      // before Vite's static middleware can serve them.
      server.middlewares.use(
        (req, res, next) => {
          let pathname: string;

          try {
            pathname = decodeURIComponent(
              new URL(
                req.url ?? "/",
                "http://tesselane.local"
              ).pathname
            );
          } catch {
            return next();
          }

          const requestedFile = resolve(
            outDir,
            pathname.replace(/^\/+/, "")
          );

          if (!existsSync(requestedFile)) {
            return next();
          }

          const pageFile = join(
            requestedFile,
            "index.html"
          );

          const guardedFile = existsSync(pageFile)
            ? pageFile
            : requestedFile;

          let realRequestedFile: string;

          try {
            realRequestedFile = realpathSync(
              guardedFile
            );
          } catch {
            return next();
          }

          if (isInsideOutput(realRequestedFile)) {
            return next();
          }

          res.statusCode = 404;
          res.end();
        }
      );

      // Viteの静的配信処理の後に実行
      return () => {
        server.middlewares.use(
          (req, res, next) => {
            const method = req.method ?? "GET";

            if (
              method !== "GET" &&
              method !== "HEAD"
            ) {
              return next();
            }

            // HTMLページへのアクセスのみ対象
            const accept = req.headers.accept ?? "";

            if (!accept.includes("text/html")) {
              return next();
            }

            let pathname: string;

            try {
              pathname = decodeURIComponent(
                new URL(
                  req.url ?? "/",
                  "http://tesselane.local"
                ).pathname
              );
            } catch {
              return next();
            }

            const requestedFile = resolve(
              outDir,
              pathname.replace(/^\/+/, "")
            );

            const isLogicalOutputPath =
              requestedFile === outDir ||
              requestedFile.startsWith(outDir + sep);

            if (!isLogicalOutputPath) {
              return next();
            }

            const pageFile = join(
              requestedFile,
              "index.html"
            );

            if (existsSync(pageFile)) {
              let realPageFile: string;

              try {
                realPageFile = realpathSync(
                  pageFile
                );
              } catch {
                return next();
              }

              if (!isInsideOutput(realPageFile)) {
                res.statusCode = 404;
                res.end();
                return;
              }

              void readFile(realPageFile)
                .then((html) => {
                  res.statusCode = 200;
                  res.setHeader(
                    "Content-Type",
                    "text/html; charset=utf-8"
                  );

                  if (method === "HEAD") {
                    res.end();
                  } else {
                    res.end(html);
                  }
                })
                .catch(next);

              return;
            }

            if (
              requestedFile.startsWith(outDir + sep) &&
              existsSync(requestedFile)
            ) {
              return next();
            }

            void readFile(realNotFoundFile)
              .then((html) => {
                res.statusCode = 404;

                res.setHeader(
                  "Content-Type",
                  "text/html; charset=utf-8"
                );

                if (method === "HEAD") {
                  res.end();
                } else {
                  res.end(html);
                }
              })
              .catch(next);
          }
        );
      };
    },
  };
}

// ---------------------------------------------
// TESSELANE Production Preview
// ---------------------------------------------

export async function startPreviewServer() {
  const root = process.cwd();
  const outDir = join(root, "dist");

  if (!existsSync(join(outDir, "index.html"))) {
    throw new Error(
      "TESSELANE: Build output not found.\n" +
      "Run `tesselane build` before `tesselane preview`."
    );
  }

  if (!existsSync(join(outDir, "404.html"))) {
    throw new Error(
      "TESSELANE: 404.html not found.\n" +
      "Run `tesselane build` again."
    );
  }

  const assets = await loadViteAssetSettings(root, "build");
  const server = await preview({
    configFile: false,
    root,

    appType: "mpa",

    plugins: [
      viteAssetPrefix(assets.prefix, outDir),
      tesselaneNotFoundPlugin(outDir),
    ],

    build: {
      outDir,
    },

    preview: {
      port: 4173,
      strictPort: true,
    },
  });

  console.log(
    "TESSELANE: Production preview ready."
  );

  server.printUrls();

  return server;
}
