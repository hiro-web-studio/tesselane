import { createElement } from "react";
import type { ComponentType } from "react";
import { hydrateRoot } from "react-dom/client";
import { IslandBoundaryMode } from "../dom/island-boundary.js";
import { withTesselaneFormState } from "../dom/form-state.js";
import { observeTesselaneHeadingIds, withTesselaneHeadingIds } from "../dom/heading-ids.js";

interface IslandInstance {
  id: string;
  source: string;
  props: object;
  boundary?: "cmp-ui";
}

export async function hydrateIslands(
  modules: ReadonlyMap<string, () => Promise<{ default: ComponentType }>>
): Promise<void> {
  const manifest = document.getElementById("tesselane-islands");
  if (!manifest) throw new Error("TESSELANE: Missing island manifest.");
  const instances = JSON.parse(manifest.textContent ?? "") as IslandInstance[];
  const containers = new Map<string, Element>();
  for (const container of Array.from(document.querySelectorAll("[data-tsl-island]"))) {
    const id = container.getAttribute("data-tsl-island");
    if (!id || containers.has(id) || container.parentElement?.closest("[data-tsl-island]")) {
      throw new Error("TESSELANE: Duplicate or nested island container.");
    }
    containers.set(id, container);
  }
  const seen = new Set<string>();
  const targets = instances.map(({ id, source, props, boundary }) => {
    const container = containers.get(id);
    const load = modules.get(source);
    if (!container || seen.has(id) || !load) {
      throw new Error(`TESSELANE: Missing, duplicate or unregistered island ${id}.`);
    }
    if (boundary !== undefined && (boundary !== "cmp-ui" || !container.classList.contains("cmp-ui"))) {
      throw new Error("TESSELANE: Invalid Cmp-UI island boundary.");
    }
    seen.add(id);
    return { id, container, load, props, boundary };
  });
  const root = document.getElementById("root");
  if (root) observeTesselaneHeadingIds(root);
  const pending = new Map<() => Promise<{ default: ComponentType }>, Promise<{ default: ComponentType }>>();
  await Promise.all(targets.map(async ({ id, container, load, props, boundary }) => {
    let module = pending.get(load);
    if (!module) {
      module = load();
      pending.set(load, module);
    }
    const { default: Component } = await module;
    const app = createElement(Component, props);
    const content = boundary ? createElement(IslandBoundaryMode.Provider, { value: "inner" }, app) : app;
    hydrateRoot(container, withTesselaneFormState(container, withTesselaneHeadingIds(container, content)), { identifierPrefix: id });
  }));
}
