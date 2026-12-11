import { createContext, createElement } from "react";
import type { ReactElement } from "react";
import { allocateHeadingIds } from "tesselane/dom";

export const HeadingIds = createContext<ReadonlyMap<string, string> | undefined>(undefined);
const headingSelector = ":is(h1,h2,h3,h4,h5,h6).ui-heading";
const automaticSelector = `${headingSelector}[data-tsl-heading]`;

export const documentHeadingIds = [
  "root", "tesselane-document-routes", "tesselane-islands", "tesselane-loader-data",
  "tesselane-server-routes", "tesselane-static-paths",
] as const;

/** Snapshot the server's IDs before React hydrates this root. */
export function withTesselaneHeadingIds(container: Element, app: ReactElement) {
  const ids = new Map<string, string>();
  for (const element of Array.from(container.querySelectorAll(`${automaticSelector}[id]`))) {
    const marker = element.getAttribute("data-tsl-heading");
    if (marker) ids.set(marker, element.id);
  }
  return createElement(HeadingIds.Provider, { value: ids }, app);
}

/** Reallocate after SPA navigation and after commits that add or remove IDs. */
export function observeTesselaneHeadingIds(container: Element): void {
  let reported = new Set<string>();
  const observer = new MutationObserver(() => {
    if (!container.querySelector(headingSelector)) {
      reported.clear();
      return;
    }
    const headings = Array.from(container.querySelectorAll(automaticSelector));
    const explicit = new Map<string, boolean>();
    const duplicates = new Set<string>();
    for (const node of Array.from(container.querySelectorAll(`[id]:not(${automaticSelector})`))) {
      const heading = node.matches(headingSelector);
      if (explicit.has(node.id) && (heading || explicit.get(node.id))) {
        duplicates.add(node.id);
        if (!reported.has(node.id)) {
          console.error(`TESSELANE DOM: Duplicate explicit heading ID ${JSON.stringify(node.id)} in the rendered page.`);
        }
      }
      explicit.set(node.id, heading || explicit.get(node.id) === true);
    }
    reported = duplicates;
    const bases = headings.map(node => node.getAttribute("data-tsl-heading")?.split(" ")[1] ?? "heading");
    const ids = allocateHeadingIds(bases, new Set([...documentHeadingIds, ...explicit.keys()]));
    headings.forEach((node, index) => {
      if (node.id !== ids[index]) node.id = ids[index];
    });
  });
  observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ["id", "data-tsl-heading"] });
}
