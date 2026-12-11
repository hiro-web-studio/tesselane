import { alignItems, columnLines, items, justify } from "../dom/structural-utilities.js";

const grid = 'tesselane-dom[data-tsl-grid="standard"]';
const placement = columnLines.map(pair =>
  `:where(${grid} > tsl-column.column-${pair.replace("/", "\\/")}) { grid-column: ${pair.replace("/", " / ")}; }\n`
).join("");
function alignmentRule(pairs: string[], property: string, value: string): string {
  const classes = pairs.map(pair => `.row-${pair}`).join(",");
  return `:where(tesselane-dom .wrapper:is(${classes})) { ${property}: ${value}; }\n`;
}

// Wrapper alignment normalizes each valid wrapper to one pair class. Its
// two axes can share declarations without changing the generated class or specificity.
const alignment = [
  ...Object.entries(justify).map(([main, code]) => alignmentRule(
    Object.values(items).map(cross => `${code}\\/${cross}`),
    "justify-content", main === "between" ? "space-between" : alignItems(main)
  )),
  ...Object.entries(items).map(([cross, code]) => alignmentRule(
    Object.values(justify).map(main => `${main}\\/${code}`),
    "align-items", alignItems(cross)
  )),
].join("");

export const tesselaneBaseCss = `:where(tesselane-dom) {
  display: grid;
}
:where(${grid}) {
  --max-width: 100%;
  grid-template-columns: 1fr minmax(0, var(--max-width, 100%)) 1fr;
}
:where(tesselane-dom.tesselane, tesselane-dom :is(.column, .row, .wrapper)) {
  color: var(--color, inherit);
  background-color: var(--bg-color, transparent);
  inline-size: 100%;
}
:where(tesselane-dom .ui) {
  color: var(--color, inherit);
  background-color: var(--bg-color, transparent);
}
:where(tesselane-dom.tesselane, tesselane-dom :is(.row, .wrapper, .ui)) {
  box-sizing: border-box;
}
:where(tesselane-dom :is(tesselane-dom, .column, .row, .wrapper, .ui)) {
  --color: initial;
  --bg-color: initial;
}
/* The Cmp-UI has no box of its own: its UI element is the flex or grid item. */
:where(tesselane-dom .cmp-ui, tesselane-dom picture[data-tsl-media]) {
  display: contents;
}
/* The source selects the image without creating another flex/grid item. */
:where(tesselane-dom picture[data-tsl-media] > source) {
  display: none;
}
:where(tsl-column) {
  display: block;
  container-type: inline-size;
  inline-size: auto;
  min-inline-size: 0;
}
:where(tsl-row, tesselane-dom .wrapper) {
  display: flex;
  flex-direction: column;
}
:where(tesselane-dom .wrapper[data-tsl-flow="inline"]) {
  flex-direction: row;
}
:where(tesselane-dom .wrapper > :is(.wrapper, tesselane-dom), tsl-row > .wrapper) {
  inline-size: auto;
}
:where(tesselane-dom .ui-heading:is(h1,h2,h3,h4,h5,h6)) {
  margin-block: 0;
  font-size: inherit;
  font-weight: inherit;
}
:where(tesselane-dom .ui-media) {
  display: block;
  inline-size: 100%;
}
:where(tesselane-dom :is(img, video).ui-media) {
  block-size: auto;
  object-fit: cover;
  object-position: 50% 50%;
}
` + placement + alignment;

export const tesselaneIconCss = `:where(tesselane-dom svg.ui-icon) {
  inline-size: 1em;
  block-size: 1em;
}
`;

/*
 * Button: a flex row of its icons and text without a platform surface.
 * Color and background come from the shared .ui rule (inherit /
 * transparent). Utilities override every declaration; the focus outline
 * and the native disabled state stay.
 */
export const tesselaneButtonCss = `:where(tesselane-dom button.ui-button) {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 0;
  padding-block: 0;
  padding-inline: 0;
  border: 0;
  font: inherit;
}
`;

/** Link: inherits the text color without an underline; a composite Link is a block. */
export const tesselaneLinkCss = `:where(tesselane-dom a.ui-link) {
  color: inherit;
  text-decoration: none;
}
:where(tesselane-dom a.ui-link[data-tsl-link="block"]) {
  display: block;
}
`;

/**
 * Lists keep native markers inside the item box (no margin or padding to
 * reserve). A simple item (one Detail) shows its marker on the text line.
 */
export const tesselaneListCss = `:where(tesselane-dom :is(ul, ol, dl)[data-tsl-list]) {
  margin-block: 0;
  margin-inline: 0;
  padding-block: 0;
  padding-inline: 0;
}
:where(tesselane-dom [data-tsl-list], tesselane-dom [data-tsl-list] > :is(li, dt, dd)) {
  box-sizing: border-box;
}
:where(tesselane-dom :is(ul, ol)[data-tsl-list]) {
  list-style-position: inside;
}
:where(tesselane-dom ul[data-tsl-list]) {
  list-style-type: disc;
}
:where(tesselane-dom ol[data-tsl-list]) {
  list-style-type: decimal;
}
:where(tesselane-dom dl[data-tsl-list] > dd) {
  margin-inline-start: 0;
}
:where(tesselane-dom [data-tsl-list] > li > .cmp-ui:only-child > .ui-detail:only-child) {
  display: inline;
}
`;

/** Tables use native table layout; scrolling is the parent wrapper's choice. */
const tableRow = "tesselane-dom table[data-tsl-table] > :is(thead, tbody, tfoot) > tr";
export const tesselaneTableCss = `:where(tesselane-dom table[data-tsl-table]) {
  inline-size: 100%;
  border-collapse: collapse;
}
:where(${tableRow} > :is(th, td)) {
  padding-block: 0;
  padding-inline: 0;
  text-align: start;
  vertical-align: middle;
}
:where(${tableRow} > th) {
  font-weight: inherit;
}
`;
