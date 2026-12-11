# TESSELANE Core

**Build with less.** TESSELANE is a UI-agnostic framework core for file-based routing,
static site generation, and opt-in Node.js server rendering. UI rendering is
supplied by one Integration per project. The current Integration is
`@tesselane/react`.

[Official site](https://tesselane.dev/) · [Getting Started](https://tesselane.dev/docs/getting-started) · [GitHub Issues](https://github.com/hiro-web-studio/tesselane/issues) · [MIT license](LICENSE)

Layout-first authoring combines TESSELANE DOM, Column-Based CQI, CSS Aggregation,
and SP:PC pairs. Core supports SSG and opt-in Node.js SSR. The React Integration
supports Full Hydration and, on SSG routes, Zero-JS or explicit single-Cmp-UI
islands for Partial Hydration.

The config file is `tesselane.config.ts` (`defineTesselaneConfig` from
`tesselane/config`). The DOM template export is `tesselane` from
`@tesselane/react/dom`.

## Generate CSS from TESSELANE classes

Add explicit class rules to your existing `tesselane.config.ts`:

```ts
import { defineTesselaneConfig } from "tesselane/config";
import react from "@tesselane/react";

export default defineTesselaneConfig({
  integrations: [react()],
  css: {
    rules: {
      "demo/spacing:card": { padding: "8px", margin: "16px" },
      "demo-heading": { fontSize: "24px", fontWeight: 700 },
    },
  },
});
```

Use a rule name as a TESSELANE DOM class or a JSX `className`. TESSELANE escapes
selector characters such as `/` and `:`, converts camelCase properties, and
preserves kebab-case names and custom properties. Values accept CSS strings
or finite numbers. Numbers are emitted as written, so use strings such as
`"8px"` for dimensions with units. TESSELANE validates the declaration structure
and reports the offending config field. CSS property and value support follows
the target browser.

Vite generates a stylesheet linked in the initial HTML for dev, SSG, and
production SSR. Saving `tesselane.config.ts` updates rules in the browser.
Adding the first or removing the last rule reloads the document to update
its stylesheet link. If the rules are defined in an imported file, also
save `tesselane.config.ts` to trigger regeneration.

### Padding, margin, and radius

The build and development server generate standard rules found in static
TESSELANE DOM templates imported from `@tesselane/react/dom` and static JSX
`className` values in `src/`. Editing a source class regenerates the dev
stylesheet. Padding, margin, and radius variants (`md:p-4`), and dynamic
class expressions, are outside the supported set; `md:p-4` stays an
ordinary class.

- Padding uses `p`, `px`, `py`, `pis`, `pie`, `pbs`, `pbe`, `ps` and `pe`.
  Margin uses the same suffixes with `m`. `x` is inline and `y` is block.
  `s`/`e` alias inline start/end. Physical spacing classes such as `pt-4`
  and `ml-4` are outside the standard set.
- A spacing number is `number × baseStep` px at the column's max width,
  written as cqi of that column: `number × baseStep × 100 / column max
  width`. With the default 4px step, `p-4` is `1.25cqi` in a 1280px column
  and `1.136364cqi` in a 1408px column — 16px at either column's max width
  (see [Column max width and cqi](#column-max-width-and-cqi)).
  Values support decimal fractions, `0` and fixed `px` (1px). Numeric scale
  inputs are limited to 64 characters and 1,000,000. Margin also supports
  negative prefixes such as `-m-4` and `auto`.
- Bracket values retain their units, e.g. `p-[16px]` or `m-[2cqi]` (see
  [Arbitrary values of cqi utilities](#arbitrary-values-of-cqi-utilities)).
  `p-(--custom-space)` emits `var(--custom-space)`.
- `rounded` and its physical/logical edges and corners follow the
  Tailwind CSS v4 defaults, including bare `rounded` (0.25rem), `none`,
  `xs` through `4xl`, and `full`. They keep their rem values. Examples
  include `rounded-ss-lg`, `rounded-tl-[6px]`, and `rounded-(--curve)`.

Spacing scales with the column's actual inline size. In TESSELANE DOM every
`tsl-column` is an inline-size query container, so in a 1280px column `p-1`
is 4px at 1280px and 2px at 640px. A utility always uses the nearest
**ancestor** container: utilities written on the column itself (`R1[p-4]`)
use the next container outside it (an outer column, or the body / viewport),
and a column nested in another column becomes the reference for its own
descendants. For JSX, give a parent `container-type: inline-size` yourself.

### Column max width and cqi

Every cqi utility (padding, margin, gap, font size, and numeric flex basis)
is computed for the **max width of the column it is in**, so the same class
gives the same px whenever its column is at its max width and scales down
with the column below it:

| Column max width | `p-1` | `p-4` / `m-4` / `gap-4` / `basis-4` | `text-xl` |
|---|---|---|---|
| 640px | `0.625cqi` | `2.5cqi` | `3.125cqi` |
| 960px | `0.416667cqi` | `1.666667cqi` | `2.083333cqi` |
| 1280px | `0.3125cqi` | `1.25cqi` | `1.5625cqi` |
| 1408px | `0.284091cqi` | `1.136364cqi` | `1.420455cqi` |

`p-4` is 16px in each column at its max width; a 1280px column at 640px gives
8px, a 1408px column at 704px also 8px.

**Specify the width** with `maxWidth` (a pixel number) on a column (`RN`), a
`LayoutN`, or a `Section`:

```ts
tesselane`
  Section[]
    Layout1[]
      "1 2",
      R1[maxWidth="1280"]
        Detail[p-4 text-xl] "1.25cqi / 1.5625cqi"
      R2[maxWidth="1408"]
        Detail[p-4 text-xl] "1.136364cqi / 1.420455cqi"
`
```

A column's `maxWidth` is applied to the layout as
`max-inline-size: <n>px; box-sizing: content-box` (its content box is what
cqi refers to); the column keeps its grid area and is not centered in it.
In a named-area layout, `LayoutN[maxWidth]` sets `max-inline-size` on its `tesselane-dom`.
In a standard layout it caps the center track. In both modes,
`Section[maxWidth]` keeps its `max-width`. Units, `auto`, and variables are
syntax errors: the width must be known when the template is compiled.

Standard layouts carry `data-tsl-grid="standard"`. Their grid template is
`1fr minmax(0, var(--max-width, 100%)) 1fr`. The center uses the explicit
Layout maximum, then the available inherited width, then a sole region's
maximum. If no region supplies a maximum, the configured default column
width can supply it. Otherwise the CSS fallback fills the grid. An implicit
Layout fills its section and can use the default when the available width
is unknown. Keep CSS overrides of track sizes consistent with DSL widths
when calibrated CQI values are needed.

A standard column defaults to `column-2/3`. Its CQI reference can use the
center maximum. A full span uses the available outer width, and a side span
uses the mean of outer and center widths when both are known. A column's
own limit can further cap these widths. Named-area grids keep their own
placement rules. Each layout resolves its tracks independently.

The DOM base stylesheet uses low-specificity `:where()` rules. Set
`--color` or `--bg-color` on the element to theme it. Descendants normally
inherit the computed text color and have transparent backgrounds. Buttons
retain the platform background until styled. Color utilities keep their
existing `--tsl-*` declarations and override the defaults. The six DOM roles
default to full inline size. Grid columns stretch with automatic width to
accommodate padding and borders. Flex children use automatic width so
alignment, basis and intrinsic sizing work. Images are constrained to their
available width and retain their aspect ratio. These defaults are emitted
only for projects using TESSELANE DOM.

**How a column's width is found**, in this order:

1. its own `maxWidth` (capped by a width it inherits);
2. a width it inherits, only when it is guaranteed: its standard span is determined as above, or the column covers every
   track of a named-area Layout, and no TESSELANE
   inline padding, margin, or border width sits on the Section, Layout, or
   stacked wrapper (`+`) in between (inline wrappers `-` share their width, so they
   pass nothing on); a Layout inside a column inherits that column's width
   the same way;
3. `css.layout.columnMaxWidth`, a default for every other column — applied to
   the layout and to cqi;
4. otherwise it is **undetermined**: its cqi utilities keep the previous
   output (`css.utilities.spacing.referenceWidth` / `fontSize.referenceWidth`,
   1280 by default), and the build prints one warning per column with the
   classes involved. Set `css.layout.unresolvedColumns: "error"` to stop the
   build instead. Classes of your own (or `css.rules`) on the way are not
   inspected: if they add padding, set `maxWidth` on the column itself.

Elements without a column above them — a `Section`, a top-level `LayoutN`, a
top-level column's own utilities — refer to the body (or the viewport). For
them TESSELANE writes `min(<cqi>, <px>)` from their own static width
(`Section[maxWidth="1280" p-4]` → `padding: min(1.25cqi, 16px)`): exact from
that width up, scaling below it (exact when the element fills the body; the
viewport fallback includes the scrollbar and body margin). A nested column's
own utilities refer to the outer column. An inline-size container of your own
inside a column (e.g. `container-type` from your CSS) becomes the reference of
its descendants; TESSELANE cannot see it.

Style sets carry their column reference: `p-4` in a 1280px and in a 1408px
column are two rules, the same classes in two 1280px columns share one, and
width-independent sets (colors, radius, arbitrary values) are shared by all
columns. Identifiers stay deterministic, equal in SSG, SSR, and hydration.

**DSL and JSX.** Column widths are known only for TESSELANE DOM templates. A
static JSX `className` has no column at build time: its cqi utilities keep
the `referenceWidth` settings (one class, one rule, as before).

**Migrating from `referenceWidth`.** `css.utilities.spacing.referenceWidth`
and `fontSize.referenceWidth` keep working, now only for JSX classes and
undetermined columns. Add `maxWidth` to your columns (or Sections /
Layouts), or set `css.layout.columnMaxWidth` to the value you used as
`referenceWidth`; the build warnings list what is left. Projects without
`maxWidth` produce the same CSS and identifiers as before.

All explicitly configured `css.rules` entries continue to be emitted.
Using a standard class that also has an exact manual rule name produces a
conflict diagnostic. Unknown tokens have no generated style unless a
manual rule defines them.

### Arbitrary values of cqi utilities

Padding, margin, gap, and font size share one rule (and every cqi utility
added later follows it):

| Written | Output |
|---|---|
| a scale number or theme name (`p-4`, `m-2`, `gap-4`, `text-xl`) | converted to cqi of the reference width (`1.25cqi`, `0.625cqi`, `1.25cqi`, `1.5625cqi`) |
| an arbitrary value (`p-[16px]`, `m-[1rem]`, `gap-[2rem]`, `text-[20px]`, `text-[1.25rem]`) | **the written value and unit, never converted** (`16px`, `1rem`, `2rem`, `20px`, `1.25rem`) |

- Any CSS length unit works (`px`, `rem`, `em`, `ch`, `lh`, `%`, `cqi`,
  `cqw`, `vw`, `dvh`, `svi`, `pt`, `Q`, ...), as do `calc()`, `min()`,
  `max()`, `clamp()`, and `var()` with a fallback. Underscores are spaces
  (`p-[calc(100%_-_2rem)]`).
- Data-type hints `length:` and `percentage:` are accepted
  (`p-[length:16px]`, `gap-(length:--gap)`, `text-[percentage:80%]`).
  `text-(--x)` is a text color, as in Tailwind; write `text-(length:--x)`.
- Values are checked before any CSS is written: math is type-checked
  (`calc(1px*2px)`, `calc(2/1px)`, `calc(1px_+_2deg)`, a two-argument
  `clamp()`, and `calc(1rem+2px)` without spaces are rejected because
  browsers drop them), negative values are allowed only for margin, and
  declarations, URLs, comments, quotes, escapes, keywords other than
  `auto` for margin, and other functions (`env()`, `attr()`, `round()`, ...)
  are never accepted. A rejected token stays an ordinary class.
- `-m-[1rem]` is `calc(1rem * -1)`.
- Changing `spacing` or `fontSize` in `css.utilities` changes the standard
  values only; arbitrary values stay as written.

### Text, background, and border color

Use `text-<color>`, `bg-<color>`, or `border-<color>`. Border color also
supports `x/y/s/e/bs/be/t/r/b/l` following Tailwind CSS v4.3.5, including the
logical block and inline directions. Color classes do not set border width,
border style, font size, or background position.

The palette uses that release's 26 color families (shades 50–950), plus black
and white, shared through `--color-*` properties. Only references found in
static source and the corresponding palette variables are emitted.
The keywords `inherit`, `current`, and `transparent` work with each prefix.

- Literal values include `text-[#ff6600]`, `bg-[rgb(255,0,0)]`, and
  `border-[oklch(50%_0.2_90)]`. CSS variable shorthand is
  `text-(--brand-color)`. Underscores represent spaces within brackets.
- Opacity uses `color-mix(in oklab, …, transparent)` in modern browsers.
  For example, `bg-blue-500/25` is 25% and `text-red-500/[0.37]` is 37%.
  Literal percentages outside 0–100 and fractions outside 0–1 are rejected.
  Variable and CSS math modifiers are also supported.
- Color-only variants are `hover:` (a hover-capable pointer is required),
  `focus:`, `dark:` (system preference), and `md:` (width at least 48rem).
  These can be combined, e.g. `dark:hover:text-blue-400`. Other Tailwind
  variants and configuration conventions are outside the supported set.

Palette data is from [Tailwind CSS v4.3.5](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.5/packages/tailwindcss/theme.css)
and retains the Tailwind Labs MIT notice in the package and generated palettes.

### Typography

Class names and values follow Tailwind CSS v4.3.5.

| Class | Output |
|---|---|
| `text-xs` … `text-9xl` | `font-size` in cqi plus the size's default `line-height` |
| `text-<size>/<n>`, `text-<size>/[1.3]`, `text-<size>/tight` | font size with that line height |
| `text-[22px]`, `text-[length:1rem]`, `text-(length:--size)` | font size, units kept |
| `font-thin` … `font-black`, `font-[550]`, `font-(--w)` | `font-weight` (100–900) |
| `leading-none/tight/snug/normal/relaxed/loose`, `leading-6`, `leading-[1.5]` | `line-height` (`leading-<n>` is `n × 0.25rem`) |
| `tracking-tighter` … `tracking-widest`, `-tracking-wide`, `tracking-[0.1em]` | `letter-spacing` |

- A font size is px at the column's max width written as cqi, like
  spacing: `px × 100 / column max width`. In a 1280px column `text-xl` (20px)
  is `1.5625cqi` and `text-2xl` (24px) is `1.875cqi`, so text scales with the
  column (10px at 640px). Bracket values keep their units.
- `text-red-500` is a color and `text-xl` a size: a token is read as a color
  first and as a size second, as in Tailwind. `text-(--x)` is a color;
  write `text-(length:--x)` for a size.
- Line height precedence follows Tailwind: a size brings its default line
  height, `leading-*` wins over it in any class order, and `text-xl/7` sets
  both. When the size and `leading-*` use different variants
  (`text-xl md:leading-6`), the size's line height falls back through
  `--tsl-leading`; otherwise no variable is written.
- `font-sans`, `font-[bold]`, and other font family classes are not
  generated.

### Borders

| Class | Output |
|---|---|
| `border`, `border-0/2/4/8`, `border-[3px]`, `border-(length:--w)` | `border-width` (all sides) |
| `border-x/y/s/e/bs/be/t/r/b/l[-<n>]` | width of those sides (logical directions included) |
| `border-solid/dashed/dotted/double/hidden/none` | `border-style` |
| `border-<color>`, `border-t-<color>`, … | border color (see the color section) |

- A border is visible without a CSS reset: a width utility also writes
  `border-style: solid` unless a style utility is used. Tailwind gets the same
  result from its `@property --tw-border-style` initial value.
- Width, style, color, and `rounded-*` combine on one element: no shorthand
  (`border:`) is written, so none of them overrides another. When a width and
  a style use different variants (`border-2 md:border-dashed`), the style is
  shared through `--tsl-border-style`.
- Widths are whole pixels (`border-1.5` is not generated), like Tailwind.

### Shadows, rings, and opacity

| Class | Output |
|---|---|
| `shadow-2xs` … `shadow-2xl`, `shadow`, `shadow-none`, `shadow-[0_0_2px_red]`, `shadow-(--s)` | outer shadow |
| `inset-shadow-2xs/xs/sm/none`, `inset-shadow-[...]` | inner shadow |
| `ring`, `ring-0/2/4`, `ring-[3px]`, `ring-inset` | ring (1px by default) |
| `inset-ring`, `inset-ring-2`, … | inset ring |
| `shadow-<color>`, `inset-shadow-<color>`, `ring-<color>`, `inset-ring-<color>` (with `/<alpha>`) | color of that layer |
| `shadow-xl/20`, `inset-shadow-sm/50` | shadow with its color at 20% / 50% |
| `opacity-0` … `opacity-100`, `opacity-[.67]`, `opacity-(--o)` | `opacity` of the whole element |

- Shadow, inset shadow, ring, and inset ring are separate layers that
  combine, as in Tailwind: each sets its own `--tsl-*` variable and the
  element's `box-shadow` is
  `var(--tsl-inset-shadow), var(--tsl-inset-ring-shadow), var(--tsl-ring-shadow), var(--tsl-shadow)`.
  The layer variables are registered with `@property` (`inherits: false`,
  initial value `0 0 #0000`), so an element without a layer still renders
  and descendants never pick the layers up.
- `opacity-50` makes the whole element (including its text and children)
  translucent. Color alpha such as `bg-black/50` or `shadow-red-500/50`
  changes only that color. They can be combined.
- `drop-shadow-*` (a filter), `ring-offset-*`, and `outline-*` are not
  generated.

### Gap

`gap-<n>`, `gap-x-<n>`, and `gap-y-<n>` use the spacing scale (`gap-4` is
16px at the column's max width: `1.25cqi` in a 1280px column), plus `gap-px`, `gap-[10px]`, and
`gap-(--g)`. Gap is written in `util-spacing` together with padding and
margin and never changes `display`: it works where the element is already a
flex or grid container (an explicit `Wrapper`, a row, a `LayoutN` grid).

### Flex

| Class | Output |
|---|---|
| `basis-0`, `basis-0.5`, `basis-1`, `basis-4`, … | `flex-basis` on the spacing scale, cqi of the column (`basis-4` = 16px at its max width) |
| `basis-px`, `basis-auto`, `basis-full` | `1px`, `auto`, `100%` |
| `basis-1/2`, `basis-1/3`, … | `calc(1 / 2 * 100%)` (as Tailwind) |
| `basis-3xs` … `basis-7xl` | Tailwind's container sizes (`basis-xs` = `20rem`); edit with `css.utilities.containers` |
| `basis-[20px]`, `basis-[length:2rem]`, `basis-(--size)` | the written value |
| `flex-nowrap`, `flex-wrap`, `flex-wrap-reverse` | `flex-wrap` |
| `flex-1`, `flex-2`, `flex-auto`, `flex-initial`, `flex-none`, `flex-1/2`, `flex-[2_2_0%]`, `flex-(--f)` | `flex` (`1`, `2`, `auto`, `0 auto`, `none`, `calc(1/2 * 100%)`, …) |
| `grow`, `grow-0`, `grow-2`, `grow-[1.5]`, `grow-(--g)` | `flex-grow` |
| `shrink`, `shrink-0`, `shrink-2`, `shrink-[1.5]`, `shrink-(--s)` | `flex-shrink` |
| `order-first`, `order-last`, `order-none`, `order-1`, `-order-1`, `order-[15]`, `order-(--o)` | `order` (`-9999`, `9999`, `0`, `1`, `calc(1 * -1)`, …) |
| `flex` | `display: flex` |
| `flex-row`, `flex-col` | `flex-direction: row` / `column` (SP:PC `flex-col:row`) |
| `list-none` | `list-style-type: none` |

- Only the numeric `basis-<n>` scale is converted to cqi; fractions, names,
  keywords, arbitrary values, and the basis inside a `flex-*` shorthand keep
  Tailwind's values.
- The cascade follows Tailwind (order, flex, shrink, grow, basis, wrap), so
  `flex-1 basis-4` ends with `flex-basis: <basis-4>`.
- `flex-wrap` and friends apply where the element is a flex container: an inline
  wrapper (`-nav[flex-wrap]`), for example. Semantic wrappers share the
  same utility selectors as div wrappers.
- `order-*` changes the visual order only: the DOM order and `data-tsl-idx`
  stay as written.
- `flex`, `flex-row`, `flex-col`, and `list-none` exist for Button direction
  and horizontal lists (`Button[flex-col gap-2]`,
  `List[flex flex-row gap-4 list-none]`). Other display, direction, and
  list-style utilities (`inline-flex`, `flex-row-reverse`, `list-disc`, …)
  are not generated; they stay ordinary classes.

### Alignment, media, and positioning

| Utilities | CSS |
|---|---|
| `items-start`, `items-center`, `items-end` | `align-items: flex-start/center/flex-end` |
| `text-left`, `text-center`, `text-right`, `text-justify`, `text-start`, `text-end` | `text-align` |
| `static`, `relative`, `absolute`, `fixed`, `sticky` | `position` |
| `z-0`, `z-9999`, `-z-10`, `z-auto`, `z-[calc(var(--index)+1)]`, `z-(--layer)` | `z-index`, including arbitrary integer values |
| `object-contain`, `object-cover`, `object-fill`, `object-none`, `object-scale-down` | `object-fit` |
| `object-top-left`, `object-top`, `object-top-right`, `object-left`, `object-center`, `object-right`, `object-bottom-left`, `object-bottom`, `object-bottom-right` | `object-position`, also `object-[25%_75%]` and `object-(--crop)` |
| `aspect-auto`, `aspect-square`, `aspect-video`, `aspect-21/9`, `aspect-[2.35/1]`, `aspect-(--ratio)` | `aspect-ratio`. Define named ratios with `css.utilities.aspectRatio: { cinema: "21 / 9" }`. |

**Which element a utility styles.** Every utility written in a UI's brackets
styles the UI element itself (`h2.ui-heading`, `p.ui-detail`,
`img.ui-media` / `video.ui-media` / `audio.ui-media`, `button.ui-button`). The Cmp-UI around it is a bare
`div.cmp-ui` with `display: contents`. It keeps structural metadata and can
serve as an explicit Island boundary. Design utilities and `data-tsl-style`
belong to the UI itself.

```ts
tesselane`
  Section[maxWidth="1280"]
    Media[p-4 object-contain object-top] src="/images/01.webp"
    Heading2[p-4 hover:text-red-500] "見出し"
    Button[p-4 hover:text-red-500 type-button] "送信"
`
```

```html
<div class="cmp-ui" data-tsl-idx="1"><img class="ui ui-media util-spacing" src="/images/01.webp" alt="" data-tsl-style="s1vter5rxkk9"/></div>
<div class="cmp-ui" data-tsl-idx="2"><h2 class="ui ui-heading util-spacing" data-tsl-style="s1atq7fcf6uv">見出し</h2></div>
<div class="cmp-ui" data-tsl-idx="3"><button class="ui ui-button util-spacing" type="button" data-tsl-style="s1atq7fcf6uv">送信</button></div>
```

```css
.util-spacing:where([data-tsl-style="s1atq7fcf6uv"], [data-tsl-style="s1vter5rxkk9"]) {
  padding: 1.25cqi;
}
.ui:where([data-tsl-style="s1vter5rxkk9"]) {
  object-fit: contain;
  object-position: top;
}
@media (hover: hover) {
.ui:where([data-tsl-style="s1atq7fcf6uv"]):hover {
  --tsl-text-color: var(--color-red-500);
  color: var(--tsl-text-color);
}
}
```

- UI rules are written for `.ui` (specificity 0,1,0), so equal utilities on
  different UI types share one style set: `Heading2[p-4]`, `Detail[p-4]`,
  `Media[p-4]`, and `Button[p-4]` have one identifier and one rule. The usual
  rules still tell sets apart (column cqi reference, variants, SP:PC,
  values).
- The one exception is a table of UI types whose sets need extra
  declarations (`uiTargets` in `core/css/positioning.ts`): an `aspect-*` on
  Media also sizes the image (`inline-size: 100%; block-size: auto`), so a
  Media set with an aspect ratio has its own identifier. A future UI that
  needs such declarations adds its entry there.
- State variants refer to the UI element itself:
  `.ui:where([data-tsl-style="…"]):hover`, `:focus`.
- A UI without utilities gets no `data-tsl-style`.
- Without the Vite build (runtime parser) every written class stays on the
  UI element, and the structure is the same.

The native Media defaults have zero specificity:

```css
:where(tesselane-dom .ui-media) {
  display: block;
  inline-size: 100%;
}
:where(tesselane-dom :is(img, video).ui-media) {
  block-size: auto;
  object-fit: cover;
  object-position: 50% 50%;
}
```

`Media[aspect-square:video object-contain:cover object-left:right]` applies all
three properties to the image. A forced ratio sets an image box that
fills the available inline size and lets `object-fit` and `object-position`
control how the image is drawn inside it. `aspect-auto` uses intrinsic sizing.
Width and height attributes still describe the source image. Padding,
radius, position, and z-index apply to the image too (the Cmp-UI around it
has no box). Add `relative` on the intended
containing element explicitly when using absolute positioning.

| Logical offset utility | CSS |
|---|---|
| `inset-*` | `inset-inline` and `inset-block` |
| `inset-x-*`, `inset-y-*` | `inset-inline`, `inset-block` |
| `inset-s-*`, `inset-e-*` | `inset-inline-start`, `inset-inline-end` |
| `inset-bs-*`, `inset-be-*` | `inset-block-start`, `inset-block-end` |

Use the seven logical inset families for offsets. Examples include
`inset-0.5`, `-inset-4`, `inset-1/2`, `-inset-full`, `inset-auto`,
`-inset-px`, `inset-bs-[2rem]`, and `inset-e-(--offset)`. Numbers on the
spacing scale use Column-Based CQI, as padding, margin, gap, font size, and
flex basis do. At 1280px with the default scale, `inset-4` produces
`inset-inline: 1.25cqi; inset-block: 1.25cqi`. Percentages, explicit units,
CSS variables and keywords keep their CSS meanings. Percentages refer to the
positioned element's containing block. CQI refers to its query container.

For arbitrary `inset-[...]` values, use underscores between slots. One
value sets both axes. Two are block / inline. Three are block-start /
both inline sides / block-end. Four are block-start / inline-end /
block-end / inline-start. Functions such as `calc()`, `min()`, and `var()`
stay within a slot. A custom property in one slot must resolve to a single
length, percentage, or `auto`. The axis forms `inset-x-[...]` and
`inset-y-[...]` accept one or two values in their respective CSS logical
shorthands. For a negative prefix, the affected values must be numeric
lengths or percentages. The cascade applies all-sides utilities first,
then axes, then individual sides within the same responsive condition.

These families also support SP:PC, such as `relative:absolute`,
`text-center:start`, and `inset-bs-[10px]:[20px]`. Keep both sides in
the same family, for example `object-contain:cover` for object fit and
`object-center:top` for object position. Invalid explicitly written numbers
and arbitrary positioning values produce a source-line warning and no
utility CSS. A class defined in `css.rules` keeps its custom meaning.

### Background images, gradients, overflow, and white space

| Utility | CSS |
|---|---|
| `bg-none`, `bg-[url("/hero.webp")]`, `bg-[image:…]`, `bg-(image:--hero)` | `background-image` |
| `bg-linear-to-{t,tr,r,br,b,bl,l,tl}`, `bg-linear-45`, `-bg-linear-45` | `linear-gradient()` with a direction or integer angle |
| `bg-radial`, `bg-radial-[circle_at_25%_25%]` | `radial-gradient()` |
| `bg-conic`, `bg-conic-45`, `-bg-conic-45` | `conic-gradient()` |
| `bg-auto`, `bg-cover`, `bg-contain`, `bg-size-[cover,contain]`, `bg-size-(--size)` | `background-size` |
| `bg-{top-left,top,top-right,left,center,right,bottom-left,bottom,bottom-right}`, `bg-position-[25%_75%]`, `bg-position-(--position)` | `background-position` |
| `overflow-{auto,hidden,clip,visible,scroll}` | `overflow-inline` and `overflow-block` |
| `overflow-x-{auto,hidden,clip,visible,scroll}`, `overflow-y-{auto,hidden,clip,visible,scroll}` | `overflow-inline`, `overflow-block` respectively |
| `whitespace-{normal,nowrap,pre,pre-line,pre-wrap,break-spaces}` | `white-space`, on the UI element and inherited by its inline text |

Background-image, size, position, and color can be used together. `bg-none`
clears the image layer. Background styling on a Media component targets the
image element itself, like object fit, position, and aspect ratio.
For layered images, use `bg-[url("/first.webp"),_url("/second.webp")]`.
The generic typed forms include `bg-[length:100%_auto]`,
`bg-[size:cover,contain]`, and `bg-[position:25%_75%]`. An untyped background
variable continues to refer to a color. Quoted URLs in the DSL can contain
literal spaces. URL and custom-property names preserve underscores.

Use `from-*`, `via-*`, and `to-*` for stop colors and positions. For
example, `bg-linear-to-r from-indigo-500/80 from-10% via-purple-500 via-40% to-pink-500 to-90%`.
A position can be a percentage, an arbitrary length such as `via-[40px]`,
math such as `to-[calc(100%-20px)]`, or a typed variable such as
`from-(length:--start)`. A bare variable on a stop sets its color.
`via-none` removes the middle stop. Stops are local to each element.
Default positions are 0%, 50%, and 100%, with transparent default colors.

Generated directional and angle gradients interpolate in Oklab. Use
modifiers such as `/srgb`, `/hsl`, `/oklch`, and `/longer`
(the Oklch longer-hue route). Explicit gradient arguments such as
`bg-linear-[45deg_in_srgb,red,blue]` or `bg-conic-[from_30deg,red,blue]`
keep their own interpolation. All three gradient functions support
`bg-<kind>-(--gradient)` for arguments supplied as a CSS variable.
The stylesheet registers only the internal variables referenced by emitted
rules. Gradient stops require browser support for non-inheriting
`@property` registrations.

All these families use the existing SP:PC rules, for example
`bg-linear-to-r/srgb:to-b/oklab`, `from-10%:20%`, `via-purple-500:none`,
`bg-position-[25%_50%]:[50%_75%]`, and `whitespace-nowrap:pre-wrap`.
Background and stop values keep their original units.

The overflow axes follow writing mode. Axis utilities win over a
both-axes utility within the same condition. The generated CSS requires
support for `overflow-inline` and `overflow-block`. `overflow-hidden`
allows programmatic scrolling, while `overflow-clip` clips without making
that axis scrollable on its own. CSS rules for mixed-axis values still apply.
The documented minima for all five values are Chromium 135, Firefox 81,
and Safari 26. [MDN browser compatibility data](https://github.com/mdn/browser-compat-data/blob/main/css/properties/overflow-inline.json).

### Variants

`hover:`, `focus:`, `dark:`, and `md:` work on colors and on every family
above (typography, borders, shadows, rings, opacity, gap), and can be
combined (`dark:hover:shadow-lg`). Padding, margin, and radius keep their
previous behavior without variants. For SP / PC layouts use the responsive
pairs below instead of `md:`.

### Responsive pairs (SP:PC)

Write the SP (smartphone) and PC values of one utility in one class:
`utility-SP:PC`.

| Class | SP (body < 64rem) | PC (body ≥ 64rem) |
|---|---|---|
| `p-2:4`, `px-2:4`, `m-2:8`, `-m-2:4`, `m-2:-4` | `p-2`, `px-2`, `m-2`, `-m-2`, `m-2` | `p-4`, `px-4`, `m-8`, `-m-4`, `-m-4` |
| `gap-2:6`, `gap-x-1:px` | `gap-2`, `gap-x-1` | `gap-6`, `gap-x-px` |
| `text-sm:xl`, `text-xl/7:2xl` | `text-sm`, `text-xl/7` | `text-xl`, `text-2xl` |
| `font-normal:bold`, `leading-5:8`, `tracking-tight:wide` | `font-normal`, `leading-5`, `tracking-tight` | `font-bold`, `leading-8`, `tracking-wide` |
| `text-red-500:blue-500`, `bg-white:black`, `border-gray-300:red-500`, `border-t-gray-300:red-500` | the first color | the second color (same side) |
| `rounded-sm:lg`, `rounded:lg`, `rounded-tl-sm:xl` | `rounded-sm`, `rounded`, `rounded-tl-sm` | `rounded-lg`, `rounded-lg`, `rounded-tl-xl` |
| `border-1:2`, `border:2`, `border-x-2:4`, `border-solid:dashed` | `border-1`, `border`, `border-x-2`, `border-solid` | `border-2`, `border-2`, `border-x-4`, `border-dashed` |
| `shadow-sm:xl`, `inset-shadow-xs:sm`, `ring-2:4`, `ring-red-500:blue-500` | the first value | the second value |
| `opacity-50:100` | `opacity-50` | `opacity-100` |
| `p-[8px]:[16px]`, `text-[length:16px]:[length:24px]`, `p-2:[20px]`, `p-(--sp):(--pc)` | the first value (units kept) | the second value (units kept) |

- **Which side applies is decided by the body, values are measured by the
  column.** The PC side applies inside
  `@container body (inline-size >= 64rem)`, so the body's inline size decides
  SP / PC (not the viewport: with the browser's default 8px body margin the
  switch happens at a 1040px viewport). cqi values (`p-4` = `1.25cqi`) keep
  referring to the nearest `tsl-column`; a column's own utilities refer to the
  next container outside it, which is now the body instead of the viewport.
- The PC value takes the SP side's prefix, direction, and sign: `px-2:4` is
  `px-4` on PC, `border-t-gray-300:red-500` is `border-t-red-500`. A sign on
  the SP side applies to both (`-m-2:4`); a sign on the PC value makes only
  the PC side negative (`m-2:-4`); `-m-2:-4` is an error.
- Both sides must be the same utility: `text-xl:red-500` (size → color),
  `border-2:dashed` (width → style), or an invalid PC value (`p-2:red`) stop
  the build with a message naming the class and the template line. Classes
  whose SP side is not a utility (`demo/spacing:card`) stay ordinary classes.
- Arbitrary values keep their units and their validation on both sides; a
  colon inside `[...]` or `(...)` is never the pair separator.
- `hover:`, `focus:`, and `dark:` combine: `hover:bg-red-500:blue-500` is red
  on hover on SP and blue on hover on PC; `dark:text-white:gray-300` likewise.
  `md:` (a viewport query) cannot be combined with a pair in one class, and
  repeating a variant is an error. Padding, margin, and radius take no
  variants, as before.
- Cascade order: base, `hover:`, `focus:`, `md:`, PC, PC + `hover:`, `dark:`,
  `dark:` + PC. So on one element `md:text-red-500 text-gray-500:blue-500` is
  gray below 48rem (viewport), red from 48rem, and blue on PC. State variants
  keep their higher specificity (`:hover` wins over a PC value, as `hover:`
  wins over `lg:` in Tailwind). `leading-*` still wins over the line height of
  a size pair.
- `@media` keeps its roles: `dark:` (prefers-color-scheme), `hover:` (hover
  capability), and the existing `md:` (viewport width) are unchanged.
  Container queries are used only for the SP / PC switch.

The body container. When a project uses a pair, TESSELANE adds

```css
:where(body) {
  container-type: inline-size;
  container-name: body;
}
```

once to the generated stylesheet (with zero specificity, so your body rules
win). Making the body a size container has effects the CSS Containment
specification requires, measured in Chromium, Firefox, and WebKit:

- The body's **background no longer paints the whole canvas** (it stops at
  the body box). Put the page background on `html` (or on both).
- `body { overflow: hidden }` **no longer locks page scrolling** in Chromium
  and Firefox. Use `html { overflow: hidden }` for scroll locks.
- position `fixed` / `sticky`, `min-height: 100vh` / `100dvh`, grid and flex
  bodies, scrollbars, and cqi inside columns are unchanged.
- If you name your body container yourself, keep the name in the list
  (`container-name: app body`); otherwise PC values never apply.
- A named container (`container: card / inline-size`) between the body and
  an element does not change the switch: the query names `body`. Do not name
  another element `body`.
- `@container` applies to the body's descendants, never to `<body>` or
  `<html>` themselves; TESSELANE never writes pairs on them.

Change the condition in `tesselane.config.ts`:

```ts
css: {
  responsive: {
    container: "body",     // container name the PC side queries
    pc: "64rem",           // PC from this inline size (px, rem, or em)
    bodyContainer: "auto", // "auto" (only when pairs are used), "always", or "never"
  },
},
```

`"never"` leaves `<body>` untouched: give another element (an app shell)
`container: <name> / inline-size` yourself and set `container` to that name.
Saving the config updates the stylesheet in `tesselane dev` without reloading;
`data-tsl-style` identifiers do not change.

### Utility output for TESSELANE DOM

Inside TESSELANE DOM templates, recognized utilities are written once per
element as a style set instead of one class per utility. You keep writing
`p-4`, `rounded-lg`, or `text-red-500`; the built HTML carries group classes
and one stable identifier:

```html
<div class="wrapper util-spacing util-radius" data-tsl-flow="stack" data-tsl-style="s1ge9xby3foy">
  <div class="cmp-ui" data-tsl-idx="1">
    <h2 class="ui ui-heading" data-tsl-style="s1yecz8y3sev">Title</h2>
  </div>
</div>
```

```css
.util-spacing:where([data-tsl-style="s1ge9xby3foy"]) {
  padding: 1.25cqi;
  margin-inline: 0.625cqi;
}
.util-radius:where([data-tsl-style="s1ge9xby3foy"]) {
  border-radius: 0.5rem;
}
.ui:where([data-tsl-style="s1yecz8y3sev"]) {
  --tsl-text-color: var(--color-red-500);
  color: var(--tsl-text-color);
}
```

With typography, borders, and effects, for example
`Heading2[text-xl font-bold tracking-wide border-2 border-red-500 shadow-md ring-2]`:

```css
.ui:where([data-tsl-style="s9k1..."]) {
  --tsl-border-color: var(--color-red-500);
  border-color: var(--tsl-border-color);
  border-style: solid;
  border-width: 2px;
  font-size: 1.5625cqi;
  line-height: calc(1.75 / 1.25);
  font-weight: 700;
  letter-spacing: 0.025em;
  --tsl-shadow: 0 4px 6px -1px var(--tsl-shadow-color, rgb(0 0 0 / 0.1)), 0 2px 4px -2px var(--tsl-shadow-color, rgb(0 0 0 / 0.1));
  --tsl-ring-shadow: var(--tsl-ring-inset,) 0 0 0 2px var(--tsl-ring-color, currentcolor);
  box-shadow: var(--tsl-inset-shadow), var(--tsl-inset-ring-shadow), var(--tsl-ring-shadow), var(--tsl-shadow);
}
```

- Padding, margin, and gap share `util-spacing`, radius uses `util-radius`,
  and colors, typography, borders, shadows, rings, and opacity are written
  for the element's role class (`tesselane`, `column`,
  `row`, `wrapper`, `ui`, `ui-inline`; a `section`, a list's `ul`, and its
  `li` use their tag; the Cmp-UI never gets a style set). Several utilities of
  one element are merged into one declaration block in the same order the
  one-class rules used, so the result is the same.
- `data-tsl-style` is a hash of the normalized utility set (duplicates
  removed, sorted, color variants sorted). Class order and repetition do not
  change it, equal sets share one rule set across routes, and different sets
  are collision-checked at build time. It does not depend on configured
  values, so changing a value only updates the stylesheet.
- The identifier sits inside `:where()`, so every rule keeps the specificity
  of a single class: `css.rules`, variants, and your own CSS win or lose
  exactly as with the previous one-class rules.
- Colors are carried in `--tsl-text-color`, `--tsl-bg-color`, and
  `--tsl-<border property>` registered with `@property { inherits: false }`,
  so descendants never pick them up. The same applies to every other
  `--tsl-*` variable (shadow layers, ring color, `--tsl-leading`, ...); only
  the variables that are used are registered.
- Rules are written variant by variant (base rules, then `hover:`, `focus:`,
  `md:`, `dark:` and their combinations). Style sets with exactly the same
  declarations in a variant share one rule, and the composed `box-shadow`
  declaration is shared by all style sets of a variant that use shadows or
  rings.
- Only written utilities produce rules. Unknown classes stay on the element.
  `util-spacing` and `util-radius` are reserved and cannot be written or
  defined in `css.rules`.
- Static templates are compiled at build time (and by `tesselane dev`) into an
  element tree, which the server and the browser both render; the browser
  bundle needs no utility parser. A template call that was not compiled (for
  example outside Vite) renders the same structure but keeps the written
  classes.

Static JSX `className` values keep the previous output (one rule per class,
`.p-4 { ... }`), so existing JSX keeps working unchanged. Aggregation
currently applies to TESSELANE DOM templates only.

Aggregation trades some size for consistency; measure it for your pages with
`pnpm measure:tesselane` (see the repository README). Each distinct style
set has its own rules, so many elements with unique values produce more CSS
than one rule per class would.

### Customizing utilities

Change the utility tokens in `tesselane.config.ts`; nothing in `node_modules`
needs to be edited:

```ts
export default defineTesselaneConfig({
  integrations: [react()],
  css: {
    rules: { /* explicit class rules, as before (optional) */ },
    utilities: {
      // Column width (px) at which a spacing step equals baseStep px.
      spacing: { referenceWidth: 1408, baseStep: 4 },
      // rounded-<name>; DEFAULT sets bare `rounded`.
      radius: { lg: "0.625rem", card: "12px", DEFAULT: "0.25rem" },
      // text-<name>, bg-<name>, border-<name>, ring-<name>, ... (--color-*).
      colors: { brand: "oklch(60% 0.2 250)" },
      // text-<name>: px at fontSize.referenceWidth (defaults to
      // spacing.referenceWidth), optionally with a default line height.
      fontSize: { referenceWidth: 1280, xl: 20, "2xl": 24, hero: { size: 56, lineHeight: "1.1" } },
      fontWeight: { bold: 700 },             // font-<name>
      letterSpacing: { wide: "0.025em" },    // tracking-<name>
      lineHeight: { cozy: 1.4 },             // leading-<name>, text-<size>/<name>
      shadow: { card: "0 2px 8px rgb(0 0 0 / 0.12)" }, // shadow-<name>; DEFAULT = bare `shadow`
      insetShadow: { well: "inset 0 1px 2px rgb(0 0 0 / 0.1)" }, // inset-shadow-<name>
    },
  },
});
```

- `spacing.baseStep` is a positive number up to 1000 with up to four
  decimals (default 4): the px of one step at the column's max width.
  `spacing.referenceWidth` (integer from 1 to 100000, default 1280) and
  `fontSize.referenceWidth` are the reference for JSX classes and for
  undetermined columns only (see
  [Column max width and cqi](#column-max-width-and-cqi)). Values that are
  not exact are rounded to six decimals.
- `css.layout: { columnMaxWidth, unresolvedColumns }` sets the default
  column max width (px, applied to layout and cqi) and whether an
  undetermined column is a warning (`"legacy"`, default) or an error
  (`"error"`).
- `containers` adds or replaces the named sizes of `basis-<name>`
  (`{ card: "22rem" }`); names start with a letter.
- `radius` adds or replaces names used by `rounded-<name>` and its sides and
  corners. Names are lowercase and cannot be a side or corner (`t`, `tl`, …).
  Values follow the bracket grammar (lengths, percentages, safe math, and
  variables; up to four values and an optional `/`).
- `colors` adds or replaces palette names. Values must be a single CSS color.
  Overriding a Tailwind name changes it for the project only; the default
  palette is unchanged.
- `fontSize` names map to px numbers (positive, up to 10000, four decimals)
  or `{ size, lineHeight }`. A number alone keeps the default line height of
  a Tailwind name (`xl: 20` keeps `calc(1.75 / 1.25)`). `referenceWidth` is
  separate from `spacing.referenceWidth` and defaults to it. A font size name
  cannot also be a color name, because `text-<name>` would be the color.
- `fontWeight` values are whole numbers from 1 to 1000; `letterSpacing`
  values are lengths (`"0.025em"`); `lineHeight` values are numbers or line
  heights (`"1.5rem"`). Their names start with a letter, so numeric classes
  such as `leading-6` keep the spacing scale.
- `shadow` and `insetShadow` values are `box-shadow` values; layers without
  `inset` get it in `insetShadow`. Their colors work with `shadow-<color>`
  and alpha modifiers like the defaults.
- The defaults are the Tailwind CSS v4.3.5 values described above. Every
  value is validated, and an error names the field.
- A class defined in `css.rules` keeps that rule when it is also a typography,
  border, shadow, ring, opacity, or gap utility (these families were
  ordinary class names before), so existing projects are unaffected. For
  padding, margin, radius, and color a same-named rule is still reported as
  a conflict.

Saving the config updates the stylesheet in `tesselane dev`. When a change turns
a class into a utility (or back), the templates are recompiled and the page
reloads.

The utility implementation is split by responsibility in
`packages/tesselane/src/core/css/`: theme tokens (`tokens.ts`,
`typography-tokens.ts`, `effect-tokens.ts`), utility
definitions (`definitions.ts`), the syntax-only parser (`parser.ts`), value
validation (`values.ts`), the resolver (`resolver.ts`), project overrides
(`theme.ts`), the shared template compilation (`compile.ts`), and the emitter
(`emitter.ts`). A new output style is added in the emitter without touching
the parser, the resolver, or the DOM generator.

## TESSELANE DOM parser and structure

`tesselane/dom` exports the UI-independent `parseTesselaneDom(source)` parser,
`TesselaneDomDocument` / `TesselaneDomElement` AST types, and line-numbered
`TesselaneDomSyntaxError`. Elements retain attributes, class tokens, text,
children, and grid rows.

The parser accepts `Heading1[]` through `Heading6[]`. The AST stores
their level as `headingLevel`. Migrate `Heading[]` to `Heading2[]`
and `Wrapper[]` to `+[]`. The build reports both migrations with the
template line. Write ordinary block UI as siblings inside a wrapper. The
[React DOM guide](../react/README.md#generated-structure) lists the wrapper
forms and the HTML models for composite elements.
The tree uses `h1` through `h6` with the shared `ui-heading` role and a
low-specificity heading reset inside `tesselane-dom`. It carries a natural
anchor base for each automatic ID so the React renderer can disambiguate
repeated headings across templates in a page.

Text strings in headings, Detail, Button, Link, and the text shorthand of
Li, Dt, Dd, Th, Td, and Caption use a shared recursive parser.
Plain words remain strings. A flat inline part keeps its `kind`, `classes`
and `text` shape. An inline part with embedded children carries ordered
`content: TesselaneDomInline[]` in place of `text`. Narrow on `content` when
reading the AST. The containing element's `text` still gives its plain
text, with Ruby readings and break nodes excluded. Heading IDs traverse
the same content, with `br` as a separator and `wbr` as an optional break
within a word.

New phrasing elements are `wbr`, Abbr, Cite, Q, Dfn, Kbd, Samp, Var, Time,
Data, Bdi and Bdo. Attribute utility tokens stay in AST `classes`. The
shared tree builder validates and applies supported attributes before
the CSS resolver, separating attributes from style-set identity. The
runtime renderer and Vite compiler share the same tree content.
`data-tsl-style` goes on the styled embed, and a nested `br[sp]` or `br[pc]`
activates the existing SP:PC CSS rules. See the [React Integration README](../react/README.md#nest-inline-content)
for examples, attribute rules and HTML constraints.

Button, Link (block, inline `{Link[…]…}`, and composite), lists
(`List[ul|ol|dl]` with `Li` / `Dt` / `Dd`), and tables (`Table`, `Caption`,
`Thead`, `Tbody`, `Tfoot`, `Tr`, `Th`, `Td`, `Colgroup`, `Col`) follow the
HTML content models; the parser and the tree builder report violations with
their line. A list node carries `list: { tag: "ul" | "ol" | "dl" }` (the
removed `+list` / `-list` used `list: { flow }`); the text of an item or a
cell is a `Detail` child in the AST. Valued attribute utilities (`href-…`,
`colspan-2`, `aria-label-[…]`) are resolved by the tree builder like the
fixed ones. The tree reports the UIs it uses (`buttons`, `links`, `lists`,
`tables`), and the generated stylesheet adds their default rules only for
projects whose templates use them. See the [React Integration README](../react/README.md#lists)
for the syntax.

`buildTesselaneTree(document)` turns the AST into the element tree that
renderers draw (`TesselaneTree`: tag, role, classes, attributes, structural
inline styles, text, children). `tesselaneStructure` holds the current HTML
vocabulary (tags, role classes, modifier rules, attribute names) in one place.
The tree is plain JSON, so the build can embed it. The optional React renderer
is documented in `@tesselane/react` under TESSELANE DOM; Core has no React
dependency.

### Vite settings for Media assets

TESSELANE reads `publicDir` and `base` from the project's `vite.config.*`.
Its Integration plugins still own the framework's Vite builds. `publicDir`
can be disabled with `false` or an empty string. Choose a dedicated asset
directory so it does not contain the project root. For example:

```ts
export default {
  publicDir: "static",
  base: "/delivery/",
};
```

A file at `static/photos/hero.webp` can be declared as
`Media[] "hero.webp"`, giving `/delivery/photos/hero.webp`. Dev, preview
and Node SSR serve prefixed assets. Deploy routes at the domain root.
A Vite asset base only prefixes assets. Routing and Link destinations
keep their root-based behavior. An HTTP(S) base uses the origin in builds and the path prefix
locally in dev. Deploy those assets to the configured host. The relative
Vite bases `""` and `"./"` use root URLs because a route module and its
media can also be rendered at different directory depths. Restart the
development server to apply changes to `vite.config.*`.

The compiler lazily indexes filenames and caches local dimensions for
the build/dev session. Dev invalidates them when public files change.
The browser and production SSR use compiled URLs and dimensions. A
runtime template that Vite cannot statically compile should use a
root-relative or HTTP(S) URL and explicit dimensions when needed.
Browser runtime does not search the filesystem or read image headers.

The dimension reader inspects a bounded prefix, including JPEG EXIF
orientation, and leaves dimensions absent when no trustworthy pair is
available. SVG can use absolute lengths or a valid `viewBox` ratio; CSS-
dependent lengths alone do not supply sizes. External URLs are not
fetched for metadata. See the [React Integration Media guide](../react/README.md#media)
for DSL, attribute utilities, the layout default, and responsive images.

#### Media development ledger

| ID | Future work |
| --- | --- |
| AF-001 | Heading-driven table of contents |
| AF-011 | WebP and AVIF conversion |
| AF-012 | Image compression |
| AF-013 | Resolution variants for `srcset` |
| AF-014 | Media optimization CLI |
| PF-001 | Measuring heading ID allocation |

Video/audio responsive sources, inline SVG manipulation, 3D media, and
generated resolution variants remain future work.

### Built-in Lucide icons

TESSELANE resolves `Icon[] "mail"` and `{Icon[]mail}` from the official
[`@lucide/icons` catalogue](https://lucide.dev/icons/) during the Vite template
transform. Core uses the pinned package when building its own distribution.
The npm tarball includes a compact build-time catalogue in `dist/lucide/`.
Projects can use Icon with the two TESSELANE packages they already install.

Compiled templates contain only the SVG geometry they use. SSR and Zero-JS
send that geometry in the initial HTML. The browser has no Lucide catalogue
or icon transport to load. For usage, utilities, and accessible names, see
the [React Integration Icon guide](../react/README.md#icon-and-button).

Core includes the original Lucide license at `dist/lucide/LICENSE`, including
the ISC copyright notice for Lucide Icons and Contributors and the MIT notice
for Feather-derived icons by Cole Bemis. When compiling an app with icons,
Vite includes `tesselane-lucide.LICENSE-*.txt` among the build assets. Deploy
the complete output so those notices accompany the distributed icons.

### Native form documents

TESSELANE DOM forms and their native controls compile into the same shape
for SSG, SSR, and development. Standard GET, POST, and multipart submission
also work on `hydration = "none"` routes. Provide the server endpoint and
server-side validation in your application. The form compiler validates
structural restrictions inside a template and recognizes typed attribute
utilities independently of CSS aggregation. See the
[React Integration form guide](../react/README.md#forms) for the DSL,
initial values, accessible labels, and native submission.

Form development candidates include simplifying long Select declarations
and supporting the HTML Customizable Select structure after release.

## Requirements

- Node.js 22.12.0 or later
- TypeScript is included with TESSELANE
- Vite is included with TESSELANE

Users do not need to install Vite separately. `tesselane add react` adds the React-specific packages and a direct TypeScript development dependency for editor compatibility.

## Install React support

Use an empty project with Node.js 22.12.0 or later:

```bash
npm init -y
npm install tesselane
npx tesselane add react
npm run dev
```

For pnpm:

```bash
pnpm init
pnpm add tesselane
pnpm exec tesselane add react
pnpm dev
```

`add react` creates starter files only when they are absent. For local package
testing, pass a matching React Integration tarball with `--from <tarball>`.

## CLI quick reference

Run the commands below using `npm exec --` or `pnpm exec`, or use the project
scripts created by `add react`.

| Command | Purpose |
| --- | --- |
| `tesselane dev` | Start the development server |
| `tesselane build` | Generate static output and the server bundle when needed |
| `tesselane preview` | Preview built static output |
| `tesselane start` | Run the built Node.js server for SSR, API Routes or Server Functions |
| `tesselane check` | Check configuration, types and available build output |
| `tesselane add react [--from <tarball>]` | Set up the React Integration |
| `tesselane generate routes <route...>` | Generate static page files |
| `tesselane --help` / `tesselane --version` | Show usage or the installed version |

## Configuration

```ts
import { defineTesselaneConfig } from "tesselane/config";
import react from "@tesselane/react";

export default defineTesselaneConfig({
  integrations: [react()],
  site: {
    url: "https://example.com",
    metadata: {
      title: "Example Site",
      description: "Built with TESSELANE.",
      htmlLang: "en",
      favicon: "/favicon.svg",
      robots: { index: true, follow: true },
      openGraph: {
        siteName: "Example Site",
        type: "website",
        images: ["/og-default.png"],
      },
      twitter: {
        card: "summary_large_image",
        images: ["/og-default.png"],
      },
    },
  },
  server: {
    port: 3100,
    strictPort: true,
  },
});
```

Exactly one UI Integration is currently supported. Missing or multiple Integrations produce an explicit error.

`site.url` is optional. When supplied, it must be an HTTP(S) origin without a
path, query, or hash. TESSELANE uses it to resolve relative canonical and social
image URLs.

### Configuration validation

`tesselane.config.ts` must default export an object. `defineTesselaneConfig()` provides
TypeScript guidance, and TESSELANE also validates the loaded value at runtime so
plain JavaScript, type assertions, and dynamically produced values fail with a
specific setting path.

The supported top-level options remain:

- `integrations`: exactly one valid UI Integration, such as `react()`
- `site`: an object with `url` and/or `metadata`
- `server`: an object with `port` and/or `strictPort`

`server.port` must be an integer from `1` through `65535`.
`server.strictPort` must be a boolean. Unknown or misspelled options are
rejected rather than ignored. Metadata objects receive the same unknown-field
checks, and `twitter.card` must use a supported card value.

`tesselane dev` validates the development configuration. `tesselane build` and
`tesselane check` both load and validate the production configuration before
doing other work, so they report the same configuration and Integration
errors. `tesselane preview` only serves an already generated `dist/` directory
and does not reevaluate project configuration.

## Static document rendering

Add a server-only sidecar to an SSG route to render it without TESSELANE's
client runtime:

```ts
// src/routes/document.server.ts
export const hydration = "none";
```

```tsx
// src/routes/document.tsx
import { tesselane } from "@tesselane/react/dom";

export const metadata = { title: "Document" };

export default function Document() {
  return tesselane`
    Section[maxWidth="640"]
      Layout1[]
        "1 2",
        R1[maxWidth="320"]
          Detail[p-2:4 rounded-lg] "First column"
        R2[maxWidth="320"]
          Detail[p-2:4 rounded-lg] "Second column"
  `;
}
```

Omitting the setting or exporting `hydration = "full"` uses the existing
Hydration behavior. The setting is explicit and `hydration = "none"` requires
SSG. It also works for generated dynamic SSG paths. A static document can use
`defineLoader()` and `useLoaderData()` to render build-time data. The Loader
receives route params and a synthetic GET for the page, without visitor
cookies or query strings. Its return value isn't serialized into the HTML.
HTTP response controls require SSR.

In production the static document loads HTML, CSS and any other referenced
assets without React, the TESSELANE client router, or Hydration data.
Scripts explicitly included by the site still run. Links into and out of
static documents use browser navigation, including normal history and
hash links. Navigation between hydrated pages keeps the existing behavior.

The entire React tree, including the shared layout, remains server-rendered
HTML. React events, effects and state updates cannot run on the client, so
use full Hydration for interactive components such as a theme switcher,
copy button, client Server Function calls, or dynamic forms. Native HTML
links and ordinary form submissions still work when their targets support
them. This mode does not analyze components to decide if they are interactive.

In `tesselane dev`, Vite's client handles updates. Editing a static document
reloads it to display freshly rendered HTML.

### React islands

Use `hydration = "full"` (the default) for page interactivity on SSG
and SSR routes, or `hydration = "none"` for an SSG document with no
client React. On an SSG route with `hydration = "islands"`, only
explicitly selected components hydrate. A document without islands
sends no framework JavaScript.

```tsx
// src/islands/Counter.tsx
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";

export default function Counter({ start }: { start: number }) {
  const [count, setCount] = useState(start);
  return tesselane.fragment`
    Button[onClick=${() => setCount(count + 1)}] "Count ${count}"
  `;
}
```

```tsx
// src/routes/demo.server.ts
export const hydration = "islands";
```

```tsx
// src/routes/demo.tsx
import { Island } from "@tesselane/react/island";
import { tesselane } from "@tesselane/react/dom";
import Counter from "../islands/Counter";

export default function Demo() {
  return tesselane`
    Section[]
      +[]
        Heading2[] "Static heading"
        ${<Island source="/src/islands/Counter.tsx" component={Counter} props={{ start: 2 }} />}
        ${<Island source="/src/islands/Counter.tsx" component={Counter} props={{ start: 8 }} />}
  `;
}
```

`source` identifies the matching default export under `src/islands/`.
`Island` requires one stable top-level Cmp-UI, for example a fragment
with a single Button or form field. It reuses that element as the browser
root and hydrates the children with an instance-specific identifier.
Static neighbours do not hydrate. Unique roots share React assets and
keep independent state and local Context. Props must be JSON-serializable
and are visible to the browser. Components and all client imports must be
browser-safe. The older `ExperimentalIsland` export remains available
with its original enclosing div.

Island routes use document navigation. Development edits can reload the
document. Nested islands, request-time SSR islands, shared state between
roots, portals, and deferred hydration are outside the supported scope.

## Node.js SSR

Routes remain static by default. Opt a page into request-time rendering by
adding a matching `.server.ts` file:

```ts
// src/routes/live.server.ts
export const render = "server";
```

```tsx
// src/routes/live.tsx
export const metadata = {
  title: "Live page",
  description: "Rendered for every HTTP request.",
};

export default function Live() {
  return <h1>Live page</h1>;
}
```

Build and start the hybrid SSG/SSR output:

```bash
tesselane build
tesselane start
```

During development, the same route renders on each document request:

```bash
tesselane dev
# open http://localhost:3000/live
```

`tesselane dev` evaluates the matching `.server.ts` module in Vite's server
environment and uses the same TESSELANE Core Request Handler and UI server
renderer as production. Page and metadata edits are reflected without a
production rebuild. The browser still receives the normal Vite client entry,
so the server HTML hydrates and React Fast Refresh remains available.

`tesselane build` keeps normal routes in the existing SSG output and only emits
opted-in routes into `dist/server/`. `tesselane start` runs the generated Node.js
server, serves SSG HTML and public/client assets first, then dispatches SSR
document requests through the TESSELANE Core Request Handler. `HOST` and `PORT`
override the generated defaults:

```bash
HOST=127.0.0.1 PORT=8080 tesselane start
```

Dynamic SSR routes use the same file router and params as SSG, but do not need
`generateStaticParams()`:

```ts
// src/routes/posts/[slug].server.ts
export const render = "server";
```

### Server Loader data

An SSR route can load request-specific data in the same server-only module:

```ts
// src/routes/reservation.server.ts
import { defineLoader } from "tesselane/server";

export const render = "server";

export const load = defineLoader(async ({
  request,
  url,
  params,
  signal,
}) => {
  const locale = request.headers.get("accept-language");

  return {
    message: url.searchParams.get("message") ?? "Reservation",
    locale,
    slug: params.slug,
    availableSlots: ["10:00", "11:00", "14:00"],
    aborted: signal.aborted,
  };
});
```

`load()` receives:

- `request`: the Web-standard `Request`
- `url`: the parsed request `URL`
- `params`: decoded dynamic route parameters
- `signal`: the request `AbortSignal` (the same signal as `request.signal`)
- `response`: server-only HTTP status, header, redirect, and cookie controls

The function may return data directly or through a Promise. It runs once for
each SSR document request in both `tesselane dev` and `tesselane start`. Loader data
is available only on `render = "server"` routes; using `load()` with a static
route is a configuration error.

The explicit return value is the only Loader state sent to the browser. TESSELANE
does not automatically serialize request headers, cookies, environment
variables, or module scope. Returned data must contain only JSON-compatible
plain objects, arrays, strings, finite numbers, booleans, and null. TESSELANE
rejects undefined, BigInt, functions, symbols, non-finite numbers, sparse or
cyclic structures, class instances such as Date, accessors, and reserved
prototype keys. The serialized payload is limited to 1 MiB.

TESSELANE escapes `<`, `&`, and JavaScript line separators before inserting the
payload into an `application/json` script. Loader exceptions and unsupported
data produce a generic HTTP 500 body without exposing the error to the client.
An interrupted request aborts the Loader and does not render the page.

HTTP status, response headers, redirects, and cookie mutation are deliberately
not part of the Loader return value. Use the separate response controller in
the same Loader context.

### SSR response control

The Loader context provides a mutable response controller while its return
value remains page data:

```ts
// src/routes/reservation.server.ts
import { defineLoader } from "tesselane/server";

export const render = "server";

export const load = defineLoader(async ({
  request,
  response,
  url,
}) => {
  if (!request.headers.get("authorization")) {
    response.cookies.delete("session");
    response.redirect("/sign-in?from=/reservation", 303);
  }

  response.setStatus(202);
  response.headers.set("x-reservation-state", "pending");
  response.headers.set("cache-control", "private, no-store");
  response.cookies.set("reservation-view", "calendar", {
    httpOnly: true,
    maxAge: 3600,
    sameSite: "lax",
    secure: url.protocol === "https:",
  });
  response.cookies.delete("old-reservation-view");

  return {
    message: "Reservation",
  };
});
```

The response API is UI-agnostic and owned by TESSELANE Core:

- `response.setStatus(status)` selects the status of a successfully rendered
  SSR HTML response
- `response.headers` is a Web-standard `Headers` instance
- `response.redirect(location, status?)` ends the Loader with a same-origin
  redirect; supported statuses are 301, 302, 303, 307, and 308
- `response.cookies.set(name, value, options?)` appends one `Set-Cookie`
- `response.cookies.delete(name, options?)` expires the matching cookie

Cookie values are percent-encoded. Cookies default to `Path=/`, `HttpOnly`, and
`SameSite=Lax`; `Secure` defaults on HTTPS requests. Options include `domain`,
`expires`, `httpOnly`, `maxAge` in seconds, `path`, `sameSite`, and `secure`.
`SameSite=None` requires `Secure`. The `__Secure-` and `__Host-` prefix rules,
request-host Domain boundary, 4096-byte per-cookie limit, and a 50-cookie
response limit are enforced.
Multiple cookies remain separate `Set-Cookie` headers through the Node Adapter.

Redirect targets must resolve to the current request origin. TESSELANE emits an
origin-relative `Location` value and rejects external targets, credentials,
control characters, and unsupported redirect statuses. Paths that normalize to
`//host` (for example `/.//host`) are emitted as `/.//host` so browsers never
read them as protocol-relative URLs. Native `Headers`
validation rejects newline injection. TESSELANE also reserves transport and
document headers including `content-length`, `content-type`, `location`,
`set-cookie`, and `x-tesselane-rendered`; use the dedicated APIs instead.

SSR HTML and redirects default to `Cache-Control: no-store`, so personalized
responses are not shared by default. A Loader may explicitly set a different
cache policy, and is then responsible for its safety. Cookies, request headers,
environment variables, and other server state are never copied into the Loader
HTML payload unless the Loader explicitly returns them as data.

Response precedence is deterministic:

1. non-GET/HEAD requests return 405 before route server code runs
2. `response.redirect()` returns immediately without React rendering or Loader
   data serialization
3. Loader, validation, or React render errors return a generic 500 and discard
   pending status, headers, and cookies
4. a successful custom status overrides the normal matched-route 200
5. an unmatched route remains 404; Metadata is resolved only while rendering

HEAD requests run the same SSR logic and return the same status and headers as
GET, without a response body. Response control is SSR-only because `load()` is
SSR-only; placing `load()` on a static route remains a build/dev configuration
error. Client Error Boundaries do not intercept Loader or server render errors.

`render = "server"` and `generateStaticParams()` are intentionally mutually
exclusive in STEP 1. Existing dynamic SSG routes continue to use
`generateStaticParams()` with an implicit static render mode. An explicit
`render = "static"` is also accepted.

The Node adapter owns HTTP transport and safe static-file delivery. TESSELANE
Core owns route matching, 200/404/405/500 response behavior, document and Head
generation, while the React Integration owns React HTML rendering and
Hydration. The Core Request Handler uses Web-standard `Request` and `Response`
so a future non-Node adapter does not need React-specific behavior.

SSG pages continue to use SPA navigation. A link from an SSG document to an SSR
pathname performs a full document request in development and production; the
returned SSR document then hydrates normally. Navigation that starts inside an
SSR document is described in [SSR page navigation](#ssr-page-navigation).
Normal pages keep the existing client-rendered Vite development experience,
including Fast Refresh and route-file create/delete/rename handling.
`tesselane preview` remains a static-output preview; use `tesselane start` to exercise
the built production server.

Server-only modules are evaluated only through Vite's SSR module runner. They
are not imported by the generated client entry, and a direct client import of
a `.server.ts` module is rejected.

SSR pages are not added to the generated sitemap in STEP 1 because the build
does not know every request-time dynamic URL. Add user-managed sitemap entries
when those URLs must be advertised.

### SSR page navigation

Inside an SSR document, `Link` and `navigate()` move between SSR pages (and to
known SSG pages) without reloading the document. For an SSR target the client
fetches the Loader data and the route's code, then swaps the page. The previous
page stays visible until the next one is ready.

How it works:

- The client requests the **same URL** with the request header
  `x-tesselane-data: 1`. The server answers with `application/json` instead of
  HTML. Opening the URL directly always returns the normal SSR document.
- The server derives the route from the URL only. The client never names a
  route, and a route that the client and server disagree on (for example after
  a deployment) falls back to a normal document load.
- Every navigation, including history back/forward, runs the Loader again so
  request-time data is never stale. Hydration still reuses the embedded data
  and does not run the Loader a second time. A hash-only change does not
  refetch.
- Navigating again aborts the previous data request (`request.signal` is
  aborted on the server), and a stale response can never replace a newer page.
- Metadata is resolved on the client from the new route and params, so the
  title and Head tags update with every transition.

Response envelope (`tesselane: 1`):

| `kind` | HTTP status | Meaning |
|---|---|---|
| `page` | Loader status (default 200) | `route`, `status`, `hasData`, `data` |
| `redirect` | 200 | `location` and `status` from `response.redirect()` |
| `not-found` | 404 | the server has no route for this URL |
| `error` | 500 | the Loader or response control failed (no details) |

`response.headers`, `response.cookies`, and `response.setStatus()` apply to
data responses exactly as to HTML (`Set-Cookie` is sent for every Loader run,
including redirects). A redirect is delivered inside the JSON body because a
real 3xx would hide its `Location` from script; the client then replaces the
current history entry, so Back skips the redirecting URL. The same-origin
redirect rules are unchanged. After 10 chained redirects the client stops and
shows the Error Boundary.

Errors during navigation:

- unknown route or a non-TESSELANE response (for example an HTML error page from a
  proxy): the client falls back to a normal document load, so the server
  answers
- Loader exception or network failure: the Error Boundary (`__error.tsx`) is
  shown on the target URL with a generic message; the Loader error itself is
  never sent to the browser. Navigating to another page recovers

Security:

- Only the Loader's explicit return value is sent. Cookies, request headers and
  environment values are not added to the data. The same serialization checks
  and 1 MiB limit as the embedded payload apply.
- Data responses default to `Cache-Control: no-store` and every SSR response
  carries `Vary: x-tesselane-data`. A Loader that sets its own cache policy is
  responsible for it, as with HTML.
- Requests that declare `Sec-Fetch-Site` other than `same-origin` receive 403,
  and non-GET/HEAD methods receive 405.
- The client never follows a data redirect to another origin.

Scope: this applies to SSR-to-SSR and SSR-to-SSG navigation. SSG documents keep
using a document request for SSR targets. The protocol lives in TESSELANE Core
(`tesselane/router`: `fetchTesselaneRouteData()`), is UI-agnostic, and is served by
the same Request Handler in `tesselane dev` and `tesselane start`.

## API Routes

A file named `*.api.ts` under `src/routes` is an API Route. Its URL follows the
same rules as pages (`index`, `[param]` segments), and it exports one function
per HTTP method that uses the Web-standard `Request` and `Response`:

```ts
// src/routes/api/reservations/[id].api.ts  ->  /api/reservations/:id
import {
  TesselaneHttpError,
  readJsonBody,
} from "tesselane/server";

import type { TesselaneApiContext } from "tesselane/server";

export async function GET({ params, url }: TesselaneApiContext) {
  const verbose = url.searchParams.has("verbose");
  return Response.json({ id: params.id, verbose });
}

export async function PATCH({ request, params, response }: TesselaneApiContext) {
  const body = (await readJsonBody(request)) as { name?: unknown };

  if (typeof body?.name !== "string") {
    throw new TesselaneHttpError(422, "name is required");
  }

  response.cookies.set("last-edit", params.id);
  return Response.json({ id: params.id, name: body.name });
}

export function DELETE() {
  return new Response(null, { status: 204 });
}
```

Supported exports are `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and
`OPTIONS`. The context has `request`, `url`, `params`, `signal`, and a
`response` controller. `response.cookies` and `response.redirect()` are the same
safe helpers the Loader uses (cookie attribute validation, multiple `Set-Cookie`
headers, same-origin redirects), and `response.headers` adds default headers
that the returned `Response` can override. Handlers return a `Response`, so
status, headers, and streaming bodies are fully yours. Use
`defineApiHandler()` for inference when you prefer `export const GET = ...`.

Method handling:

- A method that is not exported answers `405` with an `Allow` header.
- `HEAD` runs the `GET` handler and drops the body, unless you export `HEAD`.
- `OPTIONS` answers `204` with `Allow` unless you export `OPTIONS`. TESSELANE never
  adds CORS headers by itself.

Request bodies and errors:

- `readJsonBody(request)` requires a JSON content type (`415`), rejects empty or
  malformed JSON (`400`), and returns the parsed value. `request.text()`,
  `formData()`, and streaming reads work as usual.
- Bodies are limited to 1 MiB. Raise or lower it per route with
  `export const config = { maxBodySize: 5_000_000 }`. Larger uploads answer
  `413`, either from `Content-Length` or while streaming.
- Throw `new TesselaneHttpError(status, message?, { headers? })` to answer with
  `{ "error": { "status", "message" } }`. The message is sent to the client.
- Any other thrown error (or a handler that does not return a `Response`) logs
  on the server and answers a generic JSON `500` with no details.

Security defaults:

- Unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) reject cross-origin browser
  requests with `403`: a `Sec-Fetch-Site` other than `same-origin`, or an
  `Origin` whose host differs from the request host. Requests with neither header
  (curl, server-to-server, webhooks) are not browser requests and are allowed.
  Authenticate such endpoints yourself. A route that must accept cross-origin
  browser calls sets `export const config = { originCheck: false }` and handles
  CORS and authentication on its own; this is never the default.
- Responses default to `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff` unless the handler sets them.
- `.api.ts` modules are server-only. Importing one from client code fails the
  build, and the client bundle never contains them. Environment variables and
  secrets stay in your server code; TESSELANE does not expose either.

Routing:

- A page and an API Route that resolve to the same URL shape (for example
  `thing.tsx` and `thing.api.ts`, or `users/[id].tsx` and `users/[slug].api.ts`)
  fail `tesselane build` with a "Route conflict" error. Overlapping but different
  routes are allowed, and the more specific one wins (`/docs/new` page over
  `/docs/[id]` API).
- API Routes answer every method, while page routes still answer only `GET` and
  `HEAD` (`405` otherwise, as before).
- For `GET` and `HEAD`, an existing static file (the `public/` folder in
  development, `dist/` in production) is served before an API Route.
- The same Core router serves API Routes in `tesselane dev` and `tesselane start`. A
  project with API Routes builds the Node server even without SSR pages, and
  SSG pages remain the default. `tesselane preview` is static-only and does not
  serve API Routes. In development TESSELANE turns Vite's default CORS layer off so
  API responses carry no CORS headers, as in production.

The Node adapter only passes the request body through as a stream; limits,
parsing, and responses are Core behavior, so another adapter can reuse it.

## Server Functions

A Server Function is typed server code that components call like an ordinary
async function. Put it in a `*.fn.ts` module anywhere under `src`:

```ts
// src/functions/reservations.fn.ts
import { TesselaneHttpError, defineServerFunction } from "tesselane/server";

export const createReservation = defineServerFunction({
  input: (value: unknown) => {
    const v = value as { name?: unknown; slot?: unknown } | null;

    if (typeof v?.name !== "string" || typeof v?.slot !== "string") {
      throw new TesselaneHttpError(422, "name and slot are required");
    }

    return { name: v.name, slot: v.slot };
  },

  handler: async ({ name, slot }, { request, response }) => {
    // This is a public endpoint: authorize here (for example from the
    // request cookie), never rely on the function being "hidden".
    if (!isSignedIn(request)) throw new TesselaneHttpError(401, "Sign in first");

    const id = await saveReservation(name, slot); // your database
    response.cookies.set("last-reservation", String(id));
    return { id };
  },
});
```

```tsx
// src/routes/book.tsx
import { createReservation } from "../functions/reservations.fn";

async function submit() {
  const { id } = await createReservation({ name: "Ada", slot: "10:00" });
  //      ^? number: input and result types come from the function itself
}
```

Define a function with `defineServerFunction(handler)` or
`defineServerFunction({ input, handler })`. `input` is optional and takes a
plain validator function (`(value: unknown) => TInput`, throw to reject) or a
Standard Schema object (Zod, Valibot, ArkType, ...); its return type becomes
the input type. **Without `input` the declared type is not enforced at runtime**,
so validate untrusted input. A function takes one JSON value and returns one
JSON value (`undefined` is allowed for "no input" and "no result"). Types are
inferred from the module, so there is no code generation step;
`TesselaneServerFunctionInput<typeof fn>` and `TesselaneServerFunctionOutput<typeof fn>`
extract them.

The second argument is `{ request, url, signal, response }`:
`request` is the Web-standard request (read cookies and headers from it),
`response.cookies` and `response.redirect()` are the same safe helpers as in
Loaders and API Routes, and `response.headers` adds response headers. Throw
`TesselaneHttpError(status, message)` to answer with a message the caller may see.
Any other error logs on the server and answers a generic `500`; stack traces and
messages never reach the browser.

How it stays on the server:

- In client builds (and in `tesselane dev`) a `*.fn.ts` module is **replaced by
  stubs** before its imports are resolved: the bundle contains the function id
  and a `fetch` call, never the implementation, its imports, or its secrets.
  Every export must be `export const name = defineServerFunction(...)`; anything
  else (a helper, a constant, `export default`, a re-export) fails the build, so
  nothing can be exposed by accident. Server builds (SSR, Loaders, API Routes)
  use the real module.
- The server resolves only ids of registered `*.fn.ts` modules whose export was
  created by `defineServerFunction`. Everything else (unknown module, unknown
  or non-function export, malformed id) answers the same `404`.

Calls and security:

- A call is `POST /_tesselane/fn/<id>` with `Content-Type: application/json`, the
  header `x-tesselane-fn: 1`, and the body `{ "input": ... }`. It is served by the
  API Route machinery, so it inherits the Origin check (cross-origin browser
  requests get `403`), the 1 MiB body limit (`413`), `405`/`OPTIONS` handling
  without CORS headers, `Cache-Control: no-store`, and generic JSON errors. The
  custom header and JSON content type also make a cross-origin call need a
  preflight, which is never approved.
- Input and result must be plain JSON-compatible data (no `__proto__`,
  `constructor`, `prototype` keys; depth 100). Invalid input answers
  `400 Invalid input.` unless your validator throws `TesselaneHttpError` on purpose.
- **Every function is a public HTTP endpoint.** The id is not a secret and not
  authorization. A caller without a browser (curl, scripts) can call it too, so
  check identity and permissions inside every function that needs them.
- Cookies and request headers are never serialized into the input or the result;
  a function reads them from `request` and writes cookies through `response`.
- A redirect (`response.redirect()`) travels in the response because `fetch`
  cannot read a 3xx `Location`. The browser then navigates (SPA navigation with
  the React Integration, otherwise a document navigation) and the call never
  settles. Same-origin only, as everywhere else.
- Failures reject with `TesselaneServerFunctionError` (`code`: `network`, `http`,
  or `protocol`; `status`; `message`).
- `/_tesselane/*` is reserved: pages and API Routes there fail the build.

Calling from server code:

- `await fn(input)` runs the function directly **without a request**: no
  cookies or headers, so a function that authorizes from the request fails
  closed. Input validation still runs.
- Inside a Loader or API Route use `runServerFunction(fn, input, context)` to
  run it with that request, so it sees the same cookies and its cookies and
  redirects reach the same response.

SSG pages keep working: a component rendered during `tesselane build` imports the
real module on the server, and in the browser the stub calls the server, so a
`tesselane start` (or `tesselane dev`) server is needed for calls to succeed.
`tesselane preview` is static-only and does not serve functions. Not included:
React Server Components, form actions, caching, and automatic revalidation after
a call; refresh data with navigation or your own state.

### Development server exposure

`tesselane dev` serves your project sources to its clients, as Vite does: for
example a `?raw` URL makes Vite's error page quote source lines of any file,
including `.server.ts`, `.api.ts`, and `.fn.ts`. The development server binds to
localhost by default; never expose it to an untrusted network. The production
server (`tesselane start`) never serves server-only code: client bundles contain
only Loader data, route code, and Server Function stubs.

## Metadata and Head

Define common metadata in `tesselane.config.ts` under `site.metadata`, then export
page-specific metadata from a route:

```tsx
import type { TesselaneMetadata } from "tesselane";

export const metadata: TesselaneMetadata = {
  title: "About | Example Site",
  description: "About the example site.",
  canonical: "/about",
  openGraph: { type: "website" },
};

export default function About() {
  return <h1>About</h1>;
}
```

Dynamic SSG routes can calculate metadata from the generated path and params:

```tsx
import type { TesselaneMetadataContext } from "tesselane";

export function generateMetadata({
  pathname,
  params,
}: TesselaneMetadataContext) {
  return {
    title: `Post: ${params.slug}`,
    canonical: pathname,
    openGraph: { type: "article" },
  };
}
```

`generateMetadata()` must return synchronously. Dynamic path discovery remains
in the matching `.server.ts` file through `generateStaticParams()`.

Supported fields are:

- `title`, `description`, `canonical`, and `htmlLang`
- `robots` as a string or `{ index, follow }`
- `favicon` as a path or `{ href, type, sizes }`
- `openGraph`: title, description, type, URL, site name, locale, and images
- `twitter`: card, title, description, site, creator, and images

Values are merged in this order: site defaults, route `metadata`, then
`generateMetadata()`. Nested Open Graph, Twitter, robots, and favicon objects
are merged field by field. Page title and description also provide fallbacks
for Open Graph and Twitter fields.

Canonical and Open Graph URLs are only emitted when configured. Set a
canonical value on each indexable route if you need canonical tags. TESSELANE
escapes metadata while generating HTML and uses DOM APIs during SPA updates;
the same resolved metadata model is shared by SSG and the client runtime.

### Sitemap and robots.txt

When `site.url` is configured, `tesselane build` generates `sitemap.xml` and
`robots.txt` in the root of `dist/`. The sitemap contains the absolute URL of
every generated static and dynamic SSG page. The generated `404.html` and any
page whose resolved robots metadata contains `noindex` (including
`robots: { index: false }`) are omitted.

Sitemap URLs are built from `site.url` and the actual generated pathname, so
they always describe TESSELANE output on the configured site origin. Canonical
metadata remains the page-level canonical hint and should normally point to
the same URL. TESSELANE encodes route segments, escapes XML text, removes
duplicate URLs, and writes entries in deterministic order.

The default generated `robots.txt` allows crawling and advertises the
absolute sitemap URL:

```text
User-agent: *
Allow: /

Sitemap: https://example.com/sitemap.xml
```

TESSELANE never overwrites `sitemap.xml` or `robots.txt` already copied from
`public/`. Add `public/sitemap.xml` or `public/robots.txt` to take full control
of either file independently.

If `site.url` is omitted, automatic generation of both files is skipped and
the existing SSG build continues normally. User-provided files in `public/`
are still copied. Automatic files are build outputs: `tesselane dev` does not
create them, while `tesselane preview` serves them from `dist/` after a build and
`tesselane check` continues to validate the generated site normally.

## TypeScript

Common configurations are distributed with TESSELANE:

```json
{
  "extends": "tesselane/tsconfigs/strict",
  "include": ["src", "tesselane.config.ts"]
}
```

React projects normally use the JSX-aware template supplied by `@tesselane/react`:

```json
{
  "extends": "@tesselane/react/tsconfigs/react",
  "include": ["src", "tesselane.config.ts"]
}
```

## Commands

```bash
tesselane dev
tesselane build
tesselane preview
tesselane start
tesselane check
tesselane add react
tesselane generate routes about overview contact
tesselane --help
tesselane --version
```

The primary commands behave as follows:

| Command | Behavior |
| --- | --- |
| `tesselane dev` | Loads and validates the config, starts Vite with Fast Refresh, and renders opted-in SSR routes per document request while normal routes keep their client development flow. |
| `tesselane build` | Clears and recreates `dist/`, generates every SSG page and client asset, copies `public/`, and writes automatic SEO files when configured. |
| `tesselane preview` | Serves an existing `dist/` build. Run `tesselane build` first; preview does not rebuild or reload `tesselane.config.ts`. |
| `tesselane start` | Starts the generated Node.js server for a build containing at least one `render = "server"` route. It serves both SSG output and SSR responses. |
| `tesselane check` | Loads the production config, runs TypeScript with TESSELANE's compiler, and validates an existing `dist/` output when present. It does not create a build. |
| `tesselane add react` | Installs and configures the React Integration, TypeScript settings, and initial route files while preserving existing project files. |
| `tesselane generate routes <route...>` | Validates the complete request, then creates one or more static route files without overwriting existing files. |

The development server uses the configured `server.port` and `strictPort`
values. The generated Node server uses `server.port` as its default and allows
`PORT` to override it. Preview uses its own static server and defaults to port
`4173`.

Use `tesselane --help` (or `tesselane -h`) to display the available commands and options. Running `tesselane` without any arguments displays the same command guide and exits successfully.

Use `tesselane --version` (or `tesselane -v`) to display the version from the installed TESSELANE package.

Unknown commands exit with an error and point back to the help output:

```text
$ tesselane deploy
TESSELANE: Unknown command "deploy".
Run "tesselane --help" for usage.
```

Incomplete command groups and unsupported targets also explain what is wrong
before showing their valid usage, for example `tesselane add` or
`tesselane generate pages`.

### Generate route files

Generate one or more static routes in a single command:

```bash
tesselane generate routes about overview contact
```

With the React Integration, this creates:

```text
src/routes/
├── about.tsx
├── overview.tsx
└── contact.tsx
```

Each file contains a standard default-exported React function component. Route
names are converted to PascalCase component names, so `about-us` produces
`AboutUs`. `index` creates `src/routes/index.tsx` and maps to `/`; `home`
creates `src/routes/home.tsx` and maps to `/home` through the existing
file-based router.

Route names must be one lowercase file segment containing letters, numbers,
hyphens, or underscores. Paths, extensions, dynamic segments, and nested
routes are intentionally not accepted by this initial generator.

TESSELANE validates the complete request before writing. Duplicate names,
portable-invalid filenames, path traversal, and any existing target file stop
the whole operation. Existing route files are never overwritten, including
case-only filename collisions.

## Core responsibilities

- CLI and configuration loading
- Integration validation and lifecycle
- Route discovery and URL matching
- Static path collection and validation
- SSG orchestration and HTML output
- Fetch-standard production Request Handler
- Node.js transport adapter and hybrid static/SSR asset delivery
- Common Vite development/build behavior
- Preview server and custom HTTP 404 handling
- TypeScript and generated-site checks

UI-specific rendering, hydration, hooks, context, and client entry generation do not live in TESSELANE core.

## Integration contract

An Integration declares:

- a stable name and package name
- supported route extensions
- the server-only route extension
- reserved route module names
- Vite plugins for client and server targets
- an optional route-file generator used by `tesselane generate routes`
- the static render function
- an optional importable server runtime used by opt-in SSR routes

The contract is exported from `tesselane/integration`. It is intentionally small: future Vue or Solid Integrations can supply their own renderer and client runtime without TESSELANE depending on those UI libraries.

## Repository quality checks

The monorepo uses Biome for linting and formatting:

```bash
pnpm lint
pnpm format
pnpm format:check
```

`pnpm lint` checks the authored TypeScript, JavaScript, React, JSON, and YAML
files, including React Hooks dependency and top-level-call rules.
`pnpm format` currently writes only repository JSON and YAML configuration
files; `pnpm format:check` verifies the same scope without changing files.
Source formatting is intentionally being introduced separately so adding the
tool does not create an unrelated whole-repository formatting diff.

## Current limitations

- SSG remains the default rendering mode
- Node.js string-based SSR is available by explicit route opt-in
- SSR streaming, Middleware, and form actions are not supported yet
- Aggregated utility output applies to TESSELANE DOM templates; JSX
  `className` keeps one rule per class, and padding/margin/radius variants
  are not supported
- Font families, `drop-shadow-*`, `ring-offset-*`, and `outline-*` are not
  generated; variants are limited to `hover:`, `focus:`, `dark:`, and `md:`
- Only one UI Integration can be used in a project
- Dynamic SSG routes require a matching `.server.ts` file
- Catch-all routes are not supported
- Root-path deployment is the default
- Custom 404 behavior depends on the hosting provider
- SP:PC pairs have one breakpoint (body ≥ `css.responsive.pc`); column-level
  container switches and display utilities (`hidden:block`) are not
  implemented yet
- Column widths must be static pixel numbers; JSX classes have no column
  (legacy reference); columns with a max width are not centered in their
  grid area

## License

MIT
