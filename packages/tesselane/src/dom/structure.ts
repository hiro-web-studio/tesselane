/**
 * TESSELANE DOM structure: turns the parsed DSL (AST) into a UI-independent
 * tree of HTML elements. Renderers (React today) only map this tree to
 * their element APIs, and the CSS generator reads the same tree, so the DOM
 * and the generated CSS always agree.
 *
 * The HTML vocabulary below is the current specification. It lives in one
 * object so that a future version can change tags, role classes, or
 * modifier rules without touching the parser or the renderers.
 */
import {
  isTesselaneDomLayout,
  isTesselaneDomRegion,
  TesselaneDomSyntaxError,
} from "./index.js";
import type { TesselaneDomDocument, TesselaneDomElement, TesselaneDomInline } from "./index.js";

import { allocateHeadingIds, headingSlug } from "./heading.js";
import { columnPlacement, wrapperAlignment } from "./structural-utilities.js";
import { applyElementAttributeUtilities, applyInlineAttributeUtilities, applyMediaAttributeUtilities, finishBlockAttributes, finishMediaAttributes, isElementAttributeUtility } from "./attribute-utilities.js";
import { validDatetime } from "./datetime.js";
import { defaultPcBreakpoint } from "../core/css/responsive-defaults.js";
import { bindingPrefix, isSlotText, slotIndex } from "./template-slots.js";
import { formBoundaries, formTags, isFormElement, optionLabel, selectInitialValue } from "./form.js";
import { resolveFormAttributes } from "./form-attributes.js";
import { iconAttributes, iconNamePattern, invalidIconName } from "./icon.js";
import type { ResolveIcon } from "./icon.js";
import { inlineText } from "./inline.js";
import { imageDimensions, mediaSelection, mediaSource } from "./media.js";
import type { MediaKind, ResolveMediaAsset } from "./media.js";

export type TesselaneRole =
  | "section"
  | "root"
  | "column"
  | "row"
  | "wrapper"
  | "list"
  | "item"
  | "table"
  | "component"
  | "ui"
  | "inline";

export type TesselaneComponentType =
  | "heading"
  | "detail"
  | "media"
  | "icon"
  | "button"
  | "link";

export const tesselaneStructure = {
  tags: {
    section: "section",
    root: "tesselane-dom",
    column: "tsl-column",
    row: "tsl-row",
    wrapper: "div",
    /** `List[]` without a kind token, and each `Li[]` (`List[ol]` / `List[dl]` choose ol / dl, dt / dd). */
    list: "ul",
    item: "li",
  },
  /** Role classes written on every element of that role. */
  roleClasses: {
    section: [] as string[],
    root: ["tesselane"],
    column: ["column"],
    row: ["row"],
    wrapper: ["wrapper"],
  },
  /**
   * `tag` is the Cmp-UI: a `div.cmp-ui` with `display: contents`, reserved
   * for future hydration boundaries (no utilities, attributes, or meaning).
   * `ui` is the semantic element that carries the utilities, attributes,
   * and content (`.ui.ui-<type>`).
   */
  components: {
    heading: { tag: "div", ui: "h2" },
    detail: { tag: "div", ui: "p" },
    media: { tag: "div", ui: "img" },
    icon: { tag: "div", ui: "svg" },
    button: { tag: "div", ui: "button" },
    link: { tag: "div", ui: "a" },
  } satisfies Record<TesselaneComponentType, { tag: string; ui: string }>,
  /**
   * Column modifiers are prefixed with their role, e.g. `R1[2/3]` becomes `column-2/3`.
   * Every other class is kept exactly as written.
   */
  modifiers: {
    column: /^\d+\/\d+$/,
  } as Partial<Record<TesselaneRole, RegExp>>,
  /** Grid area names created from `LayoutN` rows and `RN` regions. */
  areaName: (id: string) => `tsl-area-${id}`,
  attributes: {
    index: "data-tsl-idx",
    style: "data-tsl-style",
    flow: "data-tsl-flow",
    implicit: "data-tsl-implicit",
  },
} as const;

const componentTypes: Record<string, TesselaneComponentType> = {
  Heading: "heading",
  Detail: "detail",
  Media: "media",
  Icon: "icon",
  Button: "button",
  Link: "link",
};

/** Table structure elements (no Cmp-UI, no wrapper between them). */
const tableTags: Record<string, string> = {
  Caption: "caption", Colgroup: "colgroup", Col: "col", Thead: "thead", Tbody: "tbody",
  Tfoot: "tfoot", Tr: "tr", Th: "th", Td: "td",
};

/** HTML interactive content (and focusable elements) that a link or a button may not contain. */
function interactiveDescendant(element: TesselaneTreeElement): TesselaneTreeElement | undefined {
  for (const child of [...element.children, ...(element.content ?? [])]) {
    if (typeof child === "string") continue;
    const { tag, attributes } = child;
    if (child.slot !== undefined || /^(?:a|button|form|input|select|textarea|label|iframe|embed|details)$/.test(tag) ||
      ((tag === "audio" || tag === "video") && attributes.controls !== undefined) ||
      (tag === "img" && attributes.usemap !== undefined) || attributes.tabindex !== undefined || Object.hasOwn(attributes, bindingPrefix + "tabIndex")) return child;
    const found = interactiveDescendant(child);
    if (found) return found;
  }
  return undefined;
}

