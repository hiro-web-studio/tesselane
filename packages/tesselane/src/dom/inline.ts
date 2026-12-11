import { iconNamePattern, invalidIconName } from "./icon.js";
import { isInlineAttributePrefix, isInlineAttributeUtility } from "./attribute-utilities.js";
import { TesselaneDomSyntaxError } from "./index.js";

const inlineTags = {
  Sup: "sup", Sub: "sub", Strong: "strong", Em: "em", Mark: "mark",
  Code: "code", Small: "small", Del: "del", Ins: "ins", S: "s", B: "b", I: "i", U: "u",
  Abbr: "abbr", Cite: "cite", Q: "q", Dfn: "dfn", Kbd: "kbd", Samp: "samp",
  Var: "var", Time: "time", Data: "data", Bdi: "bdi", Bdo: "bdo", Link: "a",
} as const;
type SemanticInlineTag = (typeof inlineTags)[keyof typeof inlineTags];

type InlineContent =
  | { text: string; content?: never }
  | { text?: never; content: TesselaneDomInline[] };

/** Flat pieces retain their original fields. An embed with children has ordered content. */
export type TesselaneDomInline =
  | string
  | ({ kind?: SemanticInlineTag; classes: string[] } & InlineContent)
  | { kind: "br"; classes: []; text: ""; responsive?: "sp" | "pc" }
  | { kind: "wbr"; classes: []; text: "" }
  | { kind: "icon"; name: string; classes: string[]; text: "" }
  | { kind: "ruby"; classes: string[]; text: string; reading: string };

const maxInlineDepth = 128;
const decode = (raw: string) => raw.includes("\\") ? JSON.parse('"' + raw + '"') as string : raw;
const escapeEnd = (raw: string, offset: number) => offset + (raw[offset + 1] === "u" ? 6 : 2);

function inlineClasses(raw: string, start: number, fail: (message: string) => never): [string[], number] {
  const classes: string[] = [];
  let token = start;
  let depth = 0;
  let quote = "";
  let groupStart = 0;
  let groupEnded = false;
  let hasEquals = false;
  let attributeGroup = false;

  function push(end: number) {
    if (end === token) return;
    const value = decode(raw.slice(token, end));
    if (hasEquals && !isInlineAttributeUtility(value)) fail("Inline text takes classes only. Use supported HTML attribute utilities.");
    classes.push(value);
    hasEquals = false;
    groupEnded = false;
    attributeGroup = false;
  }

  for (let index = start; index < raw.length;) {
    const escaped = raw[index] === "\\";
    const end = escaped ? escapeEnd(raw, index) : index + 1;
    const character = escaped ? decode(raw.slice(index, end)) : raw[index];
    if (depth > 0) {
      if (character === "\\" && escaped && raw[index + 1] === "\\") {
        // A CSS escape protects the next decoded character, including a quote or a bracket.
        index = raw[end] === "\\" ? escapeEnd(raw, end) : end + 1;
        continue;
      }
      // Unicode escapes let authors put literal syntax characters in a value.
      if (escaped && raw[index + 1] === "u") { index = end; continue; }
      if (quote) {
        if (character === quote) quote = "";
      } else if (character === "'" || character === '"') {
        // In an attribute, an apostrophe within a word is literal text.
        if (!(attributeGroup && character === "'" && /[\p{L}\p{N}]/u.test(raw[index - 1]))) quote = character;
      } else if (character === "[") {
        depth++;
      } else if (character === "]" && --depth === 0) {
        if (index === groupStart && !attributeGroup) fail("Invalid attribute or class token.");
        groupEnded = true;
      }
    } else if (!escaped && character === "]") {
      push(index);
      return [classes, end];
    } else if (/\s/.test(character)) {
      push(index);
      token = end;
    } else {
      if (groupEnded && (attributeGroup || (character !== ":" && character !== "/"))) {
        fail("Invalid attribute or class token.");
      }
      if (character === '"') fail("Inline text takes classes only. Use supported HTML attribute utilities.");
      if (character === "=") hasEquals = true;
      if (character === "[" && !escaped) {
        const prefix = decode(raw.slice(token, index));
        if (!/[^ \t][-/:]$/.test(prefix)) fail("Invalid attribute or class token.");
        attributeGroup = isInlineAttributePrefix(prefix);
        groupStart = end;
        depth++;
      }
      groupEnded = false;
    }
    index = end;
  }
  return fail("Inline text needs a closing ] after its classes.");
}

