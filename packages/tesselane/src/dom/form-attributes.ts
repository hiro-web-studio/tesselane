import { isAttributeUtility } from "./attribute-utilities.js";
import { validDatetime } from "./datetime.js";
import { bindingPrefix } from "./template-slots.js";
import { formTags } from "./form.js";

type FormElement = keyof typeof formTags;
const inputTypes = new Set([
  "text", "email", "password", "tel", "url", "number", "search", "date",
  "time", "datetime-local", "month", "week", "range", "color", "file", "hidden",
]);
const textTypes = ["text", "email", "password", "tel", "url", "search"];
const numericTypes = ["number", "range", "date", "time", "datetime-local", "month", "week"];
const formFlags = new Set(["required", "disabled", "readonly", "checked", "selected", "multiple", "novalidate"]);

const allowed = {
  Form: ["action", "method", "enctype", "novalidate", "autocomplete", "target", "name"],
  Input: ["name", "type", "value", "placeholder", "required", "disabled", "readonly", "multiple",
    "autocomplete", "min", "max", "step", "minlength", "maxlength", "pattern", "accept", "inputmode"],
  Textarea: ["name", "value", "placeholder", "required", "disabled", "readonly",
    "autocomplete", "minlength", "maxlength", "rows", "cols", "inputmode"],
  Select: ["name", "required", "disabled", "multiple", "autocomplete"],
  Checkbox: ["name", "value", "required", "disabled", "checked"],
  Radio: ["name", "value", "required", "disabled", "checked"],
  Label: ["for"],
  Fieldset: ["name", "disabled"],
  Legend: [],
  Option: ["value", "disabled", "selected", "label"],
  Optgroup: ["label", "disabled"],
  Hr: [],
} satisfies Record<FormElement, readonly string[]>;

const globals = new Set(["id", "title", "role", "tabindex"]);
const known = new Set([...Object.values(allowed).flat(), "id", "tabindex"]);
const valueUtility = /^([a-z]+)-/;
const nativeTargets: Record<string, string> = { blank: "_blank", self: "_self", parent: "_parent", top: "_top" };

export function isExplicitFormAttribute(name: string): boolean {
  return known.has(name.toLowerCase());
}

/** Read a form attribute's bracketed value, including REGEXP character classes. */
export function bracketedFormToken(source: string): string | undefined {
  const [prefix, name] = valueUtility.exec(source) ?? [];
  if (!prefix || !known.has(name) || source[prefix.length] !== "[") return;
  let depth = 1;
  let quote = "";
  for (let index = prefix.length + 1; index < source.length; index++) {
    const character = source[index];
    if (character === "\\") { index++; continue; }
    if (quote) {
      if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === "[") depth++;
    if (character !== "]" || --depth !== 0) continue;
    const tail = source.slice(index + 1);
    if (tail && !/^\s/.test(tail)) return;
    // Only value-[] opts into the existing arbitrary-token scanner's empty case.
    if (index === prefix.length + 1 && name !== "value") return;
    return source.slice(0, index + 1);
  }
}

const htmlFloat = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
const dateShapes = {
  date: /^\d{4,}-\d{2}-\d{2}$/,
  time: /^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/,
  "datetime-local": /^\d{4,}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/,
  month: /^\d{4,}-\d{2}$/,
  week: /^\d{4,}-W\d{2}$/,
};

function validAction(value: string): boolean {
  if (value.includes("\\")) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return false;
  }
  try {
    return ["http:", "https:"].includes(new URL(value, "https://tesselane.invalid/").protocol);
  } catch {
    return false;
  }
}

function validPattern(value: string): boolean {
  try {
    new RegExp(value, "v");
    return true;
  } catch {
    return false;
  }
}

function validAutocomplete(value: string, element: FormElement, type: string): boolean {
  if (value === "off" || value === "on") return type !== "hidden";
  if (element === "Form") return false;
  // Token types, scope and optional hints follow the HTML autocomplete grammar.
  const words = value.toLowerCase().trim().split(/[\t\n\f\r ]+/);
  if (/^section-.+/.test(words[0])) words.shift();
  if (["shipping", "billing"].includes(words[0])) words.shift();
  const contact = ["home", "work", "mobile", "fax", "pager"].includes(words[0]);
  if (contact) words.shift();
  const field = words.shift();
  if (!(contact ? contactFields : autocompleteFields).has(field ?? "")) return false;
  return words.length === 0 || (words.length === 1 && words[0] === "webauthn" && element === "Input" && type !== "hidden");
}
const contactFields = new Set(["email", "impp", "tel", "tel-country-code", "tel-national", "tel-area-code",
  "tel-local", "tel-local-prefix", "tel-local-suffix", "tel-extension"]);
const autocompleteFields = new Set([...contactFields, ...(
  "name honorific-prefix given-name additional-name family-name honorific-suffix nickname username new-password current-password one-time-code " +
  "organization-title organization street-address address-line1 address-line2 address-line3 address-level4 address-level3 address-level2 " +
  "address-level1 country country-name postal-code cc-name cc-given-name cc-additional-name cc-family-name cc-number cc-exp " +
  "cc-exp-month cc-exp-year cc-csc cc-type transaction-currency transaction-amount language bday bday-day bday-month bday-year sex url photo"
).split(" ")]);

function validAccept(value: string): boolean {
  const specifiers = value.split(",").map(item => item.trim().toLowerCase());
  return new Set(specifiers).size === specifiers.length && specifiers.every(item =>
    /^\.[^\s/;,]+$/.test(item) ||
    /^(?:audio|video|image)\/\*$/.test(item) ||
    /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(item)
  );
}

