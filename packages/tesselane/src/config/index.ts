import type {
  TesselaneIntegration,
} from "../integrations/index.js";
import type {
  TesselaneSiteConfig,
} from "../metadata.js";
import type { TesselaneCssConfig } from "../core/css.js";

export type {
  TesselaneCssConfig,
  TesselaneUtilitiesConfig,
} from "../core/css.js";

export interface TesselaneConfig {
  integrations?: TesselaneIntegration[];
  site?: TesselaneSiteConfig;
  css?: TesselaneCssConfig;
  server?: {
    port?: number;
    strictPort?: boolean;
  };
}

export function defineTesselaneConfig(
  config: TesselaneConfig
): TesselaneConfig {
  return config;
}
