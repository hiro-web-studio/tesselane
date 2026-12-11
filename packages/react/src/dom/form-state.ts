import { createElement, useLayoutEffect } from "react";
import type { ReactElement } from "react";

function AfterHydration({ app, restore }: { app: ReactElement; restore: () => void }) {
  useLayoutEffect(restore, [restore]);
  return app;
}

/** Preserve native textarea edits across React 19's initial defaultValue write. */
export function withTesselaneFormState(container: Element, app: ReactElement): ReactElement {
  const fields = new Set(container.querySelectorAll<HTMLTextAreaElement>("textarea.ui-textarea"));
  if (!fields.size) return app;
  const values = new Map<HTMLTextAreaElement, { value: string; start: number; end: number; direction: "forward" | "backward" | "none" }>();
  const capture = (field: HTMLTextAreaElement) => {
    if (field.value !== field.defaultValue) values.set(field, {
      value: field.value, start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection,
    });
    else values.delete(field);
  };
  for (const field of fields) capture(field);
  // Lazy hydrateRoot can yield before the commit. Keep the latest user edit
  // if the user types again while the existing textarea is still on screen.
  const onInput = (event: Event) => {
    const field = event.target as HTMLTextAreaElement;
    if (fields.has(field)) capture(field);
  };
  container.addEventListener("input", onInput, true);

  return createElement(AfterHydration, {
    app,
    restore() {
      container.removeEventListener("input", onInput, true);
      for (const [field, edit] of values) {
        if (!container.contains(field) || field.value !== field.defaultValue) continue;
        field.value = edit.value;
        if (field.ownerDocument.activeElement === field) field.setSelectionRange(edit.start, edit.end, edit.direction);
      }
      values.clear();
      fields.clear();
    },
  });
}
