import { allowsDynamicAttribute, bindingPrefix, isDynamicEvent, isSlotText, slotIndex } from "./template-slots.js";
import { bracketedFormToken, isExplicitFormAttribute } from "./form-attributes.js";
import { formPlacementError, formText, formTextError, isFormElement } from "./form.js";
import { iconNamePattern, invalidIconName } from "./icon.js";
import { inlineText, parseInline } from "./inline.js";
import type { TesselaneDomInline } from "./inline.js";
export type { TesselaneDomInline } from "./inline.js";

/** UI-independent, indentation-based TESSELANE DOM syntax. */
export interface TesselaneDomElement {
  kind: "element";
  name: string;
  /** Quoted asset specification for Media. */
  mediaSource?: string;
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  wrapper?: { tag: "div" | "article" | "aside" | "nav"; flow: "stack" | "inline" };
  /** `List[]` / `List[ul]` / `List[ol]` / `List[dl]`: the list element (the kind token is not a class). */
  list?: { tag: "ul" | "ol" | "dl" };
  line: number;
  attributes: Record<string, string>;
  classes: string[];
  /** Plain text and inline base text joined, without annotations. */
  text?: string;
  /**
   * The text as pieces when it has inline markup
   * (`"a {[font-bold]b} c"` → `"a "`, `{ classes, text: "b" }`, `" c"`).
   */
  inline?: TesselaneDomInline[];
  children: TesselaneDomElement[];
  gridRows: string[][];
}

export interface TesselaneDomDocument {
  kind: "document";
  children: TesselaneDomElement[];
}

export class TesselaneDomSyntaxError extends SyntaxError {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`TESSELANE DOM: line ${line}: ${message}`);
    this.name = "TesselaneDomSyntaxError";
    this.line = line;
  }
}

const isLayout = (name: string) => /^Layout[1-9]\d*$/.test(name);
const isRegion = (name: string) => /^R[1-9]\d*$/.test(name);
const uiNames = new Set(["Heading", "Detail", "Media", "Button", "Icon", "Link"]);
/** UI elements whose text may contain inline utility text. */
const textUiNames = new Set(["Heading", "Detail", "Button", "Link"]);
/** Containers whose quoted text is a Detail (`Li[] "x"` is `Li[]` + `Detail[] "x"`). */
const shorthandNames = new Set(["Li", "Dt", "Dd", "Th", "Td", "Caption"]);
/** The table structure elements and the parents each may be written under. */
const tableParents: Readonly<Record<string, readonly string[]>> = {
  Caption: ["Table"], Colgroup: ["Table"], Thead: ["Table"], Tbody: ["Table"], Tfoot: ["Table"],
  Tr: ["Table", "Thead", "Tbody", "Tfoot"], Th: ["Tr"], Td: ["Tr"], Col: ["Colgroup"],
};
const textless = new Set(["Wrapper", "List", "Table", "Thead", "Tbody", "Tfoot", "Tr", "Colgroup", "Col"]);
const tableRank: Readonly<Record<string, number>> = { Caption: 0, Colgroup: 1, Thead: 2, Tbody: 3, Tr: 3, Tfoot: 4 };

const attributes = new Set(["maxWidth", "id", "title", "role", "tabIndex"]);

function fail(line: number, message: string): never {
  throw new TesselaneDomSyntaxError(line, message);
}

function quoted(source: string, line: number): [string, string] {
  const match = source.match(/^"(?:[^"\\]|\\.)*"/);
  if (!match) fail(line, "Expected a complete double-quoted string.");

  try {
    return [JSON.parse(match[0]), source.slice(match[0].length)];
  } catch {
    return fail(line, "Invalid string escape; use JSON string escapes.");
  }
}

