import { createElement, Fragment, useContext, useId } from "react";
import type { ReactElement, ReactNode } from "react";
import { booleanAttributes, buildTesselaneTree, parseTesselaneDom } from "tesselane/dom";
import type {
  TesselaneDomDocument,
  TesselaneTree,
  TesselaneTreeElement,
} from "tesselane/dom";

import { IslandBoundaryMode, islandCandidate } from "./island-boundary.js";
import { HeadingIds } from "./heading-ids.js";
export { observeTesselaneHeadingIds, withTesselaneHeadingIds } from "./heading-ids.js";
export { renderTesselaneDynamicTree } from "./dynamic.js";
export { withTesselaneFormState } from "./form-state.js";

const cache = new WeakMap<TemplateStringsArray, TesselaneTree>();

/** HTML attribute names whose React prop name differs. */
const reactProps: Record<string, string> = {
  tabindex: "tabIndex",
  for: "htmlFor",
  readonly: "readOnly",
  colspan: "colSpan",
  rowspan: "rowSpan",
  autocomplete: "autoComplete",
  minlength: "minLength",
  maxlength: "maxLength",
  inputmode: "inputMode",
  enctype: "encType",
  novalidate: "noValidate",
  datetime: "dateTime",
  autoplay: "autoPlay",
  playsinline: "playsInline",
  fetchpriority: "fetchPriority",
  srcset: "srcSet",
  "stroke-width": "strokeWidth",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
};

function styleObject(style: Record<string, string>) {
  const entries = Object.entries(style);

  if (!entries.length) return undefined;

  return Object.fromEntries(entries.map(([property, value]) => [
    property.startsWith("--")
      ? property
      : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    value,
  ]));
}

export interface RenderBindings {
  child(index: number): ReactNode;
  text(value: string): string;
  heading(value: string): string;
  attributes(element: TesselaneTreeElement): { attributes: Record<string, string>; events: Record<string, unknown> } | undefined;
}

function renderElement(
  element: TesselaneTreeElement,
  heading?: (base: string) => { "data-tsl-heading": string; id?: string },
  bindings?: RenderBindings
): ReactNode {
  if (element.slot !== undefined) return bindings?.child(element.slot);
  const dynamic = bindings?.attributes(element);
  const attributes = dynamic?.attributes ?? element.attributes;
  if (element.autoLabel && attributes.type === "hidden") throw new TypeError("TESSELANE DOM: hidden controls cannot have a label.");
  const text = (value: string) => bindings ? bindings.text(value) : value;
  const props: Record<string, unknown> = {};
  const { tag } = element;

  if (element.classes.length) props.className = element.classes.join(" ");

  for (const [name, value] of Object.entries(attributes)) {
    if (name === "value" && tag === "textarea") continue;
    if (name === "selected" && tag === "option") continue;
    if (name === "checked" && tag === "input") {
      props.defaultChecked = true;
      continue;
    }
    if (name === "value" && tag === "input" && !/^(?:checkbox|radio)$/.test(attributes.type)) {
      props.defaultValue = value;
      continue;
    }
    // Boolean attributes are present or absent: React takes `true`.
    props[reactProps[name] ?? name] = name === "novalidate" || booleanAttributes.has(name) ? true : value;
  }
  if (element.selectValue !== undefined) props.defaultValue = element.selectValue;
  if (tag === "textarea") props.defaultValue = dynamic ? attributes.value : element.text;
  if (dynamic) Object.assign(props, dynamic.events);

  if (heading && element.headingAnchor !== undefined) {
    const base = element.headingText !== undefined && bindings ? bindings.heading(element.headingText) : element.headingAnchor;
    if (element.headingText !== undefined && bindings) props.id = base;
    Object.assign(props, heading(base));
  }

  const style = styleObject(element.style);

  if (style) props.style = style;

  const children: ReactNode[] = element.content
    ? element.content.map((piece) => typeof piece === "string" ? text(piece) : renderElement(piece, heading, bindings))
    : [
      ...(element.text === undefined || tag === "textarea" ? [] : [text(element.text)]),
      ...element.children.map(child => renderElement(child, heading, bindings)),
    ];

  return createElement(tag, props, ...children);
}

