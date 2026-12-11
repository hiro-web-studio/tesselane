import { createServer } from "vite";

import { loadTesselaneConfig } from "./config.js";
import { loadViteAssetSettings, viteAssetPrefix } from "./vite-assets.js";
import { createTesselanePlugins } from "./vite-css.js";
import {
  resolveIntegration,
} from "../integrations/index.js";
import {
  createTesselaneDevSsrPlugin,
} from "./vite-dev-ssr.js";

export async function startDevServer() {
  const root = process.cwd();

  // TESSELANE独自の設定ファイルを読み込む
  const config = await loadTesselaneConfig(root);
  const integration = resolveIntegration(
    config.integrations
  );

  const assets = await loadViteAssetSettings(root, "serve");
  const server = await createServer({
    configFile: false,
    root,
    publicDir: assets.publicDir,

    plugins: [
      viteAssetPrefix(assets.prefix, assets.publicDir),
      ...createTesselanePlugins(root, config.css, undefined, { mediaBase: assets.base }),
      createTesselaneDevSsrPlugin({
        root,
        integration,
        site: config.site,
      }),
      ...integration.createVitePlugins({
        root,
        target: "client",
        site: config.site,
      }),
    ],

    server: {
      port: config.server?.port ?? 3000,
      strictPort: config.server?.strictPort ?? false,
      // TESSELANE serves its own origin only. Vite's default CORS layer
      // would answer API preflights itself and add CORS headers that
      // the production server never sends.
      cors: false,
    },
  });

  await server.listen();
  server.printUrls();

  return server;
}
