import { parseFragment } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { allocateHeadingIds } from "tesselane/dom";
import { documentHeadingIds } from "../dom/heading-ids.js";

/** Allocate across the actual rendered route (including its layout and islands).
 * Edit only the source ID attributes, preserving React's hydration markup.
 */
export function assignPageHeadingIds(html: string): string {
  if (!html.includes("ui-heading")) return html;
  const manual = new Map<string, boolean>();
  const headings: { base: string; start: number; end: number }[] = [];
  const document = parseFragment(html, { sourceCodeLocationInfo: true });
  function visit(node: DefaultTreeAdapterTypes.ChildNode) {
    if (!("tagName" in node)) return;
    const id = node.attrs.find(attribute => attribute.name === "id")?.value;
    const heading = /^h[1-6]$/.test(node.tagName) &&
      node.attrs.some(attr => attr.name === "class" && attr.value.split(/\s+/).includes("ui-heading"));
    const marker = heading && node.attrs.find(attribute => attribute.name === "data-tsl-heading")?.value;
    const base = marker ? marker.split(" ")[1] : undefined;
    const location = node.sourceCodeLocation?.attrs?.id;
    if (base && /^[\p{L}\p{M}\p{N}-]+$/u.test(base) && location) {
      headings.push({ base, start: location.startOffset, end: location.endOffset });
    } else if (id !== undefined) {
      if (manual.has(id) && (heading || manual.get(id))) {
        throw new Error(`TESSELANE DOM: Duplicate explicit heading ID ${JSON.stringify(id)} in the rendered page.`);
      }
      manual.set(id, heading);
    }
    for (const child of node.childNodes) visit(child);
  }
  for (const child of document.childNodes) visit(child);
  const ids = allocateHeadingIds(headings.map(heading => heading.base), new Set([...documentHeadingIds, ...manual.keys()]));
  const patches = headings.map((heading, index) => ({ ...heading, id: ids[index] }))
    .sort((left, right) => left.start - right.start);
  let result = "";
  let cursor = 0;
  patches.forEach(({ start, end, id }) => {
    result += html.slice(cursor, start) + `id="${id}"`;
    cursor = end;
  });
  return result + html.slice(cursor);
}
