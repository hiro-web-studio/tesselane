/**
 * Attribute utilities: class-like tokens that become fixed HTML attributes
 * (`type-submit` → `type="submit"`, `disabled` → `disabled`). They are
 * resolved while the tree is built, so the runtime parser and the build
 * produce the same attributes, and they never reach the CSS resolver.
 *
 * Block UI keeps the fixed values below. Inline elements opt in to
 * their own attribute allowlist and value validation. Each attribute is written only
 * on an element whose HTML allows it (`targets`), so `target-blank` is never
 * written on a button.
 */

import { validDatetime } from "./datetime.js";
import type { MediaKind } from "./media.js";

export interface AttributeUtility {
  attribute: string;
  /** The attribute value; `""` for a boolean attribute. */
  value: string;
  boolean?: true;
}

const fixed = (attribute: string, values: Record<string, string>) =>
  Object.entries(values).map(([suffix, value]): [string, AttributeUtility] =>
    [`${attribute}-${suffix}`, { attribute, value }]);
const flag = (attribute: string): [string, AttributeUtility] =>
  [attribute, { attribute, value: "", boolean: true }];

export const attributeUtilities: ReadonlyMap<string, AttributeUtility> = new Map([
  ...fixed("type", {
    button: "button", submit: "submit", reset: "reset",
    text: "text", email: "email", password: "password", number: "number",
  }),
  ...fixed("target", { blank: "_blank", self: "_self", parent: "_parent", top: "_top" }),
  ...fixed("loading", { lazy: "lazy", eager: "eager" }),
  ...fixed("decoding", { async: "async", sync: "sync", auto: "auto" }),
  flag("required"),
  flag("disabled"),
  flag("multiple"),
  flag("readonly"),
  flag("reversed"),
]);

/** HTML boolean attributes written by attribute utilities. */
const mediaFlags = ["autoplay", "muted", "loop", "controls", "playsinline"];
export const booleanAttributes: ReadonlySet<string> = new Set([
  ...[...attributeUtilities.values()].filter((utility) => utility.boolean).map((utility) => utility.attribute),
  ...mediaFlags,
]);

/**
 * Attribute values each HTML element accepts (`true`: a boolean attribute).
 * Form elements also apply their type-specific attribute schema.
 */
export const attributeTargets: Readonly<Record<string, Readonly<Record<string, readonly string[] | true>>>> = {
  button: { type: ["button", "submit", "reset"], disabled: true },
  img: { loading: ["lazy", "eager"], decoding: ["async", "sync", "auto"] },
  input: {
    type: ["text", "email", "password", "number"],
    required: true, disabled: true, multiple: true, readonly: true,
  },
  select: { required: true, disabled: true, multiple: true },
  textarea: { required: true, disabled: true, readonly: true },
  a: { target: ["_blank", "_self", "_parent", "_top"] },
  ol: { reversed: true },
  form: { target: ["_blank", "_self", "_parent", "_top"] },
};

export function isAttributeUtility(token: string): boolean {
  return attributeUtilities.has(token);
}

/** True when `tag` accepts this attribute utility. */
export function acceptsAttribute(tag: string, utility: AttributeUtility): boolean {
  const allowed = attributeTargets[tag]?.[utility.attribute];
  return allowed === true ? utility.boolean === true : Array.isArray(allowed) && allowed.includes(utility.value);
}

export interface AppliedAttributeUtilities {
  /** Attributes per candidate element index (first element that accepts each). */
  attributes: Record<string, string>[];
  /** The tokens that are not attribute utilities, in written order. */
  classes: string[];
}

/**
 * Takes the attribute utilities out of `classes` and assigns each to the
 * first of `tags` (for a UI: its UI element; the Cmp-UI takes none) that
 * accepts it. `explicit[i]` holds the attributes already written on element
 * `i`. Throws a message (without the line) for a utility no element
 * accepts, two utilities with different values for one attribute, or a
 * utility that disagrees with an explicit attribute. Repeated tokens are
 * one utility.
 */
export function applyAttributeUtilities(
  classes: readonly string[],
  tags: readonly string[],
  explicit: readonly Readonly<Record<string, string>>[] = []
): AppliedAttributeUtilities {
  return applyUtilities(classes, tags, token => attributeUtilities.get(token), explicit);
}

