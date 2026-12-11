import type { TesselaneTreeElement } from "./index.js";
import { finishBlockAttributes } from "./attribute-utilities.js";
import { isFormElement } from "./form.js";
import { resolveFormAttributes } from "./form-attributes.js";
import { bindingPrefix, isDynamicEvent } from "./template-slots.js";

const boolean = new Set(["disabled", "required", "multiple", "novalidate", "readonly", "checked"]);
const names: Readonly<Record<string, string>> = {
  "ui-form": "Form", "ui-input": "Input", "ui-textarea": "Textarea", "ui-select": "Select",
  "ui-checkbox": "Checkbox", "ui-radio": "Radio", "ui-label": "Label",
  "ui-fieldset": "Fieldset", "ui-legend": "Legend",
};
const booleanString = /^(?:aria-|data-)/;

export function readDynamicAttributes(element: TesselaneTreeElement, slots: readonly unknown[]) {
  const entries = Object.entries(element.attributes);
  if (!entries.some(([name]) => name.startsWith(bindingPrefix))) return;
  const attributes = Object.fromEntries(entries.filter(([name]) => !name.startsWith(bindingPrefix)));
  const events: Record<string, unknown> = {};
  const form = element.classes.map(name => Object.hasOwn(names, name) ? names[name] : "").find(Boolean);
  // The form schema handles the actual input type and validates the complete set.
  if (form === "Textarea" && element.text !== undefined) attributes.value = element.text;
  if (form === "Checkbox" || form === "Radio") delete attributes.type;

  for (const [written, index] of entries) {
    if (!written.startsWith(bindingPrefix)) continue;
    const name = written.slice(bindingPrefix.length);
    const key = name.toLowerCase();
    const value = slots[Number(index)];
    if (value == null) {
      delete attributes[key];
      continue;
    }
    if (isDynamicEvent(name)) {
      if (typeof value !== "function") throw new TypeError(`TESSELANE DOM: ${name} expects a function.`);
      events[name] = value;
    } else if (boolean.has(key)) {
      if (typeof value !== "boolean") throw new TypeError(`TESSELANE DOM: ${name} expects a boolean.`);
      if (value) attributes[key] = "";
      else delete attributes[key];
    } else if (typeof value === "string" || typeof value === "number" && Number.isFinite(value) ||
        typeof value === "boolean" && booleanString.test(name)) {
      const text = String(value);
      if (text.includes("\0")) throw new TypeError(`TESSELANE DOM: Invalid ${name} value.`);
      attributes[key] = text;
    } else {
      throw new TypeError(`TESSELANE DOM: ${name} expects a supported HTML attribute value.`);
    }
  }

  if (element.tag === "button" || element.tag === "a") {
    finishBlockAttributes(element.tag, attributes);
  }
  return {
    attributes: form && isFormElement(form) ? resolveFormAttributes(form, attributes, []).attributes : attributes,
    events,
  };
}
