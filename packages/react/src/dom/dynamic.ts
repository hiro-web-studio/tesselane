import { isValidElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { headingSlug, isSlotText, readDynamicAttributes, slotPattern } from "tesselane/dom";
import type { TesselaneTree } from "tesselane/dom";
import { renderBoundTree } from "./index.js";

function textValue(value: unknown): string {
  if (value == null || typeof value === "boolean") return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") return String(value);
  throw new TypeError("TESSELANE DOM: text interpolation requires a text value; place React elements on a separate line.");
}

function isChild(value: unknown): value is ReactNode {
  return value == null || ["string", "number", "bigint", "boolean"].includes(typeof value) ||
    isValidElement(value) || Array.isArray(value) && value.every(isChild);
}

/** @internal Called by the Vite transform with the original expression values. */
export function renderTesselaneDynamicTree(tree: TesselaneTree, slots: readonly unknown[]): ReactElement {
  const text = (source: string) => isSlotText(source)
    ? source.replace(slotPattern, (_, index: string) => textValue(slots[Number(index)]))
    : source;
  return renderBoundTree(tree, {
    text,
    heading: source => headingSlug(text(source)),
    attributes: element => readDynamicAttributes(element, slots),
    child(index) {
      const value = slots[index];
      if (!isChild(value)) throw new TypeError("TESSELANE DOM: a child interpolation requires a React node.");
      return value;
    },
  });
}
