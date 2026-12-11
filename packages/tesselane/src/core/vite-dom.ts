import { join } from "node:path";
import { normalizePath } from "vite";
import type { Plugin } from "vite";
import { TesselaneDomSyntaxError } from "../dom/index.js";
import type { TesselaneTree, TesselaneTreeElement } from "../dom/index.js";
import { compileTesselaneTemplate } from "./css-aggregate.js";
import type { TesselaneDiagnostic, TesselaneLayoutSettings, UtilityResolver } from "./css-aggregate.js";
import type { ResolveMediaAsset } from "../dom/media.js";
import { createMediaAssets } from "./media-assets.js";
import type { MediaAssets } from "./media-assets.js";
import { bindingPrefix, slotPattern } from "../dom/template-slots.js";
import { collectTesselaneSources, isUtilitySource, scanTesselaneSources } from "./css-sources.js";

export interface TesselaneDomPluginOptions {
  /** Returns the resolver for the current configuration. */
  mediaBreakpoint?: () => string;
  columnReferences?: () => boolean;
  media?: MediaAssets;
  mediaBase?: string;
  resolver?: () => UtilityResolver | undefined;
  /** Returns the column settings (`css.layout`) for the current configuration. */
  layout?: () => TesselaneLayoutSettings | undefined;
}

type RenderElement = Omit<TesselaneTreeElement, "role" | "line" | "implicit" | "children" | "content"> & {
  children: RenderElement[];
  content?: (string | RenderElement)[];
};

function renderPayload({ tag, classes, attributes, style, text, content, children, headingAnchor, headingText, selectValue, slot, autoLabel }: TesselaneTreeElement): RenderElement {
  return {
    tag, classes, attributes, style, text, headingAnchor, headingText, selectValue, slot, autoLabel, children: children.map(renderPayload),
    ...(content ? { content: content.map((piece) => typeof piece === "string" ? piece : renderPayload(piece)) } : {}),
  };
}

function validateSlots(tree: TesselaneTree, count: number): void {
  const used: number[] = [];
  const text = (value: string) => {
    for (const match of value.matchAll(slotPattern)) used.push(Number(match[1]));
  };
  function visit(element: TesselaneTreeElement) {
    if (element.slot !== undefined) used.push(element.slot);
    if (element.text !== undefined && element.slot === undefined) text(element.text);
    for (const [name, index] of Object.entries(element.attributes)) {
      if (name.startsWith(bindingPrefix)) used.push(Number(index));
    }
    for (const piece of element.content ?? []) {
      if (typeof piece === "string") text(piece);
      else visit(piece);
    }
    for (const child of element.children) visit(child);
  }
  for (const child of tree.children) visit(child);
  if (used.length !== count || new Set(used).size !== count || used.some(index => index < 0 || index >= count)) {
    throw new Error("TESSELANE DOM: interpolation is supported only in quoted text, complete attributes, and React child positions.");
  }
}

/**
 * Replaces each static TESSELANE DOM template with its compiled tree:
 * the static call goes straight to the renderer so the bundler can drop the
 * runtime tag and parser when the application does not use them elsewhere.
 */
