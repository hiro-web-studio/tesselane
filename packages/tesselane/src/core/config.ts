import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { loadConfigFromFile } from "vite";

import type { TesselaneConfig } from "../config/index.js";
import { validateTesselaneCssConfig } from "./css.js";
import {
  validateTesselaneSiteConfig,
} from "../metadata.js";
import {
  validateTesselaneIntegrations,
} from "../integrations/index.js";

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string
): void {
  const unknown = Object.keys(value).find(
    (key) => !allowed.includes(key)
  );

  if (unknown) {
    throw new Error(
      `TESSELANE: Unknown ${label} option "${unknown}". ` +
      `Supported options: ${allowed.join(", ")}.`
    );
  }
}

function validateServerConfig(
  value: unknown
): asserts value is NonNullable<TesselaneConfig["server"]> {
  if (!isRecord(value)) {
    throw new Error(
      "TESSELANE: server must be an object with optional port and strictPort fields."
    );
  }

  assertKnownKeys(
    value,
    ["port", "strictPort"],
    "server"
  );

  const port = value.port;

  if (
    port !== undefined &&
    (typeof port !== "number" ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535)
  ) {
    throw new Error(
      "TESSELANE: server.port must be an integer between 1 and 65535."
    );
  }

  if (
    value.strictPort !== undefined &&
    typeof value.strictPort !== "boolean"
  ) {
    throw new Error(
      "TESSELANE: server.strictPort must be a boolean. " +
      "Use true to fail when the configured port is unavailable, or false to try another port."
    );
  }
}

export const configFilenames = ["tesselane.config.ts"] as const;

export function resolveTesselaneConfigPath(root: string): string | undefined {
  const configPath = resolve(root, configFilenames[0]);
  return existsSync(configPath) ? configPath : undefined;
}

export async function loadTesselaneConfig(
  root: string,
  options: {
    command?: "serve" | "build";
    mode?: string;
  } = {}
): Promise<TesselaneConfig> {
  const configPath = resolveTesselaneConfigPath(root);

  // 設定ファイルがなければ初期設定を使用
  if (!configPath) {
    return {};
  }
  const filename = basename(configPath);

  // TypeScript設定ファイルを読み込む
  let result: Awaited<
    ReturnType<typeof loadConfigFromFile>
  >;

  try {
    result = await loadConfigFromFile(
      {
        command: options.command ?? "serve",
        mode: options.mode ?? "development",
      },
      configPath,
      root,
      undefined,
      undefined,
      "runner"
    );
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : String(error);

    if (
      /config must export or return an object/i.test(
        message
      )
    ) {
      throw new Error(
        `TESSELANE: ${filename} must default export an object. ` +
        "Use `export default defineTesselaneConfig({ ... })`.",
        { cause: error }
      );
    }

    throw new Error(
      `TESSELANE: Failed to load ${filename}.\n` +
      message,
      { cause: error }
    );
  }

  if (!result) {
    throw new Error(
      `TESSELANE: ${filename} could not be loaded. ` +
      "Ensure it has a valid default export."
    );
  }

  const config: unknown = result.config;

  if (!isRecord(config)) {
    throw new Error(
      `TESSELANE: ${filename} must default export an object. ` +
      "Use `export default defineTesselaneConfig({ ... })`."
    );
  }

  assertKnownKeys(
    config,
    ["integrations", "site", "server", "css"],
    "top-level config"
  );

  if (config.integrations !== undefined) {
    validateTesselaneIntegrations(
      config.integrations
    );
  }

  if (config.site !== undefined) {
    validateTesselaneSiteConfig(config.site);
  }

  if (config.server !== undefined) {
    validateServerConfig(config.server);
  }

  if (config.css !== undefined) {
    validateTesselaneCssConfig(config.css);
  }

  return config as TesselaneConfig;
}