function describeInteractive(element: TesselaneTreeElement): string {
  if (element.classes.includes("ui-link")) return "a Link";
  if (element.classes.includes("ui-button")) return "a Button";
  if (element.attributes.tabindex !== undefined || Object.hasOwn(element.attributes, bindingPrefix + "tabIndex")) return `an element with tabindex (<${element.tag}>)`;
  if (element.tag === "audio" || element.tag === "video") return `<${element.tag} controls> (use controls-off)`;
  return `<${element.tag}>`;
}

/** Attributes copied from the DSL to the ui element of a Media component. */
const htmlAttributeNames: Record<string, string> = {
  tabIndex: "tabindex",
};

export interface TesselaneTreeElement {
  /** HTML tag name. */
  tag: string;
  role: TesselaneRole;
  /** Final class tokens in output order. */
  classes: string[];
  /** Final HTML attributes (HTML names), including `data-tsl-*`. */
  attributes: Record<string, string>;
  /** Structural inline styles (CSS property → value). */
  style: Record<string, string>;
  text?: string;
  /** An authored initial selection, computed from child option values. */
  selectValue?: string | string[];
  /** Virtual React child or heading text with compiler-owned placeholders. */
  slot?: number;
  headingText?: string;
  /** Needed to validate a dynamically selected input type. */
  autoLabel?: true;
  /** Natural slug of a heading whose ID is allocated automatically. */
  headingAnchor?: string;
  /**
   * Mixed text and inline elements in order (a UI element whose text has
   * inline utility text). Renderers write it instead of `text`; `children`
   * stays empty.
   */
  content?: (string | TesselaneTreeElement)[];
  children: TesselaneTreeElement[];
  /** True when TESSELANE created the element for a structural reason. */
  implicit?: true;
  /** DSL source line, for diagnostics. */
  line?: number;
}

export interface TesselaneTree {
  kind: "tesselane-tree";
  version: 1;
  headingAnchors?: true;
  responsiveBreaks?: true;
  icons?: true;
  /** The template uses Button, Link, List, or Table (their default CSS). */
  buttons?: true;
  links?: true;
  lists?: true;
  tables?: true;
  forms?: true;
  children: TesselaneTreeElement[];
}

/**
 * The cqi reference of an element's utilities, as far as the template
 * determines it statically.
 *
 * - `column`: the element is inside a `tsl-column`; its cqi values refer to
 *   the nearest one, whose content box is at most `width` px wide.
 * - `page`: no column above (a Section, a top-level Layout, or a top-level
 *   column itself); cqi refers to the body container or the viewport, and
 *   `width` is the element's own static max inline size.
 *
 * `width` is undefined when it cannot be determined; `source` says how it
 * was found and `line` points at the element that defines it.
 */
export interface TesselaneCqiContext {
  mode: "column" | "page";
  inheritedReference?: true;
  width?: number;
  source?: "maxWidth" | "inherited" | "default";
  line?: number;
}

/** What a classifier returns for the classes written on one element. */
export interface TesselaneClassification {
  /** Classes that replace the written ones (aggregate + unknown classes). */
  classes: string[];
  /** Stable style-set identifier written as `data-tsl-style`. */
  style?: string;
  /**
   * True when the recognized utilities change the element's content inline
   * size (inline padding, margin, or border width): its children then do
   * not inherit its static width.
   */
  insetInline?: boolean;
}

/**
 * Optional hook used at build time to aggregate recognized utility classes.
 * Without it every written class is kept as is.
 */
export type TesselaneClassifier = (input: {
  role: TesselaneRole;
  tag: string;
  classes: readonly string[];
  /** The component type of a UI element (`media`, `button`, ...). */
  component?: TesselaneComponentType;
  line?: number;
  /** The cqi reference of these utilities. */
  cqi: TesselaneCqiContext;
}) => TesselaneClassification;

export interface BuildTesselaneTreeOptions {
  fragment?: boolean;
  columnReferences?: boolean;
  resolveMediaAsset?: ResolveMediaAsset;
  resolveIcon?: ResolveIcon;
  mediaBreakpoint?: string;
  classify?: TesselaneClassifier;
  /**
   * Max width (px) given to columns whose max width the template does not
   * determine (`css.layout.columnMaxWidth`). It is applied to the layout and
   * used as their cqi reference.
   */
  columnMaxWidth?: number;
  /**
   * Classes that stay classes even when they spell an attribute utility
   * (the project's own `css.rules` class names, which came first).
   */
  keepClass?: (token: string) => boolean;
}

/** Static width information passed down the tree. */
interface WidthContext {
  /** Static max inline size of the parent's content box, when guaranteed. */
  available?: number;
  /** The nearest ancestor column: the cqi reference of descendants. */
  column?: TesselaneCqiContext;
}

const pageContext: WidthContext = {};

function ownMaxWidth(node: Node | undefined): number | undefined {
  const value = node?.attributes.maxWidth;
  return value === undefined ? undefined : Number(value);
}

function minWidth(...values: (number | undefined)[]): number | undefined {
  const known = values.filter((value): value is number => value !== undefined);
  return known.length ? Math.min(...known) : undefined;
}

type Node = TesselaneDomElement;

function htmlAttributes(source: Record<string, string>) {
  const attributes: Record<string, string> = {};

  for (const [name, value] of Object.entries(source)) {
    if (name === "maxWidth") continue;
    attributes[htmlAttributeNames[name] ?? name] = value;
  }

  return attributes;
}

class TreeBuilder {
  responsiveBreaks = false;
  icons = false;
  buttons = false;
  links = false;
  lists = false;
  tables = false;
  forms = false;

  constructor(private readonly options: BuildTesselaneTreeOptions) {}