export function compileTesselaneModule(
  file: string,
  code: string,
  resolve?: UtilityResolver,
  layout?: TesselaneLayoutSettings,
  onDiagnostic?: (diagnostic: TesselaneDiagnostic) => void,
  media?: { resolveMediaAsset?: ResolveMediaAsset; mediaBreakpoint?: string; columnReferences?: boolean }
): string | undefined {
  if (!code.includes("@tesselane/react/dom")) return;

  const identifiers = new Set<string>();
  const { templates } = collectTesselaneSources(file, code, identifiers);

  if (!templates.length) return;

  let renderer = "__tesselaneRenderTree";
  while (identifiers.has(renderer) || identifiers.has(renderer + "Dynamic")) renderer += "_";
  let next = 0;
  let usesStatic = false;
  let usesDynamic = false;
  function range(start: number, end: number): string {
    let output = "";
    let cursor = start;
    while (next < templates.length && templates[next].start < end) {
      const template = templates[next++];
      let tree: TesselaneTree;
      try {
        const compiled = compileTesselaneTemplate(template.source, {
          resolve, layout, ...media, dynamic: !!template.expressions, fragment: template.fragment,
        });
        tree = compiled.tree;
        if (template.expressions) validateSlots(tree, template.expressions.length);
        for (const diagnostic of compiled.diagnostics) onDiagnostic?.(diagnostic);
      } catch (error) {
        // Preserve the runtime fallback for existing static syntax diagnostics.
        if (!template.expressions && !template.fragment && error instanceof TesselaneDomSyntaxError &&
          !/^TESSELANE DOM: line \d+: (?:Heading\[\] was removed|Wrapper\[\] was removed|[+-]list\[\] was removed|Unsupported wrapper tag |[^:]+: Direct child elements |Link[: ]|Button[: ]|Media[: ]|Icon[: ]|Unknown Lucide Icon |(?:Form|Input|Textarea|Select|Checkbox|Radio|Label|Fieldset|Legend|Option|Optgroup|Hr)[: ])/.test(error.message)) continue;
        const line = code.slice(0, template.start).split("\n").length;
        throw new Error(`${error instanceof Error ? error.message : String(error)}\nFile: ${file}${template.expressions || template.fragment ? ":" + line : ""}`, { cause: error });
      }
      const args = template.expressions?.map(expression => "(" + range(expression.start, expression.end) + ")");
      if (args) usesDynamic = true;
      else usesStatic = true;
      const payload = { kind: tree.kind, version: tree.version, headingAnchors: tree.headingAnchors, children: tree.children.map(renderPayload) };
      const call = args
        ? `${renderer}Dynamic(${JSON.stringify(payload)}, [${args.join(",")}])`
        : `${renderer}(${JSON.stringify(payload)})`;
      const removedLines = code.slice(template.start, template.end).split("\n").length - call.split("\n").length;
      output += code.slice(cursor, template.start) + call + "\n".repeat(Math.max(0, removedLines));
      cursor = template.end;
    }
    return output + code.slice(cursor, end);
  }

  const output = range(0, code.length);
  const imports = [
    ...(usesStatic ? ["renderTesselaneTree as " + renderer] : []),
    ...(usesDynamic ? ["renderTesselaneDynamicTree as " + renderer + "Dynamic"] : []),
  ];
  return imports.length ? output + `\nimport { ${imports.join(", ")} } from "@tesselane/react/dom";\n` : code;
}

export function createTesselaneDomPlugin(
  root: string,
  options: TesselaneDomPluginOptions = {}
): Plugin {
  const sourceRoot = normalizePath(join(root, "src")) + "/";
  // The same module is compiled for the client and the server: warn once.
  const reported = new Set<string>();
  let media = options.media;
  let fragments: boolean | undefined;
  let server: import("vite").ViteDevServer | undefined;

  return {
    name: "tesselane:dom",
    enforce: "pre",

    configResolved(config) {
      const publicDir = config.publicDir || false;
      media ??= createMediaAssets(publicDir, options.mediaBase ?? config.base, () => {
        if (publicDir) server?.watcher.add(publicDir);
      });
    },

    configureServer(devServer) {
      server = devServer;
      let pending: ReturnType<typeof setTimeout> | undefined;
      devServer.watcher.on("all", (_, file) => {
        if (!media?.invalidate(file)) return;
        clearTimeout(pending);
        pending = setTimeout(() => {
          for (const environment of Object.values(devServer.environments)) environment.moduleGraph.invalidateAll();
          devServer.ws.send({ type: "full-reload", path: "*" });
        }, 40);
      });
      devServer.watcher.once("close", () => clearTimeout(pending));
    },

    transform(code, id) {
      const file = normalizePath(id.split("?")[0]);

      if (!file.startsWith(sourceRoot) || !isUtilitySource(file) || !code.includes("@tesselane/react/dom")) return;
      if (!options.columnReferences) fragments ??= scanTesselaneSources(root).templates.some(template => template.fragment);
      const columnReferences = options.columnReferences?.() ?? fragments;

      const compiled = compileTesselaneModule(file, code, options.resolver?.(), options.layout?.(), (diagnostic) => {
        const message = `${diagnostic.message}\nFile: ${file}`;
        if (reported.has(message)) return;
        reported.add(message);
        this.warn(message);
      }, { resolveMediaAsset: media?.resolve, mediaBreakpoint: options.mediaBreakpoint?.(), columnReferences });

      return compiled === undefined ? undefined : { code: compiled, map: null };
    },
  };
}
