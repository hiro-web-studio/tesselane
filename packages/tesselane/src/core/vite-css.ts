import { join } from "node:path";
import { normalizePath } from "vite";
import type { Plugin } from "vite";
import { createCssContext, generateTesselaneCss } from "./css.js";
import type { TesselaneCssConfig } from "./css.js";
import { configFilenames, loadTesselaneConfig } from "./config.js";
import { lucideLicense } from "./lucide-icons.js";
import { isUtilitySource, scanTesselaneSources } from "./css-sources.js";
import type { TesselaneSourceScan, TesselaneSourceTemplate } from "./css-sources.js";
import { compileTesselaneTemplate } from "./css-aggregate.js";
import type { TesselaneLayoutSettings, TesselaneStyleSets, UtilityResolver } from "./css-aggregate.js";
import { TesselaneDomSyntaxError } from "../dom/index.js";
import { resolveResponsiveSettings } from "./css/responsive.js";
import type { TesselaneDomPluginOptions } from "./vite-dom.js";
import { createTesselaneDomPlugin } from "./vite-dom.js";

const stylesheetPath = "/@tesselane/generated.css";

/**
 * Generated CSS for the project sources below `src`: class rules for static
 * JSX classes, and aggregated rules for TESSELANE DOM templates compiled
 * exactly as the DOM plugin compiles them.
 */
export function generateProjectCss(root: string, config?: TesselaneCssConfig): string {
  return emitProjectCss(scanTesselaneSources(root), config, createCssContext(config)).css;
}

type CssContext = ReturnType<typeof createCssContext>;

function emitProjectCss(
  { classes, templates }: TesselaneSourceScan,
  config: TesselaneCssConfig | undefined,
  { theme, resolve, layout }: CssContext
) {
  const fragments = templates.some(template => template.fragment);
  const styles: TesselaneStyleSets = new Map();
  let responsiveBreaks = false;
  let icons = false;
  const features = { buttons: false, links: false, lists: false, tables: false, forms: false };
  for (const template of templates) {
    try {
      const { tree } = compileTesselaneTemplate(template.source, { styles, resolve, layout, dynamic: !!template.expressions, fragment: template.fragment });
      if (tree.responsiveBreaks) responsiveBreaks = true;
      if (tree.icons) icons = true;
      for (const name of Object.keys(features) as (keyof typeof features)[]) if (tree[name]) features[name] = true;
    } catch (error) {
      // The renderer reports template syntax errors with their line.
      if (!(error instanceof TesselaneDomSyntaxError)) throw error;
    }
  }
  return {
    icons,
    fragments,
    css: generateTesselaneCss(config, classes, {
      dom: templates.length > 0,
      responsiveBreaks,
      icons,
      fragments,
      ...features,
      styleSets: styles.values(),
      theme,
      resolve,
    }),
  };
}

/**
 * Compiled HTML of every template; changes when classification or column
 * layout changes.
 */