  /**
   * Creates an element. Its written classes are classified first (with the
   * cqi reference of `cqi`), then its children are built: they need to know
   * whether this element's utilities change its content inline size.
   */
  private element(
    role: TesselaneRole,
    tag: string,
    written: readonly string[],
    cqi: TesselaneCqiContext,
    init: Partial<TesselaneTreeElement> = {},
    children: (insetInline: boolean) => TesselaneTreeElement[] = () => init.children ?? []
  ): TesselaneTreeElement {
    const component = role === "ui"
      ? (Object.keys(tesselaneStructure.components) as TesselaneComponentType[])
        .find((type) => init.classes?.includes(`ui-${type}`))
      : undefined;
    const roleClasses = role in tesselaneStructure.roleClasses
      ? tesselaneStructure.roleClasses[
        role as keyof typeof tesselaneStructure.roleClasses
      ]
      : [];
    const modifier = tesselaneStructure.modifiers[role];
    const userClasses = written.map((name) =>
      modifier?.test(name) ? `${roleClasses[0]}-${name}` : name
    );
    const attributes = { ...init.attributes };
    let classes = userClasses;
    let insetInline = false;

    if (!this.options.classify && role === "wrapper") classes = wrapperAlignment(userClasses, init.line);
    if (this.options.classify && userClasses.length > 0) {
      const result = this.options.classify({
        role,
        tag,
        classes: userClasses,
        ...(component === undefined ? {} : { component }),
        line: init.line,
        cqi,
      });

      classes = result.classes;
      insetInline = result.insetInline ?? false;

      if (result.style) {
        attributes[tesselaneStructure.attributes.style] = result.style;
      }
    }

    const element: TesselaneTreeElement = {
      tag,
      role,
      style: {},
      ...init,
      children: children(insetInline),
      classes: [...(init.classes ?? roleClasses), ...classes],
      attributes,
    };

    // The tree is embedded as JSON at build time: keep it free of undefined.
    if (element.line === undefined) delete element.line;

    return element;
  }

  /** The cqi reference of an element with a static max width `width`. */
  private referenceOf(context: WidthContext, width: number | undefined, line: number | undefined,
    source: TesselaneCqiContext["source"]): TesselaneCqiContext {
    if (context.column) return context.column;
    return { mode: "page", ...(width === undefined ? {} : { width, source }), ...(line === undefined ? {} : { line }) };
  }

  fragment(nodes: readonly Node[]): TesselaneTreeElement[] {
    const pending = [...nodes];
    for (const node of pending) {
      if (node.name === "Section" || isTesselaneDomLayout(node.name)) {
        throw new TesselaneDomSyntaxError(node.line, "A fragment uses its parent layout; omit Section and Layout.");
      }
      pending.push(...node.children);
    }
    return this.contents(nodes, { column: { mode: "column", inheritedReference: true } });
  }

  document(nodes: readonly Node[]): TesselaneTreeElement[] {
    const sections: TesselaneTreeElement[] = [];
    let loose: Node[] = [];
    const flush = () => {
      if (!loose.length) return;
      sections.push(this.element("section", "section", [], { mode: "page" }, {
        implicit: true,
        attributes: { [tesselaneStructure.attributes.implicit]: "" },
        children: this.blocks(loose),
      }));
      loose = [];
    };
    for (const node of nodes) {
      if (node.name === "Section") {
        flush();
        sections.push(this.section(node));
      } else {
        loose.push(node);
      }
    }
    flush();
    return sections;
  }

  /** Document and Section level: sections, layouts, and loose content. */
  blocks(nodes: readonly Node[], context: WidthContext = pageContext): TesselaneTreeElement[] {
    const output: TesselaneTreeElement[] = [];
    let run: Node[] = [];
    let line: number | undefined;
    const flush = () => {
      if (!run.length) return;
      output.push(this.implicitRoot(run, context, line));
      run = [];
    };

    for (const node of nodes) {
      if (isTesselaneDomLayout(node.name)) {
        flush();
        output.push(this.root(node, context));
      } else {
        line = run.length ? line : node.line;
        run.push(node);
      }
    }

    flush();
    return output;
  }

  section(node: Node, context: WidthContext = pageContext): TesselaneTreeElement {
    const maxWidth = ownMaxWidth(node);
    const width = minWidth(maxWidth, context.available);

    return this.element("section", tesselaneStructure.tags.section, node.classes,
      this.referenceOf(context, width, node.line, maxWidth !== undefined && width === maxWidth ? "maxWidth" : "inherited"), {
        line: node.line,
        attributes: htmlAttributes(node.attributes),
        style: maxWidth === undefined ? {} : { "max-width": `${maxWidth}px` },
      }, (insetInline) => this.blocks(node.children, {
        ...context,
        available: insetInline ? undefined : width,
      }));
  }

  private implicitRoot(nodes: readonly Node[], context: WidthContext, line: number | undefined): TesselaneTreeElement {
    return this.element("root", tesselaneStructure.tags.root, [], this.referenceOf(context, context.available, line, "inherited"), {
      implicit: true,
      style: this.options.columnMaxWidth && context.available === undefined ? { "--max-width": this.options.columnMaxWidth + "px" } : {},
      attributes: { [tesselaneStructure.attributes.implicit]: "", "data-tsl-grid": "standard" },
    }, () => [this.column(undefined, nodes, "1", context, true, true, line)]);
  }