function applyUtilities(
  classes: readonly string[],
  tags: readonly string[],
  resolve: (token: string) => AttributeUtility | undefined,
  explicit: readonly Readonly<Record<string, string>>[],
  accept = acceptsAttribute,
  repeated: "once" | "all" | "same" = "once"
): AppliedAttributeUtilities {
  const attributes = tags.map((): Record<string, string> => ({}));
  const written = new Map<string, string>();
  const rest: string[] = [];
  for (const token of classes) {
    const utility = resolve(token);
    if (!utility) {
      rest.push(token);
      continue;
    }
    const index = tags.findIndex((tag) => accept(tag, utility));
    if (index < 0) {
      throw new Error(`${token} is not a valid attribute on <${tags.join("> or <")}>.`);
    }
    const previous = written.get(utility.attribute);
    if (previous !== undefined && repeated === "all") throw new Error(`Duplicate ${utility.attribute} attribute utility on <${tags[index]}>.`);
    if (previous !== undefined && previous !== token) {
      throw new Error(`${previous} and ${token} set ${utility.attribute} to different values.`);
    }
    if (previous !== undefined && repeated === "same") throw new Error(`Duplicate ${utility.attribute} attribute utility on <${tags[index]}>.`);
    const existing = explicit[index]?.[utility.attribute];
    if (existing !== undefined && existing !== utility.value) {
      throw new Error(`${token} conflicts with ${utility.attribute}="${existing}".`);
    }
    written.set(utility.attribute, token);
    attributes[index][utility.attribute] = utility.value;
  }
  return { attributes, classes: rest };
}

/**
 * Attribute utilities with an authored value (`href-/about`,
 * `href-[https://example.com]`, `colspan-2`): the element each may be
 * written on and the values it accepts. They resolve only through
 * `applyElementAttributeUtilities`, so other tokens and the inline
 * attribute utilities keep their meaning.
 */
const integer = (min: number, max: number) => (value: string) =>
  /^-?\d{1,10}$/.test(value) && Number(value) >= min && Number(value) <= max;