function templateFingerprint(templates: readonly TesselaneSourceTemplate[], resolve: UtilityResolver, layout: TesselaneLayoutSettings, mediaBreakpoint: string): string {
  return JSON.stringify(templates.map((template) => {
    try {
      return compileTesselaneTemplate(template.source, { resolve, layout, mediaBreakpoint, dynamic: !!template.expressions, fragment: template.fragment }).tree;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }));
}

/**
 * The CSS plugin (stylesheet) and the DOM plugin (template compilation)
 * with one shared resolver, so a configuration change reaches both.
 */
export function createTesselanePlugins(
  root: string,
  config?: TesselaneCssConfig,
  shared = createCssContext(config),
  assets: Pick<TesselaneDomPluginOptions, "media" | "mediaBase"> = {}
): Plugin[] {
  let responsivePc = resolveResponsiveSettings(config?.responsive).pc;
  let columnReferences = false;
  return [
    createTesselaneCssPlugin(root, config, shared, (next) => { responsivePc = next; }, (used) => { columnReferences = used; }),
    createTesselaneDomPlugin(root, {
      resolver: () => shared.resolve, layout: () => shared.layout,
      mediaBreakpoint: () => responsivePc, columnReferences: () => columnReferences, ...assets,
    }),
  ];
}

const moduleId = "\0tesselane:generated.css";

export function createTesselaneCssPlugin(
  root: string,
  config?: TesselaneCssConfig,
  shared = createCssContext(config),
  onBreakpointChanged?: (pc: string) => void,
  onFragmentsChanged?: (used: boolean) => void
): Plugin {
  const configFiles = configFilenames.map((name) => normalizePath(join(root, name)));
  const sourceRoot = normalizePath(join(root, "src")) + "/";
  const initial = emitProjectCss(scanTesselaneSources(root), config, shared);
  let css = initial.css;
  let fragments = initial.fragments;
  onFragmentsChanged?.(fragments);
  let responsivePc = resolveResponsiveSettings(config?.responsive).pc;
  let revision = 0;
  let invalidConfig = false;
  let server: { environments: Record<string, { moduleGraph: { invalidateAll(): void } }> } | undefined;

  return {
    name: "tesselane:css",
    enforce: "pre",

    resolveId(id) {
      if (id === stylesheetPath) return moduleId;
      if (id === stylesheetPath + "?direct") return moduleId + "?direct";
    },

    load(id) {
      if (id === moduleId || id === moduleId + "?direct") return css;
    },

    transformIndexHtml: {
      order: "pre",
      handler() {
        if (!css) return;
        return [{
          tag: "link",
          attrs: { rel: "stylesheet", href: stylesheetPath },
          injectTo: "head",
        }];
      },
    },

    generateBundle() {
      if (initial.icons) {
        this.emitFile({ type: "asset", name: "tesselane-lucide.LICENSE.txt", source: lucideLicense() });
      }
    },

    configureServer(devServer) {
      server = devServer;
      devServer.watcher.add(configFiles);
    },

    async hotUpdate({ file, type, read, timestamp }) {
      if (this.environment.name !== "client") return;
      const configChanged = configFiles.includes(file);
      if (!configChanged && (!file.startsWith(sourceRoot) || !isUtilitySource(file))) return;
      const handled = configChanged ? [] : undefined;
      const current = ++revision;
      let next: string;
      try {
        if (type === "update") await read();
        const nextConfig = (await loadTesselaneConfig(root)).css;
        if (current !== revision) return handled;
        const sources = scanTesselaneSources(root);
        const nextContext = createCssContext(nextConfig);
        const generated = emitProjectCss(sources, nextConfig, nextContext);
        next = generated.css;
        const fragmentUsageChanged = generated.fragments !== fragments;
        if (fragmentUsageChanged) {
          fragments = generated.fragments;
          onFragmentsChanged?.(fragments);
        }
        let changed = fragmentUsageChanged;
        if (configChanged) {
          // Identifiers come from class tokens, so value changes only touch
          // the CSS. When a class starts or stops being a utility (or the
          // column layout changes), the compiled templates change too and
          // the modules must recompile.
          const nextPc = resolveResponsiveSettings(nextConfig?.responsive).pc;
          const previousPc = responsivePc;
          responsivePc = nextPc;
          onBreakpointChanged?.(nextPc);
          changed ||= templateFingerprint(sources.templates, nextContext.resolve, nextContext.layout, nextPc) !==
            templateFingerprint(sources.templates, shared.resolve, shared.layout, previousPc);
          Object.assign(shared, nextContext);
        }
        if (changed) {
          css = next;
          invalidConfig = false;
          for (const environment of Object.values(server?.environments ?? {})) environment.moduleGraph.invalidateAll();
          this.environment.hot.send({ type: "full-reload", path: "*" });
          return [];
        }
      } catch (error) {
        if (current !== revision) return handled;
        invalidConfig = true;
        throw error;
      }
      if (current !== revision) return handled;
      if (next === css && !invalidConfig) return handled;
      invalidConfig = false;
      const presenceChanged = Boolean(next) !== Boolean(css);
      css = next;

      const graph = this.environment.moduleGraph;
      for (const id of [moduleId, moduleId + "?direct"]) {
        const module = graph.getModuleById(id);
        if (module) graph.invalidateModule(module, new Set(), timestamp, true);
      }

      // The browser only has a stylesheet link when at least one rule exists.
      const hot = this.environment.hot;
      if (presenceChanged || !css) {
        hot.send({ type: "full-reload", path: "*" });
      } else {
        hot.send({
          type: "update",
          updates: [{
            type: "css-update",
            path: stylesheetPath,
            acceptedPath: stylesheetPath,
            timestamp,
          }],
        });
      }
      return handled;
    },
  };
}