  root(node: Node, context: WidthContext = pageContext): TesselaneTreeElement {
    const maxWidth = ownMaxWidth(node);
    const width = minWidth(maxWidth, context.available);
    const style: Record<string, string> = {};

    if (node.gridRows.length) {
      style["grid-template-areas"] = node.gridRows.map((row) =>
        '"' + row.map((id) =>
          id === "." ? "." : tesselaneStructure.areaName(id)
        ).join(" ") + '"'
      ).join(" ");
    }
    const standard = !node.gridRows.length;
    if (standard) {
      // An isolated region can supply the grid's center width. For mixed
      // regions, their individual limits continue to belong to the columns.
      const single = node.children.length === 1 && isTesselaneDomRegion(node.children[0].name)
        ? ownMaxWidth(node.children[0]) : undefined;
      const defaultWidth = node.children.some(child => isTesselaneDomRegion(child.name) && ownMaxWidth(child) !== undefined)
        ? undefined : this.options.columnMaxWidth;
      const center = maxWidth ?? context.available ?? single ?? defaultWidth;
      if (center !== undefined) style["--max-width"] = center + "px";
    } else if (maxWidth !== undefined) {
      style["max-inline-size"] = maxWidth + "px";
    }

    // A region that covers every grid track is as wide as the layout.
    const tracks = node.gridRows[0]?.length ?? 1;
    const spansAll = (id: string) => {
      const xs = node.gridRows.flatMap((row) => row.flatMap((cell, x) => cell === id ? [x] : []));
      return !node.gridRows.length || (Math.min(...xs) === 0 && Math.max(...xs) === tracks - 1);
    };

    return this.element("root", tesselaneStructure.tags.root, node.classes,
      this.referenceOf(context, standard ? context.available : width, node.line, !standard && maxWidth !== undefined && width === maxWidth ? "maxWidth" : "inherited"), {
        line: node.line,
        attributes: { ...htmlAttributes(node.attributes), ...(standard ? { "data-tsl-grid": "standard" } : {}) },
        style,
      }, (insetInline) => {
        const inner: WidthContext = { ...context, available: insetInline ? undefined : width };
        const children: TesselaneTreeElement[] = [];
        let run: Node[] = [];
        let line: number | undefined;
        const flush = () => {
          if (!run.length) return;
          // Loose content goes to implicit cells: full width only without areas.
          children.push(this.column(undefined, run, String(children.length + 1), inner, standard, standard, line ?? node.line));
          run = [];
        };

        for (const child of node.children) {
          if (isTesselaneDomRegion(child.name)) {
            flush();
            children.push(this.column(child, child.children, String(children.length + 1), inner, spansAll(child.name.slice(1)), standard, child.line, insetInline ? undefined : context.available));
          } else {
            line = run.length ? line : child.line;
            run.push(child);
          }
        }

        flush();
        return children;
      });
  }

  private column(
    region: Node | undefined,
    nodes: readonly Node[],
    index: string,
    context: WidthContext,
    fullWidth: boolean,
    standard: boolean,
    line?: number,
    outerWidth?: number
  ): TesselaneTreeElement {
    const attributes = region ? htmlAttributes(region.attributes) : {};
    const own = ownMaxWidth(region);
    const classes = columnPlacement(region?.classes ?? [], standard, region?.line);
    let inherited = fullWidth ? context.available : undefined;
    if (standard && classes[0] !== "column-2/3") {
      if (classes[0] === "column-1/4") inherited = outerWidth;
      else inherited = outerWidth !== undefined && inherited !== undefined ? (outerWidth + inherited) / 2 : undefined;
    }
    let width = minWidth(own, inherited);
    let source: TesselaneCqiContext["source"] = own !== undefined && width === own ? "maxWidth" : "inherited";
    const style: Record<string, string> = region && !standard
      ? { "grid-area": tesselaneStructure.areaName(region.name.slice(1)) }
      : {};

    if (width === undefined && this.options.columnMaxWidth !== undefined) {
      width = this.options.columnMaxWidth;
      source = "default";
    }
    // A column's max width is the max inline size of its content box: the
    // box its descendants' cqi values refer to.
    if (own !== undefined || source === "default") {
      style["max-inline-size"] = `${own ?? width}px`;
      style["box-sizing"] = "content-box";
    }

    if (this.options.columnReferences && width !== undefined) style["--tesselane-column-reference"] = String(width);
    attributes[tesselaneStructure.attributes.index] = index;

    if (!region) attributes[tesselaneStructure.attributes.implicit] = "";

    const columnLine = region?.line ?? line;
    const reference: TesselaneCqiContext = {
      mode: "column",
      ...(width === undefined ? {} : { width, source }),
      ...(columnLine === undefined ? {} : { line: columnLine }),
    };

    // The column's own utilities refer to the next container outside it.
    return this.element("column", tesselaneStructure.tags.column, classes,
      this.referenceOf(context, width, columnLine, source), {
        line: region?.line,
        attributes,
        style,
        ...(region ? {} : { implicit: true as const }),
      }, (insetInline) => this.flow(nodes, index, {
        column: reference,
        available: insetInline ? undefined : width,
      }));
  }

