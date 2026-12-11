import {
  getTesselaneHeadElements,
} from "tesselane/metadata";

import type {
  TesselaneResolvedMetadata,
} from "tesselane/metadata";

export function applyMetadataToDocument(
  metadata: TesselaneResolvedMetadata
): void {
  document.head
    .querySelectorAll('[data-tsl-head="true"]')
    .forEach((element) => {
      element.remove();
    });

  for (const element of getTesselaneHeadElements(metadata)) {
    const node = document.createElement(element.tag);

    for (const [name, value] of Object.entries(
      element.attributes
    )) {
      node.setAttribute(name, value);
    }

    if (element.text !== undefined) {
      node.textContent = element.text;
    }

    document.head.append(node);
  }

  document.documentElement.lang = metadata.htmlLang;
}