function appliesToInput(name: string, type: string): boolean {
  if (type === "hidden") return ["type", "name", "value", "disabled", "autocomplete"].includes(name);
  switch (name) {
    case "required": return type !== "range" && type !== "color";
    case "min": case "max": case "step": return numericTypes.includes(type);
    case "readonly": return (type !== "range" && numericTypes.includes(type)) || textTypes.includes(type);
    case "minlength": case "maxlength": case "pattern": return textTypes.includes(type);
    case "placeholder": return textTypes.includes(type) || type === "number";
    case "multiple": return type === "email" || type === "file";
    case "accept": return type === "file";
    default: return true;
  }
}

function validValue(name: string, value: string, element: FormElement, type: string): boolean {
  if (value.includes("\0")) return false;
  switch (name) {
    case "type": return inputTypes.has(value);
    case "action": return validAction(value);
    case "method": return ["get", "post"].includes(value);
    case "enctype": return ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"].includes(value);
    case "target": return /^_(?:blank|self|parent|top|unfencedTop)$/.test(value) || /^[^_\t\n\r\f ]\S*$/.test(value);
    case "id": case "for": return /^[^\t\n\f\r ]+$/.test(value);
    case "name": case "label": return value.trim() !== "";
    case "rows": case "cols": case "minlength": case "maxlength":
      return /^\d+$/.test(value) && Number(value) <= 2147483647 && (name.endsWith("length") || Number(value) > 0);
    case "tabindex": return /^-?\d+$/.test(value) && Number(value) >= -2147483648 && Number(value) <= 2147483647;
    case "autocomplete": return validAutocomplete(value, element, type);
    case "inputmode": return ["none", "text", "decimal", "numeric", "tel", "search", "email", "url"].includes(value);
    case "pattern": return validPattern(value);
    case "accept": return validAccept(value);
    case "step": return value === "any" || (htmlFloat.test(value) && Number.isFinite(Number(value)) && Number(value) > 0);
    case "min": case "max": {
      const shape = dateShapes[type as keyof typeof dateShapes];
      return shape ? shape.test(value) && validDatetime(value, true) : htmlFloat.test(value) && Number.isFinite(Number(value));
    }
    case "value": return type !== "file" || value === "";
    default: return true;
  }
}

function utilityValue(token: string): [string, string] | undefined {
  if (formFlags.has(token)) return [token, ""];
  const [prefix, name] = valueUtility.exec(token) ?? [];
  if (!prefix || !known.has(name) || formFlags.has(name)) return;
  // Preserve the size utility family if it overlaps min/max attribute syntax.
  if (/^(?:min|max)-(?:w|h|inline|block|is|bs)-/.test(token)) return;
  const raw = token.slice(prefix.length);
  const value = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  if (value === "" && !(name === "value" && raw === "[]")) throw new Error(`Invalid ${name} utility value in ${token}.`);
  return [name, name === "target" && Object.hasOwn(nativeTargets, value) ? nativeTargets[value] : value];
}

export function resolveFormAttributes(
  element: FormElement, explicit: Record<string, string>, tokens: readonly string[], keepClass?: (token: string) => boolean
): { classes: string[]; attributes: Record<string, string> } {
  const attributes = { ...explicit };
  const classes: string[] = [];
  for (const token of tokens) {
    const utility = keepClass?.(token) ? undefined : utilityValue(token);
    if (utility) {
      const [name, value] = utility;
      if (Object.hasOwn(attributes, name)) throw new Error(`Duplicate or conflicting ${name} from ${token}.`);
      attributes[name] = value;
    } else if (!keepClass?.(token) && isAttributeUtility(token)) {
      throw new Error(`${token} is not an attribute utility on <${formTags[element]}>.`);
    } else {
      classes.push(token);
    }
  }

  const deferInputType = element === "Input" && Object.hasOwn(attributes, bindingPrefix + "type");
  const type = element === "Input" ? (attributes.type ?? "text").toLowerCase() : "";
  for (const [name, original] of Object.entries(attributes)) {
    const global = globals.has(name) || /^(?:data|aria)-/.test(name);
    if (!global && (!(allowed[element] as readonly string[]).includes(name) ||
        (element === "Input" && !deferInputType && !appliesToInput(name, type)))) {
      throw new Error(`${name} is not valid on ${element}${type ? `[type-${type}]` : ""}.`);
    }
    if (formFlags.has(name)) {
      if (original.toLowerCase() === "false") delete attributes[name];
      else if (["", "true", name].includes(original.toLowerCase())) attributes[name] = "";
      else throw new Error(`Invalid boolean ${name} value ${JSON.stringify(original)}.`);
      continue;
    }
    const value = ["type", "method", "enctype", "autocomplete", "inputmode"].includes(name) ? original.toLowerCase() : original;
    if (!(deferInputType && ["min", "max", "value", "autocomplete"].includes(name)) && !validValue(name, value, element, type)) {
      throw new Error(`Invalid ${name} value ${JSON.stringify(value)} on ${element}.`);
    }
    attributes[name] = value;
  }

  if (element === "Input") attributes.type = type;
  if (element === "Checkbox" || element === "Radio") attributes.type = element.toLowerCase();
  if (element === "Optgroup" && attributes.label === undefined) throw new Error("Optgroup requires label-… or label=\"…\".");
  if (attributes.minlength !== undefined && attributes.maxlength !== undefined &&
      Number(attributes.minlength) > Number(attributes.maxlength)) throw new Error("minlength cannot exceed maxlength.");
  return { classes, attributes };
}