  /** A nested layout ends the current row. Adjacent explicit wrappers and
   * runs of loose components share a row in source order. */
  private flow(nodes: readonly Node[], parentIndex: string, context: WidthContext): TesselaneTreeElement[] {
    const output: TesselaneTreeElement[] = [];
    let wrappers: TesselaneTreeElement[] = [];
    let loose: Node[] = [];
    let rows = 0;
    const flushLoose = () => {
      if (loose.length) wrappers.push(this.wrapper(undefined, loose, context));
      loose = [];
    };
    const flushRow = () => {
      flushLoose();
      if (!wrappers.length) return;
      output.push(this.element("row", tesselaneStructure.tags.row, [], { mode: "column" }, {
        attributes: { [tesselaneStructure.attributes.index]: `${parentIndex}/${++rows}` },
        children: wrappers,
      }));
      wrappers = [];
    };
    for (const node of nodes) {
      if (isTesselaneDomLayout(node.name)) {
        flushRow();
        output.push(this.root(node, context));
      } else if (node.name === "Wrapper") {
        flushLoose();
        wrappers.push(this.wrapper(node, node.children, context));
      } else if (node.name === "List" || node.name === "Table") {
        flushLoose();
        wrappers.push(node.name === "List" ? this.list(node, context) : this.table(node, context));
      } else {
        loose.push(node);
      }
    }
    flushRow();
    return output;
  }

  private wrapper(node: Node | undefined, nodes: readonly Node[], context: WidthContext): TesselaneTreeElement {
    const flow = node?.wrapper?.flow ?? "stack";
    const attributes = node ? htmlAttributes(node.attributes) : { [tesselaneStructure.attributes.implicit]: "" };
    attributes[tesselaneStructure.attributes.flow] = flow;
    return this.element("wrapper", node?.wrapper?.tag ?? "div", node?.classes ?? [],
      this.referenceOf(context, undefined, node?.line, undefined), {
        line: node?.line, attributes, ...(node ? {} : { implicit: true as const }),
      }, (insetInline) => this.contents(nodes, {
        column: context.column, available: flow === "stack" && !insetInline ? context.available : undefined,
      }));
  }

  /**
   * The children of a wrapper, a list item, a table cell, or a composite
   * Link, in source order. `prefix` numbers the Cmp-UIs inside a Link
   * after the Link's own index.
   */
  private contents(nodes: readonly Node[], inner: WidthContext, prefix = ""): TesselaneTreeElement[] {
    let position = 0;
    return nodes.map((child) => {
      if (child.name === "Wrapper") return this.wrapper(child, child.children, inner);
      if (child.name === "List") return this.list(child, inner);
      if (child.name === "Table") return this.table(child, inner);
      if (isTesselaneDomLayout(child.name)) return this.root(child, inner);
      return this.component(child, prefix + String(++position), inner);
    });
  }

  /**
   * Attribute utilities of a list or table element become its attributes
   * (`start-3` on ol, `colspan-2` on td); the rest are its classes.
   */
  private structural(node: Node, tag: string): { classes: string[]; attributes: Record<string, string> } {
    const attributes = htmlAttributes(node.attributes);
    if (!node.classes.some(isElementAttributeUtility)) return { classes: node.classes, attributes };
    try {
      const applied = applyElementAttributeUtilities(node.classes, tag, attributes, this.options.keepClass);
      return { classes: applied.classes, attributes: { ...attributes, ...applied.attributes[0] } };
    } catch (error) {
      throw new TesselaneDomSyntaxError(node.line, `${node.name}: ${(error as Error).message}`);
    }
  }

  /** An element of a list or table that holds UI, wrappers, lists, and tables. */
  private holder(role: TesselaneRole, node: Node, tag: string, context: WidthContext,
    check?: (attributes: Record<string, string>) => void): TesselaneTreeElement {
    const { classes, attributes } = this.structural(node, tag);
    check?.(attributes);
    const inner = { column: context.column };
    return this.element(role, tag, classes, this.referenceOf(inner, undefined, node.line, undefined),
      { line: node.line, attributes }, () => this.contents(node.children, inner));
  }

  /**
   * A list: `ul` (default), `ol`, or `dl`, whose children are its `li`
   * (or `dt` / `dd`) items. Items hold UI, wrappers, and nested lists; no
   * Cmp-UI, wrapper, or row is added around the list or its items. The
   * marker padding makes the inner width unknown, so nested layouts do not
   * inherit a static width.
   */
  private list(node: Node, context: WidthContext): TesselaneTreeElement {
    this.lists = true;
    const tag = node.list?.tag ?? tesselaneStructure.tags.list;
    const { classes, attributes } = this.structural(node, tag);
    const cqi = this.referenceOf(context, undefined, node.line, undefined);
    const inner = { column: context.column };
    return this.element("list", tag, classes, cqi, { line: node.line, attributes: { ...attributes, "data-tsl-list": "" } },
      () => node.children.map((item) => this.holder("item", item, item.name.toLowerCase(), inner, (itemAttributes) => {
        if (itemAttributes.value !== undefined && tag !== "ol") {
          throw new TesselaneDomSyntaxError(item.line, "Li: value-N is valid only on an Li in List[ol].");
        }
      })));
  }

  /**
   * A table with the HTML table elements and native table layout. Rows
   * written directly under Table get the tbody that HTML parsing would
   * add, so the tree (SSG, SSR, React) matches the browser DOM.
   */
  private table(node: Node, context: WidthContext): TesselaneTreeElement {
    this.tables = true;
    const { classes, attributes } = this.structural(node, "table");
    const cqi = this.referenceOf(context, undefined, node.line, undefined);
    const inner = { column: context.column };
    const part = (child: Node): TesselaneTreeElement => {
      const tag = tableTags[child.name];
      if (child.name === "Caption" || child.name === "Th" || child.name === "Td") return this.holder("table", child, tag, inner);
      const own = this.structural(child, tag);
      if (child.name === "Colgroup" && own.attributes.span !== undefined && child.children.length) {
        throw new TesselaneDomSyntaxError(child.line, "Colgroup: a Colgroup with span-N cannot contain Col[]; remove span-N or the Col[] children.");
      }
      return this.element("table", tag, own.classes, this.referenceOf(inner, undefined, child.line, undefined),
        { line: child.line, attributes: own.attributes }, () => child.children.map(part));
    };
    return this.element("table", "table", classes, cqi, { line: node.line, attributes: { ...attributes, "data-tsl-table": "" } }, () => {
      const output: TesselaneTreeElement[] = [];
      let rows: TesselaneTreeElement[] = [];
      const flush = () => {
        if (!rows.length) return;
        output.push(this.element("table", "tbody", [], cqi, { implicit: true, children: rows }));
        rows = [];
      };
      for (const child of node.children) {
        if (child.name === "Tr") {
          rows.push(part(child));
        } else {
          flush();
          output.push(part(child));
        }
      }
      flush();
      return output;
    });
  }

