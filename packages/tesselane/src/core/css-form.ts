// Native controls share the surrounding font. Revert the UI background so
// the UA control surface stays available when no background utility is used.
export const tesselaneFormCss = `:where(tesselane-dom :is(input.ui-input, textarea.ui-textarea, select.ui-select, input.ui-checkbox, input.ui-radio)) {
  font: inherit;
  color: inherit;
  margin: 0;
  background-color: var(--bg-color, revert);
}
:where(tesselane-dom :is(input.ui-input:not([type="hidden"], [type="color"], [type="file"]), textarea.ui-textarea, select.ui-select)) {
  inline-size: 100%;
}
:where(tesselane-dom :is(input.ui-input:not([type="hidden"], [type="color"], [type="file"]), select.ui-select)) {
  block-size: auto;
}
:where(tesselane-dom label.ui-auto-label) {
  display: flex;
  flex-direction: column;
}
:where(tesselane-dom label.ui-auto-label[data-tsl-checkable]) {
  flex-direction: row;
  align-items: center;
}
`;
