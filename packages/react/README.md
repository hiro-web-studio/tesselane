# TESSELANE React Integration

**Build with less.** React rendering, routing, hydration, and Vite support
for the layout-first TESSELANE framework.

[Official site](https://tesselane.dev/) · [Getting Started](https://tesselane.dev/docs/getting-started) · [GitHub Issues](https://github.com/hiro-web-studio/tesselane/issues) · [MIT license](LICENSE)

Use Node.js 22.12.0 or later and React 19 with matching React DOM. Set up
the package through `tesselane add react` using the
[Core installation guide](https://github.com/hiro-web-studio/tesselane/tree/main/packages/tesselane#install-react-support).
The configuration below belongs in `tesselane.config.ts`.

JSX/TSX and TESSELANE DOM can coexist. DOM templates support Column-Based CQI,
CSS Aggregation, and SP:PC pairs. Full Hydration works with SSG and Node.js
SSR. On SSG routes, opt into Zero-JS or Partial Hydration with explicit
single-Cmp-UI islands.

```ts
import { defineTesselaneConfig } from "tesselane/config";
import react from "@tesselane/react";

export default defineTesselaneConfig({
  integrations: [react()],
});
```

React runtime APIs are imported from `@tesselane/react`:

```tsx
import { Link, useParams } from "@tesselane/react";
```

## Responsibilities

- React route components and shared root layout
- React DOM server rendering for SSG and Node.js SSR
- Hydration and SPA client startup
- `TesselaneRouter`, `Link`, `navigate`, and `useParams`
- React Context and Error Boundary
- React Vite plugin and Fast Refresh support
- Page-level JavaScript code splitting and lazy route loading
- JSX-aware TypeScript configuration

TESSELANE core owns route discovery, static path collection, Request/Response
handling, output writing, the development/preview servers, the Node adapter,
and Integration validation.

## Routes

```text
src/routes/
├── blog/
│   ├── [slug].server.ts
│   ├── [slug].tsx
│   └── index.tsx
├── __error.tsx
├── __not-found.tsx
├── __root.tsx
└── index.tsx
```

Dynamic SSG paths are returned from the matching `.server.ts` file. Server-only modules cannot be imported by client components.

For request-time rendering, export the server render mode instead:

```ts
// src/routes/account.server.ts
export const render = "server";
```

The route component and its synchronous metadata API stay unchanged. The
React server runtime receives an already matched route from TESSELANE Core,
renders the component and root layout, and returns an HTML fragment plus
resolved metadata. It does not own Node.js HTTP behavior. TESSELANE uses this same
renderer for request-time HTML in both `tesselane dev` and the built `tesselane start`
server, while Vite continues to provide React Fast Refresh in development.

## TESSELANE DOM

Use the optional tagged template alongside ordinary TSX:

```tsx
import { tesselane } from "@tesselane/react/dom";

export default function Page() {
  return tesselane`
    Section[maxWidth="1280"]
      Layout1[]
        "1 1",
        "2 2",
        R1[2/3]
          +[s/c p-4]
            Heading1[text-red-500] "タイトル"
            Detail[] "本文"
        R2[]
          -[]
            +[p-4 rounded-lg bg-white]
              Media[] src="/images/01.webp" alt="写真"
            +[]
              Button[type="button"] "クリック"
  `;
}
```

Indentation uses spaces with one consistent width; blank lines and a common
template indent are allowed. `LayoutN` creates a grid and direct `RN`
children are columns. Quoted grid rows select named-area layout. In that mode
regions select numeric areas, internally named `tsl-area-N`. Grid rows
end with commas and must have equal widths and rectangular areas. Each named
area needs exactly one matching region; a dot represents an empty cell.

### Standard tracks and wrapper alignment

Without quoted grid rows, an explicit or implicit Layout uses three tracks.
The center column is the default. Columns may span lines `1/4`, `1/3`,
`2/3`, or `2/4`. All four spans include the center and successive regions
auto-place on successive rows. With quoted rows, the grid areas control
placement, including when a region retains a legacy `column-2/3` class.

```ts
tesselane`
  Section[]
    Layout1[maxWidth="960"]
      R1[1/4]
        -nav[justify-between items-center]
          Detail[] "Index"
          Detail[] "Contact"
      R2[]
        +article[items-start]
          Detail[] "Content"
`
```

The nav gets `wrapper row-b/c` and horizontally distributes its children.
The same alignment in a stack distributes them vertically. Use
`justify-start/center/end/between` and `items-start/center/end`, or write
the pair directly, e.g. `b/c`. A single axis leaves the other axis at its
CSS default. Responsive pairs such as `justify-start:between` or `s/c:b/e`
use the existing SP:PC body-container query. Conflicting static choices for
one axis produce a diagnostic.

### Generated structure

| DSL | HTML | Role |
|---|---|---|
| `Section[...]` | `<section>` | the meaningful outer region |
| `LayoutN[...]` | `<tesselane-dom class="tesselane">` | layout root and grid |
| `RN[...]` | `<tsl-column class="column">` | grid item, width, and the cqi query container |
| consecutive column content | `<tsl-row class="row">` | stacks sibling wrappers |
| `+[...]` / `-[...]` | `<div class="wrapper">` | stacks / places its children inline |
| `+article`, `-article`, `+aside`, `-aside`, `+nav`, `-nav` followed by `[...]` | `article.wrapper`, `aside.wrapper`, `nav.wrapper` | same flow rules |
| `List[...]` / `List[ul]` / `List[ol]` / `List[dl]` | `<ul>` / `<ul>` / `<ol>` / `<dl>` | a list (no Cmp-UI, wrapper, or role class) |
| `Li[...]` / `Dt[...]` / `Dd[...]` | `<li>` / `<dt>` / `<dd>` | a list item (holds UI, wrappers, and lists) |
| `Table[...]`, `Caption`, `Thead`, `Tbody`, `Tfoot`, `Tr`, `Th`, `Td`, `Colgroup`, `Col` | the same HTML table elements | a table (no Cmp-UI or div between them) |
| `Heading1`–`Heading6` / `Detail` / `Media` / `Icon` / `Button` / `Link` | `<div class="cmp-ui">` (`display: contents`) | Cmp-UI: reserved hydration boundary, no styles or attributes |
| (inside each Cmp-UI) | `<h1>`–`<h6>` / `<p>` / `<img>`, `<video>`, `<audio>` / `<svg>` / `<button>` / `<a>` | the UI element: every utility, attribute, and text |

```html
<section>
  <tesselane-dom class="tesselane">
    <tsl-column class="column column-2/3" data-tsl-idx="1">
      <tsl-row class="row" data-tsl-idx="1/1">
        <div class="wrapper row-s/c" data-tsl-flow="stack">
          <div class="cmp-ui" data-tsl-idx="1">
            <h2 class="ui ui-heading">タイトル</h2>
          </div>
        </div>
      </tsl-row>
    </tsl-column>
  </tesselane-dom>
</section>
```

- Columns retain their layout-local index. Rows use `column/row`. Components
  are numbered in their own wrapper. Nested layouts restart column numbering.
- Adjacent wrappers in a column share one row. A nested layout at column
  level ends the row. Blank lines have no structural effect. There is
  currently no explicit row separator. To arrange a group side by side,
  nest its wrappers inside an inline wrapper.
- Consecutive loose UI components in a column share an implicit stacked
  div wrapper. Inside an explicit wrapper, components and nested wrappers
  are direct children in source order. An empty signed group is an empty
  wrapper in a row. Loose top-level content gets an implicit section.
  Sections can occur only at the template's top level.
- Choose `article` for self-contained content, `aside` for complementary
  content and `nav` for navigation. Use a plain wrapper for layout. Label
  multiple landmarks when appropriate, e.g. `-nav[aria-label="Related pages"]`.
  Wrapper bracket tokens and a quoted `class="…"` contribute to the same class list.
  Place wrappers around UI elements. Authors supply labels. Tag choice does not change utility aggregation or
  introduce a query container.
- Migrating existing templates: attributes, utilities and `data-tsl-flow` on
  signed groups now belong to the wrapper. Replace selectors targeting the old
  signed row with wrapper selectors. The legacy `+[s/c]` class hook `row-s/c`
  follows the wrapper. The column modifier `2/3` still yields `column-2/3`.
- `data-tsl-style` identifies aggregated declarations; wrappers with the same
  utilities and CQI reference can share the same style set across tags.

- `tesselane-dom`, `tsl-column`, and `tsl-row` are plain custom elements
  without Shadow DOM. Their display, grid, and container rules are part of
  the generated stylesheet inside `:where()`, so your rules override them.

### Wrapper, Cmp-UI, and UI

Each UI component is two elements:

```html
<div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading">見出し</h2></div>
<div class="cmp-ui" data-tsl-idx="2"><p class="ui ui-detail">本文</p></div>
<div class="cmp-ui" data-tsl-idx="3"><img class="ui ui-media" src="/a.webp" alt=""/></div>
<div class="cmp-ui" data-tsl-idx="4"><button class="ui ui-button" type="button">送信</button></div>
```

- **UI** (`.ui.ui-<type>`): the real element. Every utility in the brackets
  (padding, margin, flex, position, colors, typography, border, effects,
  `object-*`, `aspect-*`, variants, SP:PC), every HTML attribute (`id`,
  `role`, `aria-*`, `tabIndex`, `data-*`, `src`, `alt`, …), every attribute
  utility, the text, and inline text are written on it. A button's padding is
  part of its click area. `hover:` / `focus:` refer to the UI element itself.
  The UI type is identified by `ui-heading` / `ui-detail` / `ui-media` /
  `ui-button`.
- **Cmp-UI** (`div.cmp-ui`): a structural wrapper with a locally scoped
  `data-tsl-idx`. Design utilities target the UI itself. The `display:
  contents` default keeps the UI as the flex or grid item. On an SSG route
  with `hydration = "islands"`, an explicit `Island` can reuse a single
  Cmp-UI as its hydration root.
- **Wrapper** groups sibling content and provides a box for spacing or
  backgrounds. The layout can also add an implicit wrapper for loose UI.
- CSS that targets direct children of a wrapper (`.wrapper > *`) now matches
  the Cmp-UI, which has no box; target the UI (`.wrapper > .cmp-ui > .ui`, or
  just `.ui-button`) instead.
- Each standalone Heading, Detail, Media, Icon, Button, Link, Input,
  Textarea, Select, Checkbox, Radio and Label has one Cmp-UI. Auto-labels
  and inline embeds add no boundary. Form, Fieldset, Legend, List and its
  items, Table and its parts, and Option, Optgroup and Hr add no boundary
  of their own. `data-tsl-idx` is local to the generated DOM.

| Stacked | Inline | HTML |
|---|---|---|
| `+[]` | `-[]` | `div` |
| `+article[]` | `-article[]` | `article` |
| `+aside[]` | `-aside[]` | `aside` |
| `+nav[]` | `-nav[]` | `nav` |

To group block UI, write sibling elements within a wrapper.

```text
+[]
  Detail[] "Description"
  Media[] "photo.webp"
```

Indenting Media under Detail produces a line-numbered error. The same rule
applies to other ordinary UI. Composite Link, Form, Fieldset, List, Table
and Select keep their own HTML content models. Inline embeds such as
`{Icon[]mail}` stay inside quoted text. React children belong on their own
line in an allowed content position.

Names are case-sensitive. UI and structural names and inline embeds use
PascalCase, with `LayoutN` and `RN` for layouts and columns. Use lowercase
`br` and `wbr` in text, and `Hr[]` inside Select. Semantic wrapper tags
are lowercase. Utilities retain their lowercase-based names, React events
use names such as `onClick`, and Icon names use kebab-case.

Migrate `Wrapper[classes]` to `+[classes]`. Migrate `+list[]` and
`-list[]` to `List[]` with `Li[]` items. For numbered and description
lists, use `List[ol]` and `List[dl]` respectively. A horizontal list can
use `List[flex flex-row]`.

### Lists

`List[]` writes a `ul`. A kind token chooses the element: `List[ul]` (the
default), `List[ol]`, or `List[dl]`. The token is not a class. `Li[]` is a
list item; `Dt[]` and `Dd[]` are the terms and descriptions of a `dl`.

```ts
tesselane`
  Section[maxWidth="1280"]
    List[gap-4]
      Li[] "項目1"
      Li[p-4 bg-gray-100]
        Heading2[] "タイトル"
        -[]
          Media[] src="/images/01.webp"
          Detail[] "テキスト"
        List[ol start-3]
          Li[] "入れ子の手順"
    List[dl]
      Dt[] "用語"
      Dd[] "説明"
`
```

```html
<ul class="util-spacing" data-tsl-style="…">
  <li><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">項目1</p></div></li>
  <li class="util-spacing" data-tsl-style="…">
    <div class="cmp-ui" data-tsl-idx="1"><h2 class="ui ui-heading" id="タイトル">タイトル</h2></div>
    <div class="wrapper" data-tsl-flow="inline">…</div>
    <ol start="3"><li><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">入れ子の手順</p></div></li></ol>
  </li>
</ul>
<dl>
  <dt><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">用語</p></div></dt>
  <dd><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">説明</p></div></dd>
</dl>
```

- Quoted text on an item is a Detail: `Li[] "x"` is `Li[]` with
  `Detail[] "x"` as its first child (also `Dt`, `Dd`, `Th`, `Td`, and
  `Caption`). It uses the shared text pipeline (inline utility text, Strong,
  Icon, Link, Ruby, line breaks).
- An item holds UI, wrappers, several UI, and nested lists; inner UI keep
  their Cmp-UI. No Cmp-UI, wrapper, row, column, or query container is added
  around a list or an item, and a list keeps the column's cqi reference.
- HTML comes first: a `ul` / `ol` contains only `Li`; a `dl` contains `Dt`
  and `Dd` groups (one or more `Dt`, then one or more `Dd`). A `Dt` cannot
  contain a heading or `+article` / `+aside` / `+nav`. Other children are
  errors with their line.
- `start-N` and `reversed` (on `List[ol]`) and `value-N` (on an `Li` of an
  `ol`) are attributes, never classes or style-set keys. N is an integer.
- Default CSS (only when a template uses a list): `ul` / `ol` / `dl` have no
  margin or padding; `ul` uses `disc`, `ol` `decimal`, markers inside the item
  (`list-style-position: inside`); `dl` has no markers and `dd` no indent. In
  a simple item (one Detail) the Detail is inline, so the marker and the text
  share the first line. When an item starts with a block (a heading, a
  wrapper), the marker sits on its own line above it.
- Lay a list out horizontally with utilities, e.g.
  `List[flex flex-row gap-4 list-none]` or `List[flex flex-col:row gap-2:4]`.
- Utilities on `List` go to the list, those on `Li` / `Dt` / `Dd` to the
  item. Non-spacing rules use the tag (`ol:where(…)`, `dt:where(…)`) because
  lists have no role class. Plain lists in your JSX are not affected.
- `+list[]` and `-list[]` were removed. They are errors that show the new
  form: write `List[]` with `Li[]` items, and add `flex flex-row` for the old
  `-list[]`.

### Button

```text
Button[] "送信"
Button[flex-row gap-2] "{Icon[]mail}Contact"
Button[flex-col gap-2] "{Icon[]mail}お問い合わせ"
Button[type-submit disabled] "送信"
Button[aria-label-送信] "{Icon[]send}"
```

```html
<div class="cmp-ui" data-tsl-idx="1">
  <button class="ui ui-button" type="button"><svg class="ui ui-icon" aria-hidden="true">…</svg>Contact</button>
</div>
```

- One Cmp-UI; inline icons have none. `type="button"` is written when no
  type is given (`type-submit`, `type-reset`, or `type="…"` change it).
- Text and icons keep their source order (text only, icon + text, text +
  icon, icon only, icon + text + icon). No space is needed between text and
  a brace; a typed space stays in the text. Direction comes from utilities
  (`flex-row`, `flex-col`, SP:PC `flex-col:row`), spacing from `gap-*`.
- In the flex button, a run of text that contains inline elements (Strong,
  line breaks, Ruby, Sup, …) is written in one `span`, so it stays one flex
  item and keeps inline layout (spaces, `vertical-align`, breaks). Plain text
  and icons are not wrapped.
- Default CSS (only when a template uses a Button), overridable by
  utilities:
  `display: inline-flex; flex-direction: row; align-items: center; justify-content: center; gap: 0; padding-block: 0; padding-inline: 0; border: 0; font: inherit`.
  Color and background come from the shared `.ui` rule (`inherit` /
  `transparent`). No width, color, or decoration is added; the focus
  indicator and the native disabled state stay.
- A Button cannot contain a Link (`{Link[…]}`) or other interactive content.
  For React events, use a typed TSX expression such as `Button[onClick=${handler}]`.

### Link

```text
Link[href-/about] "会社概要"
Link[href-/contact] "{Icon[]mail}お問い合わせ"
Link[href-#service] "サービス"
Link[href-[https://example.com] target-blank] "外部サイト"
Detail[] "詳しくは{Link[href-/about]こちら}をご覧ください。"
Link[href-/works/01]
  +[gap-4]
    Media[] "work.webp"
    Heading3[] "制作実績"
    Detail[] "説明"
```

```html
<div class="cmp-ui" data-tsl-idx="1"><a class="ui ui-link" href="/about">会社概要</a></div>
<p class="ui ui-detail">詳しくは<a class="ui ui-link" href="/about">こちら</a>をご覧ください。</p>
<div class="cmp-ui" data-tsl-idx="3">
  <a class="ui ui-link" href="/works/01" data-tsl-link="block">
    <div class="wrapper util-spacing" data-tsl-flow="stack">
      <div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media" …/></div>
      <div class="cmp-ui" data-tsl-idx="2"><h3 class="ui ui-heading">制作実績</h3></div>
      <div class="cmp-ui" data-tsl-idx="3"><p class="ui ui-detail">説明</p></div>
    </div>
  </a>
</div>
```

- Every Link requires a URL. Use `href-…`, `href-[…]`, or for block links
  `href="…"` and `href=${url}`. Accepted forms include relative, root-relative, anchor, query,
  external, `mailto:`, and `tel:` URLs. `javascript:`, `vbscript:`, `data:`,
  and URLs with spaces or control characters are errors.
- Use `target-blank|self|parent|top` and `rel-…` / `rel-[…]`.
  For block links, explicit or bound targets use the HTML values
  `_blank`, `_self`, `_parent` or `_top`. Links with `_blank` include
  `noopener` in the resulting HTML relation.
- An inline Link (`{Link[…]…}`) is an `a.ui.ui-link` inside the text, without
  a Cmp-UI or wrapper. Its text is part of Heading IDs; `href`, attribute
  values, and icon names are not.
- A composite Link (children instead of text) is exactly one `a` around its
  content. Inner UI keep their Cmp-UI and their cqi reference; UI directly
  under the Link are numbered after the Link's index (`1/1`).
- The HTML content model of `a` is checked across every descendant
  (wrappers, lists, tables, inline text): no Link, Button, `video` / `audio`
  with controls (use `controls-off`), or `tabIndex`. A Link with text cannot
  have children.
- Default CSS (only when a template uses a Link): `color: inherit;
  text-decoration: none`; a composite Link is `display: block` (marked by
  `data-tsl-link="block"`). Style color, underline, hover, and focus with
  utilities or your own CSS; the focus indicator stays.
- Navigation: the HTML is a plain `a`, so it works with Zero-JS. In a router
  app, a primary click on `a.ui-link` to a client-navigable path of the same
  origin uses the router (like `Link`); modifier keys, other buttons, other
  targets, downloads, other origins, and anchors in the current page stay
  with the browser. `href` is written as given (the Vite `base` is not
  prepended, as for the router `Link`).
- A shorter syntax for composite Links is future work.

### Table

```text
+[overflow-x-auto]
  Table[]
    Caption[] "料金表"
    Thead[]
      Tr[]
        Th[scope-col] "プラン"
        Th[scope-col colspan-2] "料金"
    Tr[]
      Th[scope-row] "ライト"
      Td[] "{Strong[]1,000}円"
      Td[rowspan-2]
        Button[gap-2] "{Icon[]mail}申し込む"
```

```html
<table data-tsl-table="">
  <caption><div class="cmp-ui" data-tsl-idx="1"><p class="ui ui-detail">料金表</p></div></caption>
  <thead><tr><th scope="col">…</th><th scope="col" colSpan="2">…</th></tr></thead>
  <tbody><tr><th scope="row">…</th><td>…</td><td rowSpan="2">…</td></tr></tbody>
</table>
```

- `Table`, `Caption`, `Thead`, `Tbody`, `Tfoot`, `Tr`, `Th`, `Td`,
  `Colgroup`, and `Col` write the same HTML elements, without a Cmp-UI or a
  div between them. Order and counts follow HTML: Caption?, Colgroup*,
  Thead?, then Tbody* or Tr+, then Tfoot?. Errors have their line.
- Rows written directly under `Table` get a `tbody` in the tree (as HTML
  parsing would), so SSG, SSR, and React agree. Mixing them with an explicit
  `Tbody` is an error.
- `Th[] "x"` / `Td[] "x"` are Detail shorthands; cells hold wrappers and
  several UI. A `Th` cannot contain a heading or sectioning content; a
  `Caption` cannot contain a table.
- Attribute utilities: `colspan-N`, `rowspan-N` (0 allowed) on Th / Td;
  `scope-col|row|colgroup|rowgroup` on Th; `headers-…` / `headers-[…]` on
  Th / Td; `span-N` on Colgroup / Col (a Colgroup with `span-N` cannot
  contain `Col`). React writes `colSpan` / `rowSpan` (HTML attribute names
  are case-insensitive).
- Default CSS (only when a template uses a table): `table { inline-size:
  100%; border-collapse: collapse }`, `th, td { padding-block: 0;
  padding-inline: 0; text-align: start; vertical-align: middle }`,
  `th { font-weight: inherit }`. Native table layout; no grid, scroll
  wrapper, or small-screen restructuring. For scrolling, put the table in a
  wrapper with `overflow-x-auto`.

### Attributes, text, and safety

Classes inside brackets go to the component (`h2`, `p`, `button`, or the
Media `div`) or to the layout element they are written on. Named attributes
use double-quoted values inside brackets or after them. Supported attributes
are `maxWidth` (positive pixels on Section), `src`, `alt`, `id`, `title`,
`type`, `name`, `value`, `width`, `height`, `loading`, `decoding`, `role`,
`tabIndex`, and `data-*` / `aria-*`; `data-tsl-*` is reserved. Media
attributes go to the `img`, which defaults to `alt=""` and cannot have
children. Event handler strings and HTML-injection attributes are rejected.

Text uses JSON double-quoted string escapes. When writing an escape inside a
JavaScript template, escape the backslash too (for example `\\n` for a JSON
newline escape). React performs normal text and attribute escaping.

### React composition in TSX

Use regular TSX for state, hooks and events. In a Vite-compiled
`tesselane` template, `${expression}` supplies a value to a fixed
structure. Quoted text takes strings and numbers. Null, undefined and
booleans produce no text. A standalone expression on a content line
accepts React elements, arrays, fragments and primitive React children.
The compiler keeps expression order and React keeps keys, Context and refs.

```tsx
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";

function Result({ name }: { name: string }) {
  return tesselane.fragment`Heading3[] "{Strong[]${name}}"`;
}

export default function SearchPage() {
  const [count, setCount] = useState(0);
  const names = ["Paper", "Ink"];
  return tesselane`
    Section[]
      +[]
        Heading2[] "Results ${count}"
        Link[href=${"/about"}] "About"
        Button[onClick=${() => setCount(n => n + 1)} disabled=${count > 3}] "Increment"
        ${count > 0 && names.map(name => <Result key={name} name={name} />)}
  `;
}
```

A complete attribute can be dynamic, for example `href=${url}`,
`value=${draft}` or `disabled=${busy}`. Use a function for supported
React events, including onClick, onChange, onInput, onSubmit, onFocus,
onBlur, onKeyDown and onPointerEnter. Give handler parameters a React event
type in TSX when TypeScript needs a contextual type. URL safety rules apply to `href`
and `action`. Null or undefined omit optional bindings. A bound Link
`href` needs a non-empty, safe URL. Bound boolean flags take booleans.
Form values can use an explicit empty string where supported. Form values are
uncontrolled initial values; use a TSX component when you need a
controlled input. Expressions in headings supply the display text for
automatic IDs. An unchanged slug retains its identity, while a changed
slug is allocated again with the existing collision and manual ID rules.
Explicit heading IDs and traditional Select option definitions stay static.

`tesselane.fragment` keeps the existing page layout. Write one or more
UIs or wrappers, and place the component inside the parent's flow.
Section and Layout belong outside the fragment. Relative utilities in a
fragment inherit the existing column's reference from explicit
`maxWidth`, statically inherited width or `css.layout.columnMaxWidth`.
CQI utilities need a real column with a known reference. Absolute values,
such as `p-[8px]`, work outside one. A fragment adds no query container.
SP:PC, fixed variants and aggregation apply across multiple instances.

Keep utility tokens static. Use a conditional expression to choose
between templates with fixed classes. Dynamic class names, HTML injection,
dynamic Media/Icon selection, or arbitrary children in Select, table
structure and interactive Link/Button regions are outside this API. The
final DOM of an external React component is the author's responsibility.
Standalone static tags continue to parse outside Vite. Compiled
interpolation uses TSX and does not add .jsx route discovery.

See the [Core Hydration guide](../tesselane/README.md#react-islands) for
SSG islands. Zero-JS pages render React output without running client events.

### Inline utility text

Style part of a text with `{[classes]text}` in `Heading1`–`Heading6`, `Detail`, and
`Button`:

```ts
tesselane`
  Section[maxWidth="1280"]
    Detail[text-base] "ここに{[font-bold text-red-500]テキスト}と{[text-blue-500]文章}が入る"
`
```

```html
<div class="cmp-ui" data-tsl-idx="1">
  <p class="ui ui-detail" data-tsl-style="ssyehecmb29">ここに<span class="ui-inline" data-tsl-style="s225v69ophj1">テキスト</span>と<span class="ui-inline" data-tsl-style="sbxs8y6rs0z">文章</span>が入る</p>
</div>
```

```css
.ui-inline:where([data-tsl-style="s225v69ophj1"]) {
  --tsl-text-color: var(--color-red-500);
  color: var(--tsl-text-color);
  font-weight: 700;
}
```

- The classes are ordinary utilities: the same resolver, aggregation
  (`util-spacing` / `util-radius` / `.ui-inline` rules), column-based cqi,
  SP:PC (`{[text-sm:xl]…}`), arbitrary values (`{[p-[calc(1rem_+_2px)]]…}`),
  and logical properties. Equal classes in one column width share one rule.
  Unknown classes stay on the span. No column, row, wrapper, or container is
  added.
- Text outside the markup is kept exactly (spaces, Japanese, symbols, line
  breaks). Braces outside an inline opener are literal text.
- Use the JSON escapes `\u007b`, `\u007d` and `\u005d` for literal
  braces and closing brackets where they would be parsed as markup.
  Use `\"` for a literal quote and `{br[]}` for a line break.
  Double the backslash in a TSX template literal so the DSL receives it.

  ```tsx
  tesselane`Detail[] "\\u007b[not markup]\\u007d and {[font-bold]bold}"`
  tesselane`Detail[] "\\"Quoted\\"\\u005d{br[]}${text}"`
  ```

- A missing `]` or `}`, an empty fragment class list or text, and an
  attribute on an unsupported tag produce line-numbered errors.
- Inline content works in headings, Detail, Button and other text-capable
  UIs. JavaScript interpolation supplies a text value inside inline markup.
  Place composed React children on their own content line.
- Without a Vite build (runtime parser) the spans keep the written classes,
  as every element does.

### Heading levels and anchors

Use `Heading1[]` through `Heading6[]` to choose the document heading level.
They emit `h1` through `h6` respectively, always with `ui ui-heading`.
Migrate the removed `Heading[]` to `Heading2[]` to keep the same level.
Unnumbered headings and levels outside 1–6 produce a syntax error.

```ts
tesselane`
  Heading1[text-sm font-normal] "About Us"
  Heading2[id="company" text-5xl font-bold] "私たちについて"
`
```

Without utilities, `Heading1[] "About Us"` renders this HTML, with management
attributes omitted:

```html
<div class="cmp-ui">
  <h1 class="ui ui-heading" id="about-us">About Us</h1>
</div>
```

The DOM base CSS previously had no heading typography reset. It now emits
one scoped rule. The `:where()` selector has zero specificity, so typography
utilities (including column-relative CQI and SP:PC values) and project CSS
can override it. Semantic inline elements keep their browser styles.

```css
:where(tesselane-dom .ui-heading:is(h1,h2,h3,h4,h5,h6)) {
  margin-block: 0;
  font-size: inherit;
  font-weight: inherit;
}
```

Link to an automatically generated ID with `href="#about-us"`, or supply your
own `id="company"` for a long-lived link across heading edits and page
reordering. TESSELANE normalizes heading text with Unicode NFKC, lowercases
it, then normalizes to NFC. It keeps Unicode letters, numbers and combining
marks, collapses other runs to one hyphen, and trims edge hyphens. If there
are no letters or numbers left, it uses `heading`. Inline content contributes
its text in document order, including nested content. Attribute values
are excluded. Ruby contributes its base text. All `br` modes contribute
a word separator and `wbr` contributes nothing. For example, `Web{wbr[]}Design`
becomes `webdesign` and `Web{br[sp]}Design` becomes `web-design` at both sizes.

SSG and SSR allocate IDs across the rendered route and layout. Explicit IDs
are reserved first, including sibling JSX elements inside the route root.
Automatic duplicates get the first free suffix from `-2` onward in document
order. Natural bases are also reserved, so an existing heading called
`Service-2` keeps that ID even when several earlier headings say `Service`.
Duplicate explicit IDs involving a TESSELANE heading are diagnosed when
detected. The browser adopts server IDs for initial hydration and reconciles
them after SPA updates within the route root. Automatic IDs are scoped to
that root, so independently rendered trees, portals, and content outside
it need explicit coordination. Zero-JS pages include working IDs in HTML.

AF-001 (`Contents[]`) will use heading levels, text and IDs for an automatic
table of contents after the core UI work. PF-001 tracks future measurement
of the page-wide heading ID allocation cost.

### Inline content embeds

In headings, `Detail`, and `Button`, the braces can also embed named
content with `{Name[utilities]content}`. Put the content right after `]`.
Leading and trailing spaces written there are preserved as text. Keep the
usual space between an outer UI's closing bracket and its quoted string.

| Embed | Example | Output |
| --- | --- | --- |
| Line break | `{br[]}` | `<br>` |
| SP-only break | `{br[sp]}` | `<br data-tsl-break="sp">` |
| PC-only break | `{br[pc]}` | `<br data-tsl-break="pc">` |
| Ruby | `{Ruby[]創造=そうぞう}` | `<ruby>創造<rt>そうぞう</rt></ruby>` |
| Superscript | `{Sup[]2}` | `<sup>2</sup>` |
| Subscript | `{Sub[]2}` | `<sub>2</sub>` |
| Strong importance | `{Strong[]重要}` | `<strong>重要</strong>` |
| Emphasis | `{Em[]強調}` | `<em>強調</em>` |
| Highlight | `{Mark[]注目}` | `<mark>注目</mark>` |
| Code | `{Code[]const}` | `<code>const</code>` |
| Side comment | `{Small[]注意事項}` | `<small>注意事項</small>` |
| Deletion | `{Del[]旧価格}` | `<del>旧価格</del>` |
| Insertion | `{Ins[]新価格}` | `<ins>新価格</ins>` |
| Outdated text | `{S[]旧価格}` | `<s>旧価格</s>` |
| Attention | `{B[]キーワード}` | `<b>キーワード</b>` |
| Alternate voice | `{I[]専門用語}` | `<i>専門用語</i>` |
| Annotation | `{U[]誤字}` | `<u>誤字</u>` |
| Optional word break | `{wbr[]}` | `<wbr>` |
| Abbreviation | `{Abbr[]HTML}` | `<abbr>HTML</abbr>` |
| Title of a work | `{Cite[]作品名}` | `<cite>作品名</cite>` |
| Inline quotation | `{Q[]引用文}` | `<q>引用文</q>` |
| Defining term | `{Dfn[]用語}` | `<dfn>用語</dfn>` |
| User input | `{Kbd[]Enter}` | `<kbd>Enter</kbd>` |
| Sample output | `{Samp[]Error}` | `<samp>Error</samp>` |
| Variable | `{Var[]x}` | `<var>x</var>` |
| Date or time | `{Time[]2026-12-09}` | `<time>2026-12-09</time>` |
| Machine-readable value | `{Data[value-A001]商品A}` | `<data value="A001">商品A</data>` |
| Bidirectional isolation | `{Bdi[]文字}` | `<bdi>文字</bdi>` |
| Bidirectional override | `{Bdo[dir-rtl]ABCDE}` | `<bdo dir="rtl">ABCDE</bdo>` |

Use lowercase `br` and `wbr`. A `br` accepts an empty bracket or one `sp` /
`pc` marker. A `wbr` takes an empty bracket and lets the browser wrap the
word only if needed. Both are void, with no content. Write any desired spaces
in the surrounding text. `q` uses the browser's quotation styling.

Ruby still needs exactly one `=` with non-blank text on both sides.
Superscript and subscript accept text and numbers. The same JSON escapes
apply to literal braces. Unknown named embeds have line-numbered diagnostics.

```ts
tesselane`Detail[] "私たちは{Ruby[text-red-500]創造=そうぞう}{br[]}H{Sub[]2}Oと100m{Sup[]2}"`
```

```html
<div class="cmp-ui" data-tsl-idx="1">
  <p class="ui ui-detail">私たちは<ruby data-tsl-style="s1yecz8y3sev">創造<rt>そうぞう</rt></ruby><br>H<sub>2</sub>Oと100m<sup>2</sup></p>
</div>
```

```css
ruby:where([data-tsl-style="s1yecz8y3sev"]) {
  --tsl-text-color: var(--color-red-500);
  color: var(--tsl-text-color);
}
```

Utilities attach directly to the semantic element, such as
`{Strong[text-red-500]重要}`, `{Code[text-sm:lg]const}`, or
`{Small[text-[12px]]注意事項}`. They reuse aggregation, variants, arbitrary
values, logical properties, and column-relative CQI. The styled fragment
`{[classes]text}` keeps its `span.ui-inline`. The inline tags and responsive
breaks work through HTML and CSS, with the existing Cmp-UI boundary around
the whole heading, detail or button.

The Vite scanner emits responsive-break CSS only for projects using an
SP or PC break. The named query comes from `css.responsive.container` and
`css.responsive.pc` (default `body` and `64rem`). Breaks alone trigger the
body container under `bodyContainer: "auto"`. Under `"never"`, define the
named inline-size container in project CSS. The default generated rules are:

```css
:where(tesselane-dom br[data-tsl-break="pc"]) { display: none; }
@container body (inline-size >= 64rem) {
  :where(tesselane-dom br[data-tsl-break="sp"]) { display: none; }
  :where(tesselane-dom br[data-tsl-break="pc"]) { display: revert; }
}
```

### Nest inline content

Use the same braces for each level. Utilities are applied to the element
that declares them. CSS-inherited properties flow through descendants and
a child's own utilities can override them. Nested content shares the same
column reference for CQI, SP:PC and logical properties.

```text
Detail[] "{[font-bold text-blue-500]H{Sub[]2}O} {Abbr[title-[HyperText Markup Language]]{Strong[text-red-500]HTML}}"
Detail[] "{Strong[]未来を{[text-blue-500]{Em[]デザイン}}する}"
Heading2[] "{Strong[]Web{[text-blue-500] Design}}"
```

The first line generates the following content in one Cmp-UI boundary.
The third line yields the anchor `web-design`.

```html
<p class="ui ui-detail"><span class="ui-inline" data-tsl-style="s10ilxeojf4u">H<sub>2</sub>O</span> <abbr title="HyperText Markup Language"><strong data-tsl-style="s1yecz8y3sev">HTML</strong></abbr></p>
```

```css
.ui-inline:where([data-tsl-style="s10ilxeojf4u"]) {
  --tsl-text-color: var(--color-blue-500);
  color: var(--tsl-text-color);
  font-weight: 700;
}
strong:where([data-tsl-style="s1yecz8y3sev"]) {
  --tsl-text-color: var(--color-red-500);
  color: var(--tsl-text-color);
}
```

The parser accepts nested named embeds and styled fragments up to 128
levels. A `Dfn` may have no `Dfn` descendant at any depth. A `Time` without
`datetime` accepts a valid HTML datetime as plain text only. With a valid
`datetime`, it accepts the supported phrasing elements. `Ruby` can be a
child, while its base and reading are both plain text in TESSELANE. `br` and
`wbr` have no children. Button supports the same non-interactive phrasing
elements, including Icon. Link is a future embed.
[HTML Living Standard](https://html.spec.whatwg.org/multipage/text-level-semantics.html)

### Inline HTML attribute utilities

Write an ordinary value as `attribute-value` or use `attribute-[value]` to
include spaces and special characters. Hyphens and colons inside an
attribute value are literal. CSS utilities such as `text-sm:lg` can
appear in the same brackets. The parsed attribute value is passed to React
as a prop, using the browser's HTML semantics. For a literal bracket or
quote that would be read as syntax, use the existing JSON Unicode escapes
such as `\u005d` or `\u0022` (double the backslash in a JS template literal).

| Utility | Allowed tags | Value |
| --- | --- | --- |
| `title-…` | Abbr, Dfn | Optional text |
| `datetime-…` | Time | Optional HTML year, month, date, week, time, local/global datetime, zone offset, or duration |
| `datetime-…` | Del, Ins | Optional HTML date or global datetime |
| `value-…` | Data | Required |
| `dir-…` | Bdi | Optional `ltr`, `rtl`, or `auto` |
| `dir-…` | Bdo | Required `ltr` or `rtl` |
| `cite-…` | Q, Del, Ins | Optional URL, absolute or relative |

```text
Detail[] "{Abbr[title-[HyperText Markup Language] text-blue-500]HTML}"
Detail[] "{Time[datetime-[2026-12-09 14:30+09:00]]{Strong[]次の予定}}"
Detail[] "{Q[cite-[https://example.com/article?ref=a-b]]引用文}"
```

Repeated and conflicting declarations, missing required attributes,
unsupported element/attribute pairs and invalid values are diagnosed.
A recognized attribute utility is removed from classes and CSS style-set
identity. An exact `css.rules` class takes precedence, as with the existing
fixed attribute utilities. If it shadows an attribute needed by Data or
Bdo, supply that attribute with a token that does not collide. The runtime
parser without a Vite build has no project CSS configuration.

### Icon and Button

Use a [Lucide](https://lucide.dev/icons/) kebab-case name in a static
`` tesselane`…` `` template. The compiler also recognizes official Lucide
aliases, such as `triangle-alert`. Icon works as a standalone component and as a
shared inline embed in Heading1–Heading6, Detail, and Button.

```text
Icon[text-red-500 text-xl:2xl] "heart"
Icon[aria-label="メール"] "mail"
Heading2[] "{Icon[]mail}Contact"
Detail[] "{[text-blue-500]{Strong[]{Icon[]check}確認済み}}"
Button[] "詳しく見る{Icon[]arrow-right}"
Button[] "{Icon[]mail} お問い合わせ"
Button[] "{Icon[]check}送信完了{Icon[]arrow-right}"
Button[aria-label="メールを送る"] "{Icon[]mail}"
```

A standalone icon uses one Cmp-UI boundary:

```html
<div class="cmp-ui">
  <svg class="ui ui-icon" xmlns="http://www.w3.org/2000/svg"
       viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
       aria-hidden="true">
    <path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path>
    <rect x="2" y="4" width="20" height="16" rx="2"></rect>
  </svg>
</div>
```

An inline Icon puts the SVG directly inside the heading, paragraph, button, or
named inline element. It adds no spaces to the text. A space typed between
the closing brace and text is preserved. For example, the heading above has
the ID `contact`. The icon name does not participate in ID generation.

Icon inherits color and font size, uses logical `inline-size` and
`block-size` of `1em`, and sits on the normal inline baseline in text.
Text color and size, spacing, arbitrary values, variants, SP:PC, and
column-based CQI use the existing utilities and CSS aggregation. For an
explicit SVG size, stroke, stroke width, or fill, define a class with
`css.rules` such as `{ largeIcon: { inlineSize: "32px", blockSize: "32px", strokeWidth: "3" } }`
and use `Icon[largeIcon]`. Dedicated icon utilities for those properties are
outside this release.

By default, icons are decorative and use `aria-hidden="true"`. To give a
standalone icon a name, add `aria-label` or `aria-labelledby`. TESSELANE then
uses `role="img"` unless a role is specified. Inline icons are decorative,
so name an icon-only button on the button itself. A button with visible
text gets its name from that text.

The compiler validates icon names with line-numbered errors and includes only
the selected SVG geometry in each compiled template. Icons render with SSG,
SSR, and Zero-JS, including at first paint. Use normal Vite HMR to edit them
in development. A nested embed may contain an Icon, while an Icon name must
be a literal name. Dynamic names, custom SVG registration, icon animation,
and Button event APIs are future work. See [Button](#button) for its layout
and default CSS.

Lucide data is covered by the upstream ISC license and the MIT notice for
Feather-derived icons. See the [Core guide](../tesselane/README.md#built-in-lucide-icons)
for how the notices are distributed.

### Forms

`Form` renders a native form. Use ordinary wrappers to lay out its children.
`Fieldset` groups controls and its optional `Legend` is the first child.
`Form`, `Fieldset`, and `Legend` have no Cmp-UI wrapper.

```text
Form[action-/contact method-post]
  +[gap-4]
    Input[type-email name-email required autocomplete-email] "Email"
    Textarea[name-message rows-5 value-[Initial draft]] "Message"
    Select[name-region required] "Region"
      Option[value-[] disabled selected] "Choose a region"
      Optgroup[label-East]
        Option[value-tokyo] "Tokyo"
        Option[] "Kanagawa"
      Hr[]
      Optgroup[label-West]
        Option[value-osaka] "Osaka"
    Fieldset[]
      Legend[] "Reply by"
      Radio[name-reply value-email checked] "Email"
      Radio[name-reply value-phone] "Phone"
    Checkbox[name-agreement value-agreed required] "I agree"
    Button[type="submit"] "Send{Icon[]arrow-right}"
```

A quoted label wraps its control with a real `label`. For Input, Textarea,
and Select, the text appears above the control. For Checkbox and Radio the
control comes first, with the text beside it. Use built-in inline formatting
and Icon in those labels and in Legend. Without quoted text, the control has
no automatic label. Give it a name through an independent `Label` or an
explicit `aria-label`. A placeholder is a hint inside a named control.

```text
-[gap-4 items-center]
  Label[for-email] "Email"
  Input[id-email type-email name-email]
Input[type-search name-query aria-label="Search"]
```

`Input[name-email type-email required] "Email"` generates the following
control inside its existing layout. Management attributes are omitted here.

```html
<div class="cmp-ui">
  <label class="ui-auto-label">
    <span>Email</span>
    <input class="ui ui-input" required="" type="email" name="email"/>
  </label>
</div>
```

Input, Textarea, Select, Checkbox, Radio and an independent Label each get
one Cmp-UI. Automatic labels, Option, Optgroup, and Hr add none. Input supports
`text` (default), `email`, `password`, `tel`, `url`, `number`, `search`,
`date`, `time`, `datetime-local`, `month`, `week`, `range`, `color`, `file`,
and `hidden`. Use Checkbox, Radio, or Button for those dedicated controls.
A hidden control cannot have an automatic label. File selection uses a native
input with an empty initial value. For a multiline Textarea initial value,
use an explicit JSON-escaped attribute. Its quoted text following the tokens
still supplies the label.

```text
Textarea[name-notes value="First line\nSecond line"] "Notes"
```

Inside a native Select, use Option, Optgroup and Hr. Put only Option under an
Optgroup and plain text in an Option. `Option[] "Tokyo"` uses its text as the
native value. A value-less option's ASCII whitespace is collapsed according
to HTML option value rules. `value-[]` supplies an explicit empty string,
whereas `value-none` supplies the literal `none`. Mark an Option `selected`
for uncontrolled initial selection. A `multiple` Select can declare more
than one selected Option. A selected value must identify a unique Option.
A required Select can use a first, direct `Option[value-[] disabled selected]`
as its placeholder. A Select's separator presentation follows the browser.

### Form attribute utilities and styling

Use ordinary values (`name-email`, `method-post`), bracketed values
(`placeholder-[Enter your email]`, `pattern-[[A-Z]+]`), or explicit HTML
attributes (`name="email"`). Attributes are validated for the control and
its input type. `css.rules` classes take precedence over utility names;
use an explicit attribute to disambiguate.

| Use | Attribute utilities |
| --- | --- |
| Form | `action-…`, `method-get` / `method-post`, `enctype-…`, `novalidate`, `autocomplete-…`, `target-blank` / `target-self` / `target-parent` / `target-top` |
| Control identity and labels | `name-…`, `id-…`, `for-…`, `type-…`, `aria-label="…"`, `aria-labelledby="…"` |
| Initial value and state | `value-…`, `value-[]`, `checked`, `selected`, `multiple`, `disabled`, `readonly` |
| Editing and validation | `placeholder-…`, `required`, `autocomplete-…`, `min-…`, `max-…`, `step-…`, `minlength-…`, `maxlength-…`, `pattern-…`, `inputmode-…` |
| File, Textarea and Optgroup | `accept-…`, `rows-…`, `cols-…`, `label-…` |

Styling utilities target the native control. Conventional input fields,
Textarea, and Select fill the available inline size. Checkbox, Radio,
file, and color controls keep their intrinsic sizing. Hidden controls stay
hidden. Font and color inherit, margins are zero, and browser appearance,
borders and focus indicators are preserved. Use the existing utilities and
SP:PC or column-based CQI to style the control. A separate Label can be
styled independently. These defaults apply to the TESSELANE DOM controls.

Forms use browser validation and standard navigation for GET, POST and
multipart uploads, including on Zero-JS pages. With method or action omitted,
the browser uses its own defaults. The action accepts relative and HTTP(S)
destinations. Implement POST processing in your app, for example in an API
Route. Validate submitted fields and uploads on the server even when the
browser applies native constraints. The current Select is the traditional
native selector. Customizable Select, Ajax conventions, form-state management
and event APIs are future work.

### Media

Declare the asset and its rendering options in one `Media[]`. The extension
is matched without regard to case. Use `kind-image`, `kind-video` or
`kind-audio` for an extensionless URL or to disambiguate Ogg/WebM. A matching
`css.rules` entry keeps its existing priority as a CSS class.

| Assets | Native element |
| --- | --- |
| WebP, AVIF, JPEG, PNG, GIF, SVG | `img` |
| MP4, WebM | `video` |
| MP3, WAV, Ogg | `audio` |

```text
Media[alt-[Our office] decoding-async loading-eager fetchpriority-high] "hero.webp"
Media[alt=""] "/images/company-logo.svg"
Media[poster-poster.webp preload-metadata] "intro.webm"
Media[controls-off autoplay muted loop playsinline] "background.mp4"
Media[controls preload-none] "audio/music.mp3"
Media[kind-video] "https://example.com/video?id=1"
```

A bare filename is searched in Vite's configured `publicDir` and all of its
asset subdirectories. Give a relative or root-relative path when multiple
files have that name. Missing assets and ambiguous filenames include the
DSL line in the error. URLs omit the public directory name. Symlinks,
parent-directory paths, and directories named `.git`, `node_modules` or
`dist` are excluded from the Media index. HTTP(S) URLs are used directly
with query and fragment intact. When `publicDir` is disabled, use an
HTTP(S) URL. The legacy `src="/images/hero.webp"` spelling also works,
including application URLs served outside Vite's public directory. Supply
one source per Media. See Vite's asset settings in the Core README for base
paths and runtime templates.

| Utilities | Target |
| --- | --- |
| `alt-text`, `alt-[text with spaces]` | Image |
| `loading-lazy/eager`, `decoding-async/sync/auto`, `fetchpriority-high/low/auto` | Image |
| `controls`, `controls-off`, `autoplay`, `muted`, `loop`, `preload-none/metadata/auto` | Video and audio |
| `playsinline`, `poster-filename`, `poster-[path or URL]` | Video |

Images default to `alt=""`. Write a meaningful description for content
images and use explicit `alt=""` for decorative ones. Video and audio
show native playback controls by default. Autoplay, muted and loop are
opt-in. Browsers decide whether autoplay and the supplied codecs can run.
Poster images use the same resolution rules as image sources. Attributes
are applied to their native elements. Utilities for the wrong element,
invalid values, repeated tokens and conflicting declarations are diagnosed.

#### Responsive image sources and dimensions

A colon pairs two **local images**. The left candidate is SP. The right
candidate is PC. Use two plain paths for the pair, with an optional query
or fragment after the right candidate. A standalone HTTP(S) URL can
include colons in its port, query and fragment.

```text
Media[alt-[Cover image] object-contain rounded-lg] "cover-sp.webp:cover-pc.webp"
```

Typical SSG/SSR output (Cmp-UI management attributes omitted):

```html
<div class="cmp-ui">
  <picture data-tsl-media="">
    <source media="(min-width: 64rem)" srcset="/images/cover-pc.webp" width="1600" height="900">
    <img class="ui ui-media util-radius" alt="Cover image" src="/images/cover-sp.webp" width="800" height="1200">
  </picture>
</div>
```

The native picture uses `css.responsive.pc` as a viewport media query.
Utility pairs continue to use the configured container query. A narrower
body/content box, scrollbars, or a custom container can therefore change
when CSS and the image switch. Both candidates carry their own dimensions
so the browser can reserve space for the selected ratio. Local JPEG, PNG,
GIF, WebP, AVIF and SVG dimensions are collected at compile time. Manual
width/height take precedence. When just one dimension is written and a
local ratio is known, TESSELANE derives the other. For an external image,
write the dimensions explicitly if you know them.

All native media use `display: block` and `inline-size: 100%`. This is a
change from the previous maximum-width default, so even smaller assets
fill their layout. Style a logo with a project class or narrow its parent
wrapper. Images and video use `block-size: auto`, `object-fit: cover`
and centered object position. These low-specificity defaults can be
overridden. The picture's box is flattened so the img remains the
flex/grid item. Utility styles, padding, margins and CQI apply to the
img itself. Browser-native selection also works in Zero-JS documents.

[HTML Living Standard: Embedded content](https://html.spec.whatwg.org/multipage/embedded-content.html) · [Images](https://html.spec.whatwg.org/multipage/images.html)

### Attribute utilities

Each UI accepts its documented HTML attributes. Use a fixed attribute
utility (`type-email`), a bracketed value (`placeholder-[Email address]`),
a binding (`value=${email}`), or an explicit attribute (`type="email"`).
Attribute utilities produce HTML attributes and no CSS.

| UI | Utilities | Written on |
|---|---|---|
| Button | `type-button`, `type-submit`, `type-reset`, `disabled`, `aria-label-…` | the `button` (UI) |
| Link | `href-…`, `target-blank\|self\|parent\|top`, `rel-…`, `aria-label-…` | the `a` (UI, also inline) |
| List / Li | `start-N`, `reversed` (ol), `value-N` (li in an ol) | the `ol` / `li` |
| Th / Td / Colgroup / Col | `colspan-N`, `rowspan-N`, `scope-…` (th), `headers-…`, `span-N` | the cell / column |
| Media | `loading-lazy`, `loading-eager`, `decoding-async`, `decoding-sync`, `decoding-auto` | the `img` (UI) |

```ts
tesselane`
  Section[maxWidth="1280"]
    Button[p-4 type-submit disabled] "送信"
    Media[loading-lazy decoding-async] src="/images/01.webp"
`
```

```html
<div class="cmp-ui" data-tsl-idx="1"><button class="ui ui-button util-spacing" type="submit" disabled="" data-tsl-style="sg7e1zxbmwf">送信</button></div>
<div class="cmp-ui" data-tsl-idx="2"><img class="ui ui-media" src="/images/01.webp" alt="" loading="lazy" decoding="async"/></div>
```

- `Button[disabled]` sets the boolean attribute. Use `disabled=${busy}`
  with a boolean, or `disabled="false"` to omit it. Button defaults to
  `type="button"`. Choose `submit` or `reset` explicitly for forms.
- Valued utilities take the value after the name (`href-/about`) or in
  brackets for values with spaces or `=` (`aria-label-[メールを 送る]`,
  `href-[?page=2]`). The value is validated for its attribute.
- Native controls accept flags and values according to the
  [form attribute tables](#forms). For example, `Input[type-email required]`
  is valid and `Detail[required]` reports an unsupported attribute utility.
- Errors: two values for one attribute (`type-submit type-button`), a
  utility that disagrees with an explicit attribute (`type-reset
  type="submit"`), and a utility no element of that UI accepts
  (`Detail[disabled]`). Repeated or agreeing declarations are fine.
- A `css.rules` class with the same name (`disabled`) stays a class, as
  before. Unknown values (`type-checkbox`), variants (`md:disabled`), and such
  tokens on Section / Layout / rows / Wrapper stay ordinary classes.
- Other attributes with free values (`src`, `alt`, `id`, `name`, `aria-*`,
  `data-*`, …) keep the explicit `name="value"` syntax; `aria-label="…"`
  stays valid next to `aria-label-…`.

### Build-time compilation

TESSELANE compiles static templates during `tesselane dev` and `tesselane build`
into an element tree (`tesselane.fromTree(...)`), and the server, SSG, and the
browser render that same tree, so hydration sees identical markup. A call that
was not compiled (for example in a test outside Vite) is parsed at runtime and
keeps the written classes instead of the aggregated utility output.
`renderTesselaneTree(tree)` renders a tree from `buildTesselaneTree`, and
`renderTesselaneDom(document)` remains for compatibility.

The shared stylesheet generates [padding, margin, gap, radius, color,
typography, border, shadow, ring, and opacity
utilities](../tesselane/README.md#padding-margin-and-radius) and [flex
utilities](../tesselane/README.md#flex) with Tailwind CSS v4 class names, cqi
values computed per [column max width](../tesselane/README.md#column-max-width-and-cqi), and [SP:PC pairs](../tesselane/README.md#responsive-pairs-sppc)
such as `p-2:4`. Custom classes
still use `css.rules`. The same stylesheet applies to JSX `className`, which
keeps one rule per class.

For a responsive crop, write
`Media[aspect-square:video object-contain:cover object-left:right] src="/photo.webp"`.
The image gets the aspect ratio, fit and position. Use `relative` on the
intended containing wrapper, then logical offsets such as
`Detail[absolute inset-s-4 inset-bs-2 z-10] "Caption"`. Numeric offsets use
the Column's CQI reference. See [alignment, media and positioning](../tesselane/README.md#alignment-media-and-positioning).

Use a wrapper for a gradient, for example
`+nav[bg-linear-to-r from-indigo-500 via-purple-500:none to-blue-500]`.
For `Media`, background utilities style the outer component and
`object-cover` styles the actual image. `Detail[whitespace-pre-wrap]`
preserves spaces and JSON string newline escapes in displayed text.
See [background and overflow utilities](../tesselane/README.md#background-images-gradients-overflow-and-white-space).

## Server Loader data

Keep request and environment access in the matching `.server.ts` module, then
read only its explicit return value from the page:

```ts
// src/routes/reservation.server.ts
import { defineLoader } from "tesselane/server";

export const render = "server";

export const load = defineLoader(async ({ request, params }) => ({
  locale: request.headers.get("accept-language"),
  reservationId: params.id,
  availableSlots: ["10:00", "11:00", "14:00"],
}));
```

```tsx
// src/routes/reservation.tsx
import { useLoaderData } from "@tesselane/react";
import type { load } from "./reservation.server";

export default function Reservation() {
  const data = useLoaderData<typeof load>();

  return (
    <ul>
      {data.availableSlots.map((slot) => (
        <li key={slot}>{slot}</li>
      ))}
    </ul>
  );
}
```

The type-only import is erased from the client build. `useLoaderData<typeof
load>()` infers the awaited Loader return type, while the Loader implementation
and its module scope remain server-only. TESSELANE renders with this data on the
server and embeds one escaped JSON payload for the initial Hydration. The
client does not execute or refetch the Loader.

`useLoaderData<TData>()` can also be used with an explicitly shared data type.
Calling it on a route without Loader data throws a clear runtime error.

## SSR page navigation

`Link` and `navigate(to, { replace })` navigate between SSR pages without a
document reload when the current document was rendered by the server. The router
fetches the next route's Loader data and code in parallel, keeps the current
page on screen until both arrive, then updates `useLoaderData()`, `useParams()`
and the document Head together. Loaders run again on every navigation and
history entry; Hydration still reuses the embedded data.

Loader failures and network errors render the route's `__error.tsx` with a
generic message. See "SSR page navigation" in `packages/tesselane/README.md` for the
protocol, redirect, cache, and security behavior.

## Server Functions

Components import functions from `*.fn.ts` modules and call them like any async
function; the build replaces those modules with small stubs, so no server code
reaches the client. The React Integration only connects a server function
redirect to its SPA navigation (`Link`/`navigate`); calling, validation, and
security live in TESSELANE Core. See "Server Functions" in
`packages/tesselane/README.md`.

## Generate static routes

The React Integration provides the template used by TESSELANE Core's route
generator:

```bash
tesselane generate routes about overview contact
```

Generated `.tsx` files use a standard `export default function` component and
contain no TESSELANE-specific DOM, CSS, or extra libraries. The generator accepts
normal, single-segment static routes in this first version. Nested and dynamic
route generation remain manual.

## Route metadata

React routes can export static `metadata` or a synchronous
`generateMetadata({ pathname, params })` function. Site-wide defaults live in
the TESSELANE config. For example:

```tsx
import type {
  TesselaneMetadataContext,
} from "tesselane";

export function generateMetadata({
  pathname,
  params,
}: TesselaneMetadataContext) {
  return {
    title: `${params.slug} | Blog`,
    description: `Read ${params.slug}.`,
    canonical: pathname,
    openGraph: { type: "article" },
  };
}
```

TESSELANE resolves this metadata while generating static HTML and while handling
an SSR request. The React router resolves the same values after hydration and on SPA navigation,
including browser back and forward navigation, then updates managed Head
elements and `<html lang>`. See the TESSELANE Core README for all supported fields
and merge rules.

## Route code splitting

Normal page routes are emitted as separate Vite chunks. On the initial request,
TESSELANE loads only the shared client runtime and the chunk for the current page.
It waits for that page module before calling `hydrateRoot`, so the SSG content
and metadata hydrate without a loading fallback or Head mismatch.

During SPA navigation, TESSELANE dynamically imports the destination route and
then renders its component and applies its metadata. Previously loaded routes
remain cached by the browser. Static and dynamic SSG routes use the same path.

The special `__root.tsx`, `__error.tsx`, and `__not-found.tsx` modules stay in
the shared client entry. They provide the common layout, Error Boundary UI,
and 404 behavior without requiring every normal page chunk up front.

Route files can continue to export `metadata` or `generateMetadata()` next to
their component; no API or file-layout change is required. Because route
metadata is used on SPA navigation, it remains client-safe and synchronous.

## TypeScript

```json
{
  "extends": "@tesselane/react/tsconfigs/react",
  "include": ["src", "tesselane.config.ts"]
}
```

This template extends TESSELANE's strict common configuration and adds React JSX and Vite client types.

## Runtime APIs

```tsx
import {
  Link,
  navigate,
  useParams,
} from "@tesselane/react";
```

Server rendering helpers are available from `@tesselane/react/server` for TESSELANE
Core, framework tests, and advanced tooling. Normal user projects use
`tesselane build` and `tesselane start` instead.

## License

MIT