  /**
   * A UI component: `div.cmp-ui` (structure only: `data-tsl-idx`) holding
   * the semantic UI element, which receives every written utility,
   * attribute, attribute utility, and text. Composite links render their
   * permitted children inside the anchor.
   */
  private component(node: Node, index: string, context: WidthContext): TesselaneTreeElement {
    if (node.name === "TesselaneSlot") {
      return this.element("inline", "", [], { mode: "page" }, { slot: slotIndex(node.text ?? ""), line: node.line });
    }
    if (isFormElement(node.name)) return this.formElement(node, node.name, index, context);
    const type = componentTypes[node.name];
    const definition = tesselaneStructure.components[type];
    const tag = type === "heading" && node.headingLevel ? `h${node.headingLevel}` : definition.ui;
    const attributes = htmlAttributes(node.attributes);
    const cqi = this.referenceOf(context, undefined, node.line, undefined);
    if (type === "media") {
      return this.element("component", definition.tag, [], cqi, {
        line: node.line,
        classes: ["cmp-ui"],
        attributes: { [tesselaneStructure.attributes.index]: index },
      }, () => [this.media(node, attributes, cqi)]);
    }

    // Attribute utilities become attributes of the UI element when its
    // HTML accepts them; they are not classes.
    let classes = node.classes;
    if (node.classes.some(isElementAttributeUtility)) try {
      const applied = applyElementAttributeUtilities(node.classes, tag, attributes, this.options.keepClass);
      Object.assign(attributes, applied.attributes[0]);
      classes = applied.classes;
    } catch (error) {
      throw new TesselaneDomSyntaxError(node.line, `${node.name}: ${(error as Error).message}`);
    }
    if (type === "button") {
      this.buttons = true;
      try {
        finishBlockAttributes("button", attributes);
      } catch (error) {
        throw new TesselaneDomSyntaxError(node.line, `Button: ${(error as Error).message}`);
      }
    }
    if (type === "link") this.linkAttributes(attributes, node.line);
    const composite = type === "link" && node.children.length > 0;
    if (composite) attributes["data-tsl-link"] = "block";

    let content = node.inline?.map((piece) => typeof piece === "string" ? piece : this.inline(piece, node.line, cqi));
    // In the flex button, text runs that hold inline elements form one
    // flex item, so spaces, line breaks, and wrapping stay inline text.
    if (type === "button" && content) content = this.buttonContent(content, cqi);

    const headingText = node.inline ? inlineText(node.inline, " ") : node.text ?? "";
    const ui = type === "icon" ? this.icon(node.text ?? "", classes, node.line, cqi, attributes)
      : this.element("ui", tag, classes, cqi, {
      line: node.line,
      classes: ["ui", `ui-${type}`],
      ...(type === "heading" && attributes.id === undefined ? {
        headingAnchor: headingSlug(headingText),
        ...(isSlotText(headingText) ? { headingText } : {}),
      } : {}),
      attributes,
      ...(content ? { content } : node.text === undefined ? {} : { text: node.text }),
    }, () => composite ? this.contents(node.children, { column: context.column }, `${index}/`) : []);
    if (type === "link" || type === "button") this.noInteractive(ui, node.name);

    return this.element("component", definition.tag, [], cqi, {
      line: node.line,
      classes: ["cmp-ui"],
      attributes: { [tesselaneStructure.attributes.index]: index },
    }, () => [ui]);
  }

  /** href is required; a new browsing context does not get the opener. */
  private linkAttributes(attributes: Record<string, string>, line: number): void {
    this.links = true;
    try {
      finishBlockAttributes("a", attributes, Object.hasOwn(attributes, bindingPrefix + "href"));
    } catch (error) {
      throw new TesselaneDomSyntaxError(line, (error as Error).message);
    }
  }

  /** The HTML content model of a and button: no interactive descendants. */
  private noInteractive(element: TesselaneTreeElement, name: string): void {
    const found = interactiveDescendant(element);
    if (found) {
      throw new TesselaneDomSyntaxError(found.line ?? element.line ?? 1,
        `${name} cannot contain ${describeInteractive(found)}; HTML does not allow interactive content inside <${element.tag}>.`);
    }
  }

  /** Groups each run of text and non-icon inline elements in one span. */
  private buttonContent(content: (string | TesselaneTreeElement)[], cqi: TesselaneCqiContext): (string | TesselaneTreeElement)[] {
    const isIcon = (piece: string | TesselaneTreeElement) => typeof piece !== "string" && piece.classes.includes("ui-icon");
    if (content.every((piece) => typeof piece === "string" || isIcon(piece))) return content;
    const output: (string | TesselaneTreeElement)[] = [];
    let run: (string | TesselaneTreeElement)[] = [];
    const flush = () => {
      // A lone element is one flex item already.
      if (run.length > 1 && run.some((piece) => typeof piece !== "string")) output.push(this.element("inline", "span", [], cqi, { content: run }));
      else output.push(...run);
      run = [];
    };
    for (const piece of content) {
      if (isIcon(piece)) {
        flush();
        output.push(piece);
      } else {
        run.push(piece);
      }
    }
    flush();
    return output;
  }

