/** Private markers for compiler-owned interpolation positions. Authored
 * expressions never become part of the string parsed as TESSELANE DOM. */
export const slotPattern = /\uE000(\d+)\uE001/g;
export const bindingPrefix = "data-tsl-bind-";

export function slotMarker(index: number): string {
  return "\uE000" + index + "\uE001";
}

export function isSlotText(value: string): boolean {
  return value.includes("\uE000");
}

export function slotIndex(value: string): number | undefined {
  const match = /^\uE000(\d+)\uE001$/.exec(value);
  return match ? Number(match[1]) : undefined;
}

/** Translate only the fixed quasis. The language parser supplies the ranges
 * of expressions separately, including nested templates and JSX. */
export function templateSkeleton(quasis: readonly string[]): string {
  if (quasis.some(part => /[\uE000\uE001]/.test(part))) throw new SyntaxError("TESSELANE DOM: reserved interpolation characters.");
  return quasis.reduce((source, part, index) => {
    if (index === 0) return part;
    const marker = slotMarker(index - 1);
    const line = source.slice(source.lastIndexOf("\n") + 1);
    if (/^[ \t]*$/.test(line) && /^[ \t]*(?:\r?\n|$)/.test(part)) {
      return source + 'TesselaneSlot[] "' + marker + '"' + part;
    }
    // The DOM lexer still checks quotes, separation and element context.
    if (/[A-Za-z][\w-]*\s*=\s*$/.test(source) && /^(?:\s|\]|$)/.test(part) &&
        /^\s*[A-Za-z][\w-]*\[/.test(line) && !/\]\s*"/.test(line)) {
      return source + '"' + marker + '"' + part;
    }
    return source + marker + part;
  }, "");
}

export const dynamicEvents = new Set([
  "onClick", "onDoubleClick", "onAuxClick", "onContextMenu",
  "onChange", "onInput", "onBeforeInput", "onSubmit", "onReset", "onInvalid",
  "onFocus", "onBlur", "onKeyDown", "onKeyUp", "onKeyPress",
  "onPointerEnter", "onPointerLeave", "onPointerDown", "onPointerUp", "onPointerMove", "onPointerCancel",
  "onMouseEnter", "onMouseLeave", "onMouseDown", "onMouseUp", "onMouseMove",
  "onTouchStart", "onTouchEnd", "onTouchMove", "onTouchCancel", "onWheel", "onScroll",
  "onDragStart", "onDragEnd", "onDragOver", "onDrop", "onCopy", "onCut", "onPaste",
]);

export function isDynamicEvent(name: string): boolean {
  return dynamicEvents.has(name) || (name.endsWith("Capture") && dynamicEvents.has(name.slice(0, -7)) &&
    !/^(?:onMouseEnter|onMouseLeave|onPointerEnter|onPointerLeave)Capture$/.test(name));
}

export function allowsDynamicAttribute(element: string, name: string): boolean {
  if (/^(?:aria-[a-z]|data-(?!tsl-)[a-z])[a-z\d-]*$/.test(name)) return true;
  if (["id", "title", "role", "tabIndex", "tabindex"].includes(name)) return true;
  if (element === "Button") return name === "disabled" || name === "type";
  return element === "Link" && ["href", "target", "rel"].includes(name);
}