function parseTokens(
  source: string,
  node: TesselaneDomElement,
  allowClasses: boolean, dynamic: boolean
): void {
  let rest = source.trim();

  while (rest) {
    const attribute = rest.match(/^([A-Za-z][\w-]*)\s*=\s*/);
    if (attribute) {
      const [value, tail] = quoted(rest.slice(attribute[0].length), node.line);
      const mediaAttribute = node.name === "Media" && /^(?:src|alt|width|height|loading|decoding|autoplay|muted|loop|controls|playsinline|poster|preload|fetchpriority)$/i.test(attribute[1]);
      const formAttribute = isFormElement(node.name) && isExplicitFormAttribute(attribute[1]);
      const name = mediaAttribute || formAttribute ? attribute[1].toLowerCase()
        : attribute[1] === "tabindex" ? "tabIndex" : attribute[1];
      const blockAttribute = node.name === "Link" && ["href", "target", "rel"].includes(name) ||
        node.name === "Button" && ["disabled", "type", "name", "value"].includes(name) ||
        node.name === "List" && name === "type" ||
        node.name === "Li" && name === "value";
      const binding = dynamic ? slotIndex(value) : undefined;
      if (binding !== undefined && !allowsDynamicAttribute(node.name, name) && !isDynamicEvent(name) &&
          !(formAttribute && !["id", "tabindex"].includes(name))) {
        fail(node.line, `Unsupported dynamic attribute ${name} on ${node.name}.`);
      }
      if (
        binding === undefined &&
        !((node.name === "Wrapper" || node.name === "List") && name === "class") &&
        !attributes.has(name) &&
        !blockAttribute &&
        !mediaAttribute &&
        !formAttribute &&
        !/^(?:aria|data)-[a-z][a-z\d-]*$/.test(name)
      ) {
        fail(node.line, `Unsupported DOM attribute ${name}.`);
      }
      // TESSELANE writes its own structure and style identifiers.
      if (/^data-tsl-/.test(name)) {
        fail(node.line, `Attribute ${name} is reserved by TESSELANE.`);
      }
      if (Object.hasOwn(node.attributes, name)) {
        fail(node.line, `Duplicate attribute ${name}.`);
      }
      if (dynamic && binding === undefined && isSlotText(value)) fail(node.line, "A dynamic attribute needs a single expression with no surrounding text.");
      if (tail && !/^\s/.test(tail)) {
        fail(node.line, "Attributes must be separated by whitespace.");
      }
      node.attributes[name] = value;
      rest = tail.trimStart();
      continue;
    }

    if (!allowClasses) fail(node.line, "Expected a quoted attribute or text.");
    const formToken = isFormElement(node.name) ? bracketedFormToken(rest) : undefined;
    if (formToken) {
      node.classes.push(formToken);
      rest = rest.slice(formToken.length).trimStart();
      continue;
    }
    const token = rest.match(/^(?:[^\s[\]"=]+|\[(?:[^[\]"'\\]|\\.|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')+\])+/)?.[0];
    // Attributes use double-quoted JSON. Arbitrary class values can contain
    // CSS quotes and spaces, including paths with spaces inside url().
    const shape = token?.replace(/\[(?:[^[\]"'\\]|\\.|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')+\]/g, "[x]");
    if (!token || !shape || !/^\s|^$/.test(rest.slice(token.length)) ||
      (/[[\]]/.test(shape) && !/^[^\s[\]]+(?:(?<=[-/:])\[x\](?=$|[/:])|[^\s[\]])*$/.test(shape))) {
      fail(node.line, "Invalid attribute or class token.");
    }
    node.classes.push(token);
    rest = rest.slice(token.length).trimStart();
  }
}

function parseElement(source: string, line: number, dynamic: boolean): TesselaneDomElement {
  const prefix = source.match(/^([A-Za-z][\w-]*|[+-][\w-]*)\[/);
  if (!prefix || (!/^(?:Section|Heading[0-9]*|Detail|Media|Button|Icon|Link|List|Li|Dt|Dd|Table|Caption|Thead|Tbody|Tfoot|Tr|Th|Td|Colgroup|Col|Wrapper|Layout[1-9]\d*|R[1-9]\d*|[+-][\w-]*)$/.test(prefix[1]) &&
      !isFormElement(prefix[1]) && !(dynamic && prefix[1] === "TesselaneSlot"))) fail(line, "Unknown element or missing brackets.");

  const spelling = prefix[1];
  if (spelling === "Heading") fail(line, "Heading[] was removed. Write Heading2[] to retain the same level.");
  if (spelling === "Wrapper") fail(line, "Wrapper[] was removed. Write +[] for a stacked div wrapper.");

  let closing = -1;
  let quote = "";
  let escaped = false;
  let depth = 1;
  for (let i = prefix[0].length; i < source.length; i++) {
    const character = source[i];
    if (escaped) { escaped = false; continue; }
    if (character === "\\" && (quote || depth > 1)) { escaped = true; continue; }
    if (quote) {
      if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || (depth > 1 && character === "'")) { quote = character; continue; }
    if (character === "[") depth++;
    if (character === "]" && --depth === 0) { closing = i; break; }
  }
  if (closing < 0) fail(line, "Missing closing bracket.");

  const heading = spelling.startsWith("Heading");
  if (heading && !/^Heading[1-6]$/.test(spelling)) {
    fail(line, `Invalid heading level in ${spelling}; use Heading1 through Heading6.`);
  }
  let wrapper: TesselaneDomElement["wrapper"];
  if (/^[+-]list$/.test(spelling)) {
    fail(line, `${spelling}[] was removed. Write List[] (or List[ol] / List[dl]) and put each item in Li[] (Dt[] / Dd[]): ` +
      `${spelling}[gap-4] with +[] items becomes List[${spelling.startsWith("-") ? "flex flex-row " : ""}gap-4] with Li[] items.`);
  }
  if (/^[+-]/.test(spelling)) {
    const tag = spelling.slice(1);
    if (tag !== "" && tag !== "article" && tag !== "aside" && tag !== "nav") {
      fail(line, `Unsupported wrapper tag ${tag}; omit the tag or use article, aside, or nav.`);
    }
    wrapper = { tag: tag || "div", flow: spelling.startsWith("-") ? "inline" : "stack" };
  }

  const node: TesselaneDomElement = {
    kind: "element", name: wrapper ? "Wrapper" : heading ? "Heading" : spelling, line,
    ...(heading ? { headingLevel: Number(spelling.slice(7)) as TesselaneDomElement["headingLevel"] } : {}),
    ...(wrapper ? { wrapper } : {}),
    attributes: {}, classes: [], children: [], gridRows: [],
  };
  parseTokens(source.slice(prefix[0].length, closing), node, true, dynamic);
  if (node.name === "List") {
    // ul / ol / dl choose the element; they are not CSS classes.
    const kinds = node.classes.filter((token): token is "ul" | "ol" | "dl" => token === "ul" || token === "ol" || token === "dl");
    if (new Set(kinds).size > 1) fail(line, `List takes one kind (ul, ol, or dl), not ${[...new Set(kinds)].join(" and ")}.`);
    node.list = { tag: kinds[0] ?? "ul" };
    node.classes = node.classes.filter((token) => token !== "ul" && token !== "ol" && token !== "dl");
  }
  const tail = source.slice(closing + 1).trim();
  // Preserve the class hook of existing signed grouping expressions.
  if (wrapper) {
    node.classes = node.classes.map((name) => /^[a-z]{1,3}\/[a-z]{1,3}$/.test(name) ? "row-" + name : name);
  }
  if (node.name === "Media" && tail.startsWith('"')) {
    const [mediaSource, remaining] = quoted(tail, line);
    if (remaining.trim()) fail(line, "Unexpected content after the Media source.");
    if (node.attributes.src !== undefined) fail(line, "Media cannot combine src with a quoted source.");
    if (/\{(?:[A-Za-z][\w-]*)?\[/.test(mediaSource)) fail(line, "Inline text is supported in Heading, Detail, and Button.");
    if (!mediaSource || (!/[/.:?]/.test(mediaSource) && !node.classes.some(token => /^kind-(?:image|video|audio)$/.test(token)))) {
      fail(line, "Media requires a filename, path, or URL.");
    }
    node.mediaSource = mediaSource;
  } else if (tail.startsWith('"')) {
    const [text, remaining] = quoted(tail, line);
    if (remaining.trim()) fail(line, "Unexpected content after text.");
    node.text = text;
    if (node.name === "Icon" && !iconNamePattern.test(text)) fail(line, invalidIconName);
    const inline = node.name === "Icon" ? undefined : parseInline(tail.slice(1, tail.length - remaining.length - 1), line);
    if (inline) {
      if (!textUiNames.has(node.name) && !shorthandNames.has(node.name) && !formText.has(node.name)) {
        fail(line, node.name === "Option" ? "Option accepts plain text only." : "Inline text is supported in Heading, Detail, Button, Link, and the text of Li, Dt, Dd, Th, Td, and Caption.");
      }
      node.inline = inline;
      node.text = inlineText(inline);
    }
  } else {
    parseTokens(tail, node, false, dynamic);
  }
  if (dynamic) {
    if (node.classes.some(isSlotText)) fail(line, "Dynamic CSS Utility is unsupported; use fixed classes on separate templates.");
    for (const [name, value] of Object.entries(node.attributes)) {
      const slot = slotIndex(value);
      if (slot === undefined) continue;
      if (name === "id" && node.name === "Heading") fail(line, "Use a static explicit Heading ID or an automatic ID.");
      if (["Option", "Optgroup", "Hr", "Media", "Icon", "TesselaneSlot"].includes(node.name) ||
          node.name === "Select" && name === "multiple") {
        fail(line, `Unsupported dynamic attribute ${name} on ${node.name}.`);
      }
      if (node.classes.some(token => token === name || token.startsWith(name + "-"))) {
        fail(line, `Dynamic attribute ${name} conflicts with a static utility.`);
      }
      delete node.attributes[name];
      node.attributes[bindingPrefix + name] = String(slot);
    }
    if (node.mediaSource && isSlotText(node.mediaSource)) fail(line, "Media requires a static source.");
    if (node.name === "Option" && node.text && isSlotText(node.text)) fail(line, "Option requires static text.");
  }
  const formError = isFormElement(node.name) && formTextError(node);
  if (formError) fail(line, formError);
  if (node.name === "Icon" && node.text === undefined) fail(line, invalidIconName);
  if (node.attributes.class !== undefined) {
    node.classes.push(...node.attributes.class.split(/\s+/).filter(Boolean));
    delete node.attributes.class;
  }
  if (node.name === "Wrapper" && node.text !== undefined) {
    fail(line, "Wrapper cannot contain text; put text in a UI element.");
  }
  if (node.name === "List" && node.text !== undefined) {
    fail(line, node.list?.tag === "dl"
      ? "List cannot contain text; write its terms and descriptions as Dt[] and Dd[]."
      : "List cannot contain text; write its items as Li[].");
  }
  if (textless.has(node.name) && node.name !== "Wrapper" && node.name !== "List" && node.text !== undefined) {
    fail(line, `${node.name} cannot contain text; ${node.name === "Col" || node.name === "Colgroup" ? "columns hold no content" : "put text in Th[] or Td[]"}.`);
  }
  // The quoted text of an item or a cell is its first Detail.
  if (shorthandNames.has(node.name) && node.text !== undefined) {
    node.children.push({
      kind: "element", name: "Detail", line, attributes: {}, classes: [], text: node.text,
      ...(node.inline ? { inline: node.inline } : {}), children: [], gridRows: [],
    });
    delete node.text;
    delete node.inline;
  }
  // maxWidth is a static pixel width (it is also the cqi reference of the
  // columns inside): no units, variables, or auto.
  const maxWidth = node.attributes.maxWidth;
  if (maxWidth !== undefined && (
    !(node.name === "Section" || isLayout(node.name) || isRegion(node.name)) ||
    !/^\d+(?:\.\d+)?$/.test(maxWidth) ||
    !Number.isFinite(Number(maxWidth)) || Number(maxWidth) <= 0 || Number(maxWidth) > 100000
  )) {
    fail(line, "maxWidth requires a positive pixel number (such as \"1280\") on Section, LayoutN, or RN.");
  }
  return node;
}

function validateGrid(node: TesselaneDomElement): void {
  if (!node.gridRows.length) {
    const regions = node.children.filter(child => isRegion(child.name));
    if (new Set(regions.map(child => child.name)).size !== regions.length) {
      fail(node.line, "Duplicate region in standard layout.");
    }
    return;
  }
  const columns = node.gridRows[0].length;
  const positions = new Map<string, number[][]>();
  node.gridRows.forEach((row, y) => {
    if (row.length !== columns) fail(node.line, "Grid rows must have equal column counts.");
    row.forEach((id, x) => {
      if (id === ".") return;
      const cells = positions.get(id) ?? [];
      cells.push([y, x]);
      positions.set(id, cells);
    });
  });
  for (const [id, cells] of positions) {
    const ys = cells.map(([y]) => y);
    const xs = cells.map(([, x]) => x);
    const height = Math.max(...ys) - Math.min(...ys) + 1;
    const width = Math.max(...xs) - Math.min(...xs) + 1;
    if (height * width !== cells.length) {
      fail(node.line, `Grid area ${id} must form one rectangle.`);
    }
  }
  const assigned = new Set<string>();
  for (const child of node.children) {
    if (!isRegion(child.name)) continue;
    const id = child.name.slice(1);
    if (!positions.has(id)) fail(child.line, `Grid area ${id} does not exist.`);
    if (assigned.has(id)) fail(child.line, `Duplicate region R${id}.`);
    assigned.add(id);
  }
  for (const id of positions.keys()) {
    if (!assigned.has(id)) fail(node.line, `Grid area ${id} needs a matching R${id}.`);
  }
}

/** HTML parent/child rules that need only the parent: lists, tables, UI, Link. */
function validateChild(node: TesselaneDomElement, parent: TesselaneDomElement | undefined): void {
  const line = node.line;
  const parentName = parent?.name;
  const listTag = parent?.list?.tag;
  if (node.name === "Li" && !(parentName === "List" && listTag !== "dl")) {
    fail(line, "Li must be a direct child of List[] (ul) or List[ol].");
  }
  if ((node.name === "Dt" || node.name === "Dd") && !(parentName === "List" && listTag === "dl")) {
    fail(line, `${node.name} must be a direct child of List[dl].`);
  }
  if (parentName === "List") {
    if (listTag === "dl" && node.name !== "Dt" && node.name !== "Dd") {
      fail(line, "List[dl] contains only Dt[] and Dd[]; put UI elements and wrappers inside them.");
    }
    if (listTag !== "dl" && node.name !== "Li") {
      fail(line, `List[${listTag}] contains only Li[] items; put UI elements and wrappers inside an Li[].`);
    }
  }
  const tableParent = tableParents[node.name];
  if (tableParent && !tableParent.includes(parentName ?? "")) {
    fail(line, `${node.name} must be a direct child of ${tableParent.map((name) => name + "[]").join(", ").replace(/, ([^,]*)$/, " or $1")}.`);
  }
  if (parentName && (parentName === "Table" || /^(?:Thead|Tbody|Tfoot|Tr|Colgroup)$/.test(parentName)) && !tableParent?.includes(parentName)) {
    const allowed = parentName === "Table" ? "Caption[], Colgroup[], Thead[], Tbody[], Tr[], and Tfoot[]"
      : parentName === "Tr" ? "Th[] and Td[]" : parentName === "Colgroup" ? "Col[]" : "Tr[]";
    fail(line, `${parentName} contains only ${allowed}; put content in Th[] or Td[].`);
  }
  if (parent && uiNames.has(parentName ?? "")) {
    if (parentName !== "Link") {
      fail(line, `${parentName}: Direct child elements are unsupported. Write both elements as siblings, optionally inside +[].`);
    }
    if (parent.text !== undefined) fail(line, "A Link with text cannot also have children; write the content as children only.");
  }
}

/** `dl` content: one or more Dt followed by one or more Dd, repeated. */
function validateDescriptionList(node: TesselaneDomElement): void {
  const children = node.children;
  if (!children.length) return;
  if (children[0].name !== "Dt") fail(children[0].line, "List[dl] must start with a Dt[] before its Dd[].");
  const last = children[children.length - 1];
  if (last.name !== "Dd") fail(last.line, "Each Dt[] in List[dl] needs a following Dd[].");
}

/** Table content: Caption? Colgroup* Thead? (Tbody* | Tr+) Tfoot?. */
function validateTable(node: TesselaneDomElement): void {
  let rank = -1;
  const seen = new Set<string>();
  for (const child of node.children) {
    const childRank = tableRank[child.name];
    if (childRank < rank) {
      fail(child.line, `${child.name}[] is out of order; a Table is Caption, Colgroup, Thead, Tbody or Tr, then Tfoot.`);
    }
    if ((child.name === "Caption" || child.name === "Thead" || child.name === "Tfoot") && seen.has(child.name)) {
      fail(child.line, `A Table has at most one ${child.name}[].`);
    }
    if ((child.name === "Tr" && seen.has("Tbody")) || (child.name === "Tbody" && seen.has("Tr"))) {
      fail(child.line, "Do not mix Tbody[] with Tr[] written directly under Table; put those rows in a Tbody[].");
    }
    seen.add(child.name);
    rank = childRank;
  }
}

/** Th and Dt: no heading or sectioning content (article, aside, nav) inside. */
function validateHeadingFree(owner: TesselaneDomElement, node: TesselaneDomElement): void {
  for (const child of node.children) {
    if (child.name === "Heading") fail(child.line, `${owner.name} cannot contain a heading; use Detail[] (for example Detail[font-bold]).`);
    if (child.wrapper && child.wrapper.tag !== "div") {
      fail(child.line, `${owner.name} cannot contain sectioning content (+${child.wrapper.tag}[]); use a plain +[] wrapper.`);
    }
    validateHeadingFree(owner, child);
  }
}

/** A caption cannot contain a table. */
function validateTableFree(node: TesselaneDomElement): void {
  for (const child of node.children) {
    if (child.name === "Table") fail(child.line, "Caption cannot contain a Table.");
    validateTableFree(child);
  }
}

export { isLayout as isTesselaneDomLayout, isRegion as isTesselaneDomRegion };
export const tesselaneDomUiNames: ReadonlySet<string> = uiNames;

export function parseTesselaneDom(source: string, dynamic = false): TesselaneDomDocument {
  const document: TesselaneDomDocument = { kind: "document", children: [] };
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const stack: { indent: number; node: TesselaneDomElement; inForm: boolean }[] = [];
  const all: TesselaneDomElement[] = [];
  let baseline: number | undefined;
  let unit: number | undefined;

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    const line = index + 1;
    if (!raw.trim()) continue;
    const whitespace = raw.match(/^\s*/)?.[0] ?? "";
    if (/[^ ]/.test(whitespace)) fail(line, "Indentation must use spaces, not tabs.");
    baseline ??= whitespace.length;
    const indent = whitespace.length - baseline;
    if (indent < 0) fail(line, "Indentation precedes the template baseline.");
    if (indent > 0) unit ??= indent;
    if (unit !== undefined && indent % unit !== 0) fail(line, "Inconsistent indentation width.");
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack.at(-1);
    if (indent > 0 && (!parent || indent !== parent.indent + (unit ?? 0))) {
      fail(line, "Indentation must increase by one level.");
    }
    if (parent?.node.name === "Media" || parent?.node.name === "Icon" || parent?.node.name === "Col") {
      fail(line, parent.node.name + " cannot have children.");
    }
    const content = raw.trim();
    if (content.startsWith('"')) {
      if (!parent || !isLayout(parent.node.name)) fail(line, "Grid rows must be direct children of Layout.");
      if (parent.node.children.length) fail(line, "Grid rows must precede elements.");
      const [row, tail] = quoted(content, line);
      if (tail.trim() !== ",") fail(line, "Grid rows must end with a comma.");
      const cells = row.trim().split(/\s+/);
      if (!cells.every((id) => /^[1-9]\d*$/.test(id) || id === ".")) {
        fail(line, "Grid cells must be positive area IDs or a dot.");
      }
      parent.node.gridRows.push(cells);
      continue;
    }
    const node = parseElement(content, line, dynamic);
    if (node.name === "TesselaneSlot" && (
      slotIndex(node.text ?? "") === undefined || node.classes.length || Object.keys(node.attributes).length ||
      parent && !["Wrapper", "Section", "Li", "Dd", "Td"].includes(parent.node.name) &&
      !isLayout(parent.node.name) && !isRegion(parent.node.name)
    )) fail(line, "A React child requires a normal content position, outside interactive and strict HTML structures.");
    if (parent?.node.name === "TesselaneSlot") fail(line, "A React child cannot have DSL children.");
    const formError = formPlacementError(node, parent?.node, parent?.inForm ?? false);
    if (formError) fail(line, formError);
    if (node.name === "Section" && parent) {
      fail(line, "Section must be at the top level.");
    }
    if (isRegion(node.name) && (!parent || !isLayout(parent.node.name))) {
      fail(line, "Regions must be direct children of Layout.");
    }
    validateChild(node, parent?.node);
    (parent?.node.children ?? document.children).push(node);
    all.push(node);
    stack.push({ indent, node, inForm: node.name === "Form" || (parent?.inForm ?? false) });
  }
  for (const node of all) {
    if (isLayout(node.name)) validateGrid(node);
    if (node.name === "List" && node.list?.tag === "dl") validateDescriptionList(node);
    if (node.name === "Table") validateTable(node);
    if (node.name === "Th" || node.name === "Dt") validateHeadingFree(node, node);
    if (node.name === "Caption") validateTableFree(node);
  }
  return document;
}

export {
  buildTesselaneTree,
  tesselaneStructure,
} from "./structure.js";

export type {
  BuildTesselaneTreeOptions,
  TesselaneClassification,
  TesselaneClassifier,
  TesselaneComponentType,
  TesselaneCqiContext,
  TesselaneRole,
  TesselaneTree,
  TesselaneTreeElement,
} from "./structure.js";

export {
  acceptsAttribute,
  applyAttributeUtilities,
  attributeTargets,
  attributeUtilities,
  booleanAttributes,
  isAttributeUtility,
} from "./attribute-utilities.js";
export type { AppliedAttributeUtilities, AttributeUtility } from "./attribute-utilities.js";

export { readDynamicAttributes } from "./dynamic-attributes.js";
export { isSlotText, slotPattern } from "./template-slots.js";
export { allocateHeadingIds, headingSlug } from "./heading.js";