  private formElement(node: Node, name: keyof typeof formTags, index: string, context: WidthContext): TesselaneTreeElement {
    this.forms = true;
    let resolved: ReturnType<typeof resolveFormAttributes>;
    try {
      resolved = resolveFormAttributes(name, htmlAttributes(node.attributes), node.classes, this.options.keepClass);
    } catch (error) {
      throw new TesselaneDomSyntaxError(node.line, `${name}: ${(error as Error).message}`);
    }
    const { attributes, classes } = resolved;
    const cqi = this.referenceOf(context, undefined, node.line, undefined);
    const tag = formTags[name];
    const checkable = name === "Checkbox" || name === "Radio";
    const labelable = checkable || name === "Input" || name === "Textarea" || name === "Select";
    const autoLabel = labelable && node.text !== undefined;
    if (autoLabel && attributes.type === "hidden") {
      throw new TesselaneDomSyntaxError(node.line, "Input: hidden controls cannot have a label.");
    }
    const phrasing = () => node.inline
      ? { content: node.inline.map(piece => typeof piece === "string" ? piece : this.inline(piece, node.line, cqi)) }
      : node.text === undefined ? {} : { text: node.text };

    const textAreaValue = name === "Textarea" ? attributes.value : undefined;
    if (name === "Textarea") delete attributes.value;
    const optionText = name === "Option" && node.text !== undefined
      ? (attributes.value === undefined ? optionLabel(node.text) : node.text)
      : undefined;
    const structured = name === "Option" || name === "Optgroup" || name === "Hr";
    const element = this.element(structured ? "inline" : "ui", tag, classes, cqi, {
      line: node.line,
      attributes,
      classes: structured ? [] : ["ui", "ui-" + name.toLowerCase()],
      ...(autoLabel && Object.hasOwn(attributes, bindingPrefix + "type") ? { autoLabel: true as const } : {}),
      ...(name === "Label" || name === "Legend" ? phrasing() : {}),
      ...((textAreaValue ?? optionText) === undefined ? {} : { text: textAreaValue ?? optionText }),
    }, () => this.contents(node.children, context));
    if (name === "Select") {
      const value = selectInitialValue(element);
      if (value !== undefined) element.selectValue = value;
    }
    if (!formBoundaries.has(name)) return element;
    const labelText = autoLabel ? this.element("inline", "span", [], cqi, phrasing()) : undefined;
    const child = labelText ? this.element("inline", "label", [], cqi, {
      classes: ["ui-auto-label"],
      ...(checkable ? { attributes: { "data-tsl-checkable": "" } } : {}),
      children: checkable ? [element, labelText] : [labelText, element],
    }) : element;
    return this.element("component", "div", [], cqi, {
      line: node.line,
      classes: ["cmp-ui"],
      attributes: { [tesselaneStructure.attributes.index]: index },
      children: [child],
    });
  }

  private media(node: Node, attributes: Record<string, string>, cqi: TesselaneCqiContext): TesselaneTreeElement {
    try {
      let forced: MediaKind | undefined;
      const classes = node.classes.filter(token => {
        if (!token.startsWith("kind-") || this.options.keepClass?.(token)) return true;
        const value = token.slice(5);
        if (forced || (value !== "image" && value !== "video" && value !== "audio")) {
          throw new Error("Media accepts one kind-image, kind-video, or kind-audio token.");
        }
        forced = value;
        return false;
      });
      const resolve = this.options.resolveMediaAsset;
      const media = mediaSelection(node.mediaSource, attributes.src, forced, resolve);
      const { asset, kind } = media;
      const tag = kind === "image" ? "img" : kind;
      const applied = applyMediaAttributeUtilities(classes, kind, attributes, this.options.keepClass);
      if (kind === "image" && node.mediaSource === undefined) attributes.alt ??= applied.attributes[0].alt ?? "";
      Object.assign(attributes, applied.attributes[0]);
      if ("url" in asset) attributes.src = asset.url;
      finishMediaAttributes(attributes, kind);
      if (kind === "image") Object.assign(attributes, imageDimensions(asset, attributes));
      if (attributes.poster !== undefined) {
        attributes.poster = mediaSource(attributes.poster, resolve, "image").asset.url;
      }
      const element = this.element("ui", tag, applied.classes, cqi, {
        line: node.line, classes: ["ui", "ui-media"], attributes,
      });
      if (!("pc" in media) || !media.pc) return element;
      const source = this.element("inline", "source", [], cqi, {
        attributes: {
          media: `(min-width: ${this.options.mediaBreakpoint ?? defaultPcBreakpoint})`,
          srcset: media.pc.url.replaceAll(",", "%2C"),
          ...imageDimensions(media.pc),
        },
      });
      return this.element("inline", "picture", [], cqi, {
        attributes: { "data-tsl-media": "" }, children: [source, element],
      });
    } catch (error) {
      throw new TesselaneDomSyntaxError(node.line, `Media: ${(error as Error).message}`);
    }
  }

