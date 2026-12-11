import { TesselaneDomSyntaxError } from "./index.js";
import type { TesselaneDomElement, TesselaneTreeElement } from "./index.js";

export const formTags = {
  Form: "form",
  Input: "input",
  Textarea: "textarea",
  Select: "select",
  Checkbox: "input",
  Radio: "input",
  Label: "label",
  Fieldset: "fieldset",
  Legend: "legend",
  Option: "option",
  Optgroup: "optgroup",
  Hr: "hr",
} as const;

export function isFormElement(name: string): name is keyof typeof formTags {
  return Object.hasOwn(formTags, name);
}

export const formText = new Set(["Input", "Textarea", "Select", "Checkbox", "Radio", "Label", "Legend"]);
export const formBoundaries = new Set(["Input", "Textarea", "Select", "Checkbox", "Radio", "Label"]);
const selectChildren = new Set(["Option", "Optgroup", "Hr"]);

export function formTextError(node: TesselaneDomElement): string | undefined {
  if (node.text !== undefined && !formText.has(node.name) && node.name !== "Option") {
    return `${node.name} does not accept quoted text.`;
  }
}

export function formPlacementError(
  node: TesselaneDomElement, parent: TesselaneDomElement | undefined, inForm: boolean
): string | undefined {
  if (node.name === "Form" && inForm) return "Form cannot be nested inside another Form.";

  if (parent && formText.has(parent.name) && parent.name !== "Select") {
    return `${parent.name} cannot have child UI. Use quoted label text and place other elements beside it.`;
  }
  if (parent?.name === "Option" || parent?.name === "Hr") return `${parent.name} cannot have children.`;
  if (parent?.name === "Select" && !selectChildren.has(node.name)) return "Select accepts only Option, Optgroup, and Hr as children.";
  if (parent?.name === "Optgroup" && node.name !== "Option") return "Optgroup accepts only Option as children.";
  if (node.name === "Option" && parent?.name !== "Select" && parent?.name !== "Optgroup") {
    return "Option must be a direct child of Select or Optgroup.";
  }
  if ((node.name === "Optgroup" || node.name === "Hr") && parent?.name !== "Select") {
    return `${node.name} must be a direct child of Select.`;
  }
  if (node.name === "Legend" && (parent?.name !== "Fieldset" || parent.children.length > 0)) {
    return "Legend must be the first child of a Fieldset, with at most one Legend per Fieldset.";
  }
  if (isFormElement(node.name) && parent?.name === "Button") return `${node.name} cannot be written inside Button.`;
}

/** The plain label of a value-less native option supplies its value. Normalize
 * for both the HTML option algorithm and React's raw-text SSR comparison. */
export function optionLabel(text: string): string {
  return text.replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "");
}

export function selectInitialValue(select: TesselaneTreeElement): string | string[] | undefined {
  const options = select.children
    .flatMap(node => node.tag === "optgroup" ? node.children : [node])
    .filter(node => node.tag === "option");
  const values = options.map(option => option.attributes.value ?? option.text ?? "");
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const selected: string[] = [];
  for (const [index, option] of options.entries()) {
    if (option.attributes.selected === undefined) continue;
    if (selected.length && select.attributes.multiple === undefined) {
      throw new TesselaneDomSyntaxError(option.line ?? 1, "Select: only a multiple Select may have more than one selected Option.");
    }
    const value = values[index];
    if (counts.get(value) !== 1) {
      throw new TesselaneDomSyntaxError(option.line ?? 1,
        `Select: selected Option has an ambiguous duplicate value ${JSON.stringify(value)}. Give it a unique value.`);
    }
    selected.push(value);
  }
  if (selected.length) return select.attributes.multiple === undefined ? selected[0] : selected;
}