const valuedUtilities: Readonly<Record<string, { targets: readonly string[]; valid: (value: string) => boolean }>> = {
  "aria-label": { targets: ["button", "a"], valid: (value) => value.trim() !== "" },
  href: { targets: ["a"], valid: (value) => validUrl(value) },
  rel: { targets: ["a"], valid: (value) => /^[A-Za-z][\w-]*(?: +[A-Za-z][\w-]*)*$/.test(value) },
  start: { targets: ["ol"], valid: integer(-2147483648, 2147483647) },
  value: { targets: ["li"], valid: integer(-2147483648, 2147483647) },
  colspan: { targets: ["th", "td"], valid: integer(1, 1000) },
  rowspan: { targets: ["th", "td"], valid: integer(0, 65534) },
  scope: { targets: ["th"], valid: (value) => ["row", "col", "rowgroup", "colgroup"].includes(value) },
  headers: { targets: ["th", "td"], valid: (value) => /^[^\s"'<>`]+(?: +[^\s"'<>`]+)*$/.test(value) },
  span: { targets: ["colgroup", "col"], valid: integer(1, 1000) },
};
const valuedPattern = /^(aria-label|href|rel|start|value|colspan|rowspan|scope|headers|span)-(.+)$/s;

/** True for a fixed or a valued attribute utility of a block element. */
export function isElementAttributeUtility(token: string): boolean {
  return attributeUtilities.has(token) || valuedPattern.test(token) || token.startsWith("target-");
}

function elementAttribute(token: string): AttributeUtility | undefined {
  const fixedUtility = attributeUtilities.get(token);
  if (fixedUtility) return fixedUtility;
  if (token.startsWith("target-")) {
    throw new Error(`Invalid target utility ${token}; use target-blank, target-self, target-parent, or target-top.`);
  }
  const match = valuedPattern.exec(token);
  if (!match) return;
  const [, attribute, raw] = match;
  const value = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  if (!value || value.includes("\0") || !valuedUtilities[attribute].valid(value)) {
    throw new Error(`Invalid ${attribute} value ${JSON.stringify(value)} in ${token}.`);
  }
  return { attribute, value };
}

function acceptsElementAttribute(tag: string, utility: AttributeUtility): boolean {
  const valued = valuedUtilities[utility.attribute];
  return valued ? !utility.boolean && valued.targets.includes(tag) : acceptsAttribute(tag, utility);
}

/**
 * Fixed and valued attribute utilities of one block element (`button`,
 * `a`, `ol`, `li`, `th`, ...): each must be valid on `tag`. Project class
 * names (`keepClass`) stay classes.
 */
export function applyElementAttributeUtilities(
  tokens: readonly string[],
  tag: string,
  explicit: Readonly<Record<string, string>> = {},
  keepClass?: (token: string) => boolean
): AppliedAttributeUtilities {
  return applyUtilities(tokens, [tag], (token) => keepClass?.(token) ? undefined : elementAttribute(token),
    [explicit], acceptsElementAttribute);
}

/** Validates the same final attributes for static and bound block UI. */
export function finishBlockAttributes(tag: "a" | "button", attributes: Record<string, string>, pendingHref = false): void {
  if (tag === "button") {
    attributes.type ??= "button";
    const type = attributeTargets.button.type;
    if (type !== true && !type.includes(attributes.type)) throw new Error("Invalid Button type; use button, submit, or reset.");
    const disabled = attributes.disabled?.toLowerCase();
    if (disabled === "false") delete attributes.disabled;
    else if (disabled === "" || disabled === "true" || disabled === "disabled") attributes.disabled = "";
    else if (disabled !== undefined) throw new Error("Invalid boolean disabled value.");
    return;
  }

  if (attributes.href === undefined && !pendingHref) {
    throw new Error("Link requires href-... or href-[...] (for example Link[href-/about]), or a non-empty href attribute.");
  }
  if (attributes.href !== undefined && !validUrl(attributes.href)) throw new Error("Link: Invalid href URL.");
  const target = attributeTargets.a.target;
  if (attributes.target !== undefined && target !== true && !target.includes(attributes.target)) {
    throw new Error("Link: Invalid target; use _blank, _self, _parent, or _top.");
  }
  if (attributes.rel !== undefined && !valuedUtilities.rel.valid(attributes.rel)) throw new Error("Link: Invalid rel value.");
  if (attributes.target === "_blank") {
    const rel = attributes.rel?.split(/ +/) ?? [];
    if (!rel.some(token => token.toLowerCase() === "noopener")) rel.push("noopener");
    attributes.rel = rel.join(" ");
  }
}

const inlineAttributeNames = /^(title|datetime|value|dir|cite|href|rel|aria-label)-/;
/** The prefix of a bracketed inline attribute value (`href-[...]`). */
export function isInlineAttributePrefix(prefix: string): boolean {
  return inlineAttributeNames.exec(prefix)?.[0] === prefix;
}
const inlineTargets: Readonly<Partial<Record<string, readonly string[]>>> = {
  href: ["a"],
  rel: ["a"],
  "aria-label": ["a"],
  title: ["abbr", "dfn"],
  datetime: ["time", "del", "ins"],
  value: ["data"],
  dir: ["bdi", "bdo"],
  cite: ["q", "del", "ins"],
};

export function isInlineAttributeUtility(token: string): boolean {
  return inlineAttributeNames.test(token);
}

/** A URL without control characters or a script-running scheme. */
export function validUrl(value: string): boolean {
  const url = value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
  if (!url || /[<>"\\]|%(?![0-9a-f]{2})/i.test(url) ||
      [...url].some(character => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127) ||
      /^https?:(?!\/\/[^/])/i.test(url)) return false;
  try {
    const parsed = new URL(url, "https://tesselane.invalid/");
    return !["javascript:", "vbscript:", "data:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/** Uses the same class extraction/duplicate checking as fixed UI utilities. */
export function applyInlineAttributeUtilities(
  tokens: readonly string[],
  tag: string,
  keepClass?: (token: string) => boolean
): AppliedAttributeUtilities {
  if (!tokens.length) return { attributes: [{}], classes: [] };
  // An inline Link takes the same href, rel, target, and aria-label utilities as a block Link.
  if (tag === "a") return applyElementAttributeUtilities(tokens, tag, {}, keepClass);
  return applyUtilities(tokens, [tag], (token) => {
    if (keepClass?.(token)) return;
    if (isAttributeUtility(token)) {
      throw new Error(`${token} is an attribute utility; inline text takes CSS classes only for this attribute.`);
    }
    const match = inlineAttributeNames.exec(token);
    if (!match) return;
    const attribute = match[1];
    if (!inlineTargets[attribute]?.includes(tag)) {
      throw new Error(`${attribute} is not a supported attribute utility on <${tag}>.`);
    }
    const raw = token.slice(match[0].length);
    const value = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
    if (!value || value.includes("\0") ||
        (attribute === "datetime" && !validDatetime(value, tag === "time")) ||
        (attribute === "dir" && !["ltr", "rtl", ...(tag === "bdi" ? ["auto"] : [])].includes(value)) ||
        (attribute === "cite" && !validUrl(value))) {
      throw new Error(`Invalid ${attribute} value on <${tag}>: ${JSON.stringify(value)}.`);
    }
    return { attribute, value };
  }, [], () => true, "all");
}

const pictureAttributes: Readonly<Partial<Record<string, readonly string[] | true>>> = {
  alt: true,
  loading: ["lazy", "eager"],
  decoding: ["async", "sync", "auto"],
  fetchpriority: ["high", "low", "auto"],
};
const playerAttributes: Readonly<Partial<Record<string, readonly string[] | true>>> = {
  autoplay: true, muted: true, loop: true, controls: true,
  preload: ["none", "metadata", "auto"],
};
const mediaValue = /^(alt|poster|loading|decoding|fetchpriority|preload)-/;

function mediaAttribute(token: string): AttributeUtility | undefined {
  if (mediaFlags.includes(token)) return { attribute: token, value: "", boolean: true };
  if (token === "controls-off") return { attribute: "controls", value: "false" };
  const match = mediaValue.exec(token);
  if (!match) return attributeUtilities.get(token);
  const raw = token.slice(match[0].length);
  const value = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  if (!value || value.includes("\0")) throw new Error(`Invalid ${match[1]} utility value; use ${match[1]}="…" for an explicit value.`);
  return { attribute: match[1], value };
}

export function applyMediaAttributeUtilities(
  tokens: readonly string[],
  kind: MediaKind,
  explicit: Record<string, string>,
  keepClass?: (token: string) => boolean
): AppliedAttributeUtilities {
  const tag = kind === "image" ? "img" : kind;
  const allowed: Readonly<Partial<Record<string, readonly string[] | true>>> = kind === "image" ? pictureAttributes :
    kind === "video" ? { ...playerAttributes, poster: true, playsinline: true } : playerAttributes;

  for (const name of [...Object.keys(pictureAttributes), ...Object.keys(playerAttributes), "poster", "playsinline"]) {
    const value = explicit[name];
    if (value === undefined) continue;
    if (!Object.hasOwn(allowed, name)) throw new Error(`${name} is not a valid attribute on <${tag}>.`);
    if (mediaFlags.includes(name)) {
      if (value === "true" || value === name) explicit[name] = "";
      else if (value !== "" && value !== "false") throw new Error(`Invalid boolean ${name} on <${tag}>.`);
    }
    if (Array.isArray(allowed[name]) && !allowed[name].includes(value)) throw new Error(`Invalid ${name} on <${tag}>.`);
  }

  return applyUtilities(tokens, [tag], token => keepClass?.(token) ? undefined : mediaAttribute(token), [explicit],
    (_, { attribute, value }) => {
      const values = allowed[attribute];
      if (Array.isArray(values) && !values.includes(value)) throw new Error(`Invalid ${attribute} on <${tag}>.`);
      return Object.hasOwn(allowed, attribute);
    }, "same");
}

export function finishMediaAttributes(attributes: Record<string, string>, kind: MediaKind): void {
  if (kind === "image") {
    attributes.alt ??= "";
  } else {
    attributes.controls ??= "";
    for (const flag of mediaFlags) {
      if (attributes[flag] === "false") delete attributes[flag];
    }
  }
}