  private icon(
    name: string, classes: readonly string[], line: number, cqi: TesselaneCqiContext,
    attributes: Record<string, string> = {}
  ): TesselaneTreeElement {
    if (!iconNamePattern.test(name)) throw new TesselaneDomSyntaxError(line, invalidIconName);
    const resolve = this.options.resolveIcon;
    if (!resolve) {
      throw new TesselaneDomSyntaxError(line, "Icon requires a static Vite-compiled template.");
    }
    const icon = resolve(name);
    if (!icon) throw new TesselaneDomSyntaxError(line, `Unknown Lucide Icon ${JSON.stringify(name)}.`);
    const unsupported = Object.keys(attributes).find(attribute =>
      !/^(?:id|role|aria-[a-z][\w-]*|data-[a-z][\w-]*)$/.test(attribute)
    );
    if (unsupported) throw new TesselaneDomSyntaxError(line, `Icon does not support the ${unsupported} attribute.`);
    let cssClasses: string[];
    try {
      cssClasses = applyInlineAttributeUtilities(classes, "svg", this.options.keepClass).classes;
    } catch (error) {
      throw new TesselaneDomSyntaxError(line, `Icon: ${(error as Error).message}`);
    }
    this.icons = true;
    const [size, shapes] = icon;
    return this.element("ui", "svg", cssClasses, cqi, {
      line,
      classes: ["ui", "ui-icon"],
      attributes: iconAttributes(size, attributes),
      children: shapes.map(([tag, attributes]) => this.element("inline", tag, [], cqi, { attributes })),
    });
  }

  /**
   * Text fragments and named functions share the same classification
   * (same resolver, aggregation, and cqi reference as its component). It
   * creates no column, row, wrapper, or container.
   */
  private inline(piece: Exclude<TesselaneDomInline, string>, line: number, cqi: TesselaneCqiContext): TesselaneTreeElement {
    if (piece.kind === "icon") return this.icon(piece.name, piece.classes, line, cqi);
    if (piece.kind === "br" || piece.kind === "wbr") {
      const responsive = piece.kind === "br" ? piece.responsive : undefined;
      if (responsive) this.responsiveBreaks = true;
      return this.element("inline", piece.kind, [], cqi, {
        line,
        ...(responsive ? { attributes: { "data-tsl-break": responsive } } : {}),
      });
    }
    const tag = piece.kind ?? "span";
    let applied: ReturnType<typeof applyInlineAttributeUtilities>;
    try {
      applied = applyInlineAttributeUtilities(piece.classes, tag, this.options.keepClass);
    } catch (error) {
      throw new TesselaneDomSyntaxError(line, (error as Error).message);
    }
    const attributes = applied.attributes[0];
    if (tag === "a") this.linkAttributes(attributes, line);
    if (tag === "data" && attributes.value === undefined) {
      throw new TesselaneDomSyntaxError(line, "Data requires value-... or value-[...].");
    }
    if (tag === "bdo" && attributes.dir === undefined) {
      throw new TesselaneDomSyntaxError(line, "Bdo requires dir-ltr or dir-rtl.");
    }
    if (tag === "time" && attributes.datetime === undefined && (piece.text === undefined || !validDatetime(piece.text, true))) {
      throw new TesselaneDomSyntaxError(line, "Time without datetime requires plain text in a valid HTML date, time, or duration format.");
    }
    if (piece.kind === "ruby") {
      const reading = this.element("inline", "rt", [], cqi, { text: piece.reading, line });
      return this.element("inline", tag, applied.classes, cqi, { content: [piece.text, reading], line });
    }
    return this.element("inline", tag, applied.classes, cqi, {
      ...(piece.kind ? tag === "a" ? { classes: ["ui", "ui-link"] } : {} : { classes: ["ui-inline"] }),
      attributes,
      ...("content" in piece && piece.content
        ? { content: piece.content.map(child => typeof child === "string" ? child : this.inline(child, line, cqi)) }
        : { text: piece.text }),
      line,
    });
  }

}

/** Builds the TESSELANE element tree for a parsed template. */
export function buildTesselaneTree(
  document: TesselaneDomDocument,
  options: BuildTesselaneTreeOptions = {}
): TesselaneTree {
  const builder = new TreeBuilder(options);
  const children = options.fragment ? builder.fragment(document.children) : builder.document(document.children);
  const headings: TesselaneTreeElement[] = [];
  const manual = new Map<string, TesselaneTreeElement>();
  function visit(element: TesselaneTreeElement) {
    if (element.headingAnchor !== undefined) headings.push(element);
    const id = element.attributes.id;
    if (id !== undefined) {
      const previous = manual.get(id);
      if (previous && (previous.classes.includes("ui-heading") || element.classes.includes("ui-heading"))) {
        throw new TesselaneDomSyntaxError(element.line ?? 1, `Duplicate explicit heading ID ${JSON.stringify(id)}.`);
      }
      manual.set(id, element);
    }
    for (const child of element.children) visit(child);
  }
  for (const child of children) visit(child);
  const ids = allocateHeadingIds(headings.map(heading => heading.headingAnchor ?? ""), new Set(manual.keys()));
  headings.forEach((heading, index) => { heading.attributes.id = ids[index]; });
  return {
    kind: "tesselane-tree",
    version: 1,
    ...(headings.length ? { headingAnchors: true } : {}),
    ...(builder.responsiveBreaks ? { responsiveBreaks: true } : {}),
    ...(builder.icons ? { icons: true } : {}),
    ...(builder.buttons ? { buttons: true } : {}),
    ...(builder.links ? { links: true } : {}),
    ...(builder.lists ? { lists: true } : {}),
    ...(builder.tables ? { tables: true } : {}),
    ...(builder.forms ? { forms: true } : {}),
    children,
  };
}