/** Scans a JSON-escaped string once, retaining ordered mixed content. */
export function parseInline(raw: string, line: number): TesselaneDomInline[] | undefined {
  if (!raw.includes("{")) return;
  const fail = (message: string): never => { throw new TesselaneDomSyntaxError(line, message); };
  const opening = /\{([A-Za-z][\w-]*)?\[/y;
  let offset = 0;

  function read(depth: number, parent?: string, insideDfn = false, insideLink = false): TesselaneDomInline[] {
    const pieces: TesselaneDomInline[] = [];
    let plain = offset;
    for (; offset < raw.length;) {
      const character = raw[offset];
      if (character === "\\") { offset = escapeEnd(raw, offset); continue; }
      if (depth && character === "}") {
        if (offset > plain) pieces.push(decode(raw.slice(plain, offset)));
        offset++;
        return pieces;
      }
      opening.lastIndex = offset;
      const match = character === "{" ? opening.exec(raw) : null;
      if (!match) { offset++; continue; }
      if (parent === "Icon") fail("Icon cannot contain nested inline content.");
      if (parent === "Ruby") fail("Ruby cannot contain nested inline content.");
      if (parent === "br" || parent === "wbr") fail(parent + " cannot contain nested inline content.");
      if (depth >= maxInlineDepth) fail("Inline nesting exceeds " + maxInlineDepth + " levels.");
      const name = match[1];
      if (name === "Dfn" && insideDfn) fail("Dfn cannot contain a Dfn descendant.");
      if (name === "Link" && insideLink) fail("Link cannot contain a Link descendant.");
      if (name && name !== "br" && name !== "wbr" && name !== "Ruby" && name !== "Icon" && !Object.hasOwn(inlineTags, name)) {
        fail("Unsupported inline function " + name + ".");
      }

      if (offset > plain) pieces.push(decode(raw.slice(plain, offset)));
      const [classes, end] = inlineClasses(raw, opening.lastIndex, fail);
      offset = end;
      const content = read(depth + 1, name, insideDfn || name === "Dfn", insideLink || name === "Link");
      const text = typeof content[0] === "string" ? content[0] : "";
      if (name === "br") {
        const [responsive] = classes;
        if (content.length) fail("br must be written as {br[]} without utilities or content, or with a single sp or pc mode.");
        if (classes.length > 1 || (classes.length === 1 && responsive !== "sp" && responsive !== "pc")) {
          fail("br accepts only a single sp or pc mode.");
        }
        pieces.push({ kind: "br", classes: [], text: "", ...(responsive === "sp" || responsive === "pc" ? { responsive } : {}) });
      } else if (name === "wbr") {
        if (content.length || classes.length) fail("wbr must be written as {wbr[]} without utilities, attributes or content.");
        pieces.push({ kind: "wbr", classes: [], text: "" });
      } else if (name === "Icon") {
        if (!iconNamePattern.test(text)) fail(invalidIconName);
        pieces.push({ kind: "icon", name: text, classes, text: "" });
      } else if (name === "Ruby") {
        const [base, reading, ...extra] = text.split("=");
        if (!base.trim() || !reading?.trim() || extra.length) {
          fail("Ruby needs non-empty base text and reading separated by exactly one =.");
        }
        pieces.push({ kind: "ruby", classes, text: base, reading });
      } else {
        if (!name && !classes.length) fail("Inline text needs at least one class: {[class]text}.");
        if (!content.length) fail("Inline text cannot be empty.");
        const kind = name === undefined ? {} : { kind: inlineTags[name as keyof typeof inlineTags] };
        pieces.push({ ...kind, classes, ...(content.length === 1 && typeof content[0] === "string" ? { text } : { content }) });
      }
      plain = offset;
    }
    if (depth) fail("Inline text needs a closing }.");
    if (pieces.length && offset > plain) pieces.push(decode(raw.slice(plain, offset)));
    return pieces;
  }

  const pieces = read(0);
  return pieces.length ? pieces : undefined;
}

/** Text in document order. Ruby contributes only the base, and WBR adds no separator. */
export function inlineText(pieces: readonly TesselaneDomInline[], breakText = ""): string {
  const result: string[] = [];
  function visit(content: readonly TesselaneDomInline[]) {
    for (const piece of content) {
      if (typeof piece === "string") result.push(piece);
      else if (piece.kind === "br") result.push(breakText);
      else if ("content" in piece && piece.content) visit(piece.content);
      else if (piece.text) result.push(piece.text);
    }
  }
  visit(pieces);
  return result.join("");
}