function HeadingTemplate({ tree, bindings }: { tree: TesselaneTree; bindings?: RenderBindings }): ReactElement {
  const templateId = useId();
  const assigned = useContext(HeadingIds);
  let index = 0;
  const heading = (base: string) => {
    const marker = `${templateId}-${index++} ${base}`;
    const id = assigned?.get(marker);
    return { "data-tsl-heading": marker, ...(id === undefined ? {} : { id }) };
  };
  return createElement(Fragment, null, ...tree.children.map(child => renderElement(child, heading, bindings)));
}

/**
 * Render a UI-independent TESSELANE tree. The tree carries all classes and
 * attributes, so the server and the browser produce the same DOM.
 */
export function renderTesselaneTree(tree: TesselaneTree): ReactElement {
  return renderBoundTree(tree);
}

/** @internal Shared renderer for compiler-supplied values. */
export function renderBoundTree(tree: TesselaneTree, bindings?: RenderBindings): ReactElement {
  if (tree?.kind !== "tesselane-tree" || tree.version !== 1) {
    throw new TypeError("TESSELANE DOM: unsupported compiled template.");
  }

  const [root] = tree.children;
  if (tree.children.length === 1 && root.tag === "div" && root.classes.includes("cmp-ui")) {
    return createElement(ReusableBoundary, { tree, root, bindings });
  }
  return renderBody(tree, bindings);
}

function renderBody(tree: TesselaneTree, bindings?: RenderBindings): ReactElement {
  if (tree.headingAnchors) return createElement(HeadingTemplate, { tree, bindings });
  return createElement(Fragment, null, ...tree.children.map(child => renderElement(child, undefined, bindings)));
}

function ReusableBoundary({ tree, root, bindings }: {
  tree: TesselaneTree; root: TesselaneTreeElement; bindings?: RenderBindings;
}) {
  const mode = useContext(IslandBoundaryMode);
  if (!mode) return renderBody(tree, bindings);
  const children = mode === "inner" ? root.children : [{
    ...root, attributes: { ...root.attributes, [islandCandidate]: "" },
  }];
  return createElement(IslandBoundaryMode.Provider, { value: undefined }, renderBody({ ...tree, children }, bindings));
}

/** Convert a UI-independent TESSELANE AST without HTML injection or code execution. */
export function renderTesselaneDom(document: TesselaneDomDocument): ReactElement {
  return renderTesselaneTree(buildTesselaneTree(document));
}

/**
 * Tagged template for the indentation-based TESSELANE DOM. The TESSELANE
 * Vite plugin replaces static templates with `tesselane.fromTree(...)` at
 * build time; a call that was not compiled is parsed here at runtime.
 */
export function tesselane(strings: TemplateStringsArray, ...values: unknown[]): ReactElement {
  requireStaticRuntime(values);
  let tree = cache.get(strings);
  if (!tree) {
    if (strings[0] === undefined) throw new SyntaxError("TESSELANE DOM: invalid template escape.");
    tree = buildTesselaneTree(parseTesselaneDom(strings[0]));
    cache.set(strings, tree);
  }
  return renderTesselaneTree(tree);
}

function requireStaticRuntime(values: readonly unknown[]) {
  if (values.length) throw new SyntaxError("TESSELANE DOM: dynamic interpolation requires the Vite compiler.");
}

const fragmentCache = new WeakMap<TemplateStringsArray, TesselaneTree>();
tesselane.fromTree = renderTesselaneTree;

/** Compiles only the UI and wrappers, into an existing TESSELANE layout. */
tesselane.fragment = function fragment(strings: TemplateStringsArray, ...values: unknown[]): ReactElement {
  requireStaticRuntime(values);
  let tree = fragmentCache.get(strings);
  if (!tree) {
    if (strings[0] === undefined) throw new SyntaxError("TESSELANE DOM: invalid template escape.");
    tree = buildTesselaneTree(parseTesselaneDom(strings[0]), { fragment: true });
    fragmentCache.set(strings, tree);
  }
  return renderTesselaneTree(tree);
};
