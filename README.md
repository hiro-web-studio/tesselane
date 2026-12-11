# TESSELANE

**Build with less.** TESSELANE is a layout-first web framework. Describe the
structure with TESSELANE DOM and style it with Column-Based CQI, CSS Aggregation,
and SP:PC pairs. The UI-agnostic Core and React Integration support SSG and
opt-in Node.js SSR. React pages use Full Hydration by default. SSG routes can
opt into Zero-JS or Partial Hydration through explicit islands.

[Official website](https://tesselane.dev/) · [Getting Started](https://tesselane.dev/docs/getting-started) · [GitHub Issues](https://github.com/hiro-web-studio/tesselane/issues) · [MIT license](LICENSE)

## Getting started

Use Node.js 22.12.0 or later and run one of these sequences in an empty directory.

```sh
npm init -y
npm install tesselane
npx tesselane add react
npm run dev
```

```sh
pnpm init
pnpm add tesselane
pnpm exec tesselane add react
pnpm dev
```

## Start here

- [Core guide](packages/tesselane/README.md) — requirements, installation,
  configuration, file-based routes, and CLI commands.
- [React Integration guide](packages/react/README.md) — rendering and
  hydration, current DOM usage, routing, and runtime APIs.
- [React example](examples/react/README.md) — run the existing SSG and SSR app.
- [Release preparation](docs/release-preparation.md) — package checks and
  publication decisions.

The CLI can generate multiple static route files at once with
`tesselane generate routes about overview contact`. TESSELANE Core performs safe,
all-or-nothing file planning while the selected UI Integration supplies the
route template.

The user-facing CLI also provides `dev`, `build`, `preview`, `start`, `check`, and
`add react`. See `packages/tesselane/README.md` for command behavior, options,
configuration, and route-generation rules.

## Packages

- `packages/tesselane`: `tesselane`, the CLI and UI-agnostic core
- `packages/react`: React renderer, runtime router, route-level code splitting, hooks, hydration and React Vite support
- `examples/react`: end-to-end React example

TESSELANE supports site defaults and per-route metadata for SSG. The same
resolved title, description, canonical URL, social metadata, robots policy,
favicon, and document language are applied during React SPA navigation.
See `packages/tesselane/README.md` for the API.

Routes opt into production Node.js SSR with
`export const render = "server"` in a matching `.server.ts` module. Existing
routes remain SSG by default, and both modes share Routing, Metadata, client
chunks, and React Hydration. The same routes render per request in `tesselane dev`
and the generated `tesselane start` production server.

SSG routes can opt into static document rendering. Add
`export const hydration = "none";` to the route's `.server.ts` to serve its
production HTML without framework client JavaScript. See
[Static document rendering](packages/tesselane/README.md#static-document-rendering).

SSR routes can export an asynchronous `load()` function from their server-only
module. TESSELANE passes the Web-standard request, URL, params, and abort signal,
then safely embeds the explicit return value for typed React
`useLoaderData()` access without a second Hydration request.

The Loader context also exposes a separate response controller for SSR status,
headers, same-origin redirects, and secure cookie set/delete operations. Loader
data stays serializable page state, while HTTP controls remain server-only and
TESSELANE preserves multiple `Set-Cookie` headers in development and production.

Inside an SSR page, links to other SSR pages navigate without a document reload:
TESSELANE fetches the next Loader data over a same-URL JSON request, updates
Metadata, handles redirects and errors, and supports browser history.

Files named `*.api.ts` are server-only API Routes built on Web-standard
`Request`/`Response` (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`,
`OPTIONS`). They share the same Core router in development and production, reject
cross-origin browser writes by default, limit request bodies, and never send
internal error details.

Typed Server Functions (`*.fn.ts`) let components call server code like an async
function. Clients get only generated stubs (the implementation and its secrets
never reach the browser), calls travel over a CSRF-protected JSON `POST`, and
every function stays a public endpoint that must authorize its caller.

## Development

Applications require Node.js 22.12.0 or later. For repository development use
Node.js 24, pnpm 11.25.0, and Chromium (or set `CHROMIUM_PATH` to the browser
binary). Packed-consumer checks also use npm and `tar`.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm format
pnpm format:check
pnpm test
pnpm test:ssr
pnpm check
pnpm test:static-assets
pnpm test:browser
pnpm test:pack
pnpm measure:tesselane -- --legacy=<built checkout>
```

- `pnpm lint` checks TypeScript, JavaScript, React Hooks, JSON, and YAML with Biome.
- `pnpm format` formats repository JSON/YAML configuration; `pnpm format:check` verifies that scope without writing.
- `pnpm test` covers unit, SSG/SSR integration, Node responses, and public static asset behavior.
- `pnpm test:ssr` runs focused development and production SSR routing, Loader, serialization, abort, response-control, SPA navigation protocol, API Routes, Server Functions, Head, update, and asset-delivery suites.
- `pnpm check` builds the example, runs TypeScript, and validates generated output.
- `pnpm test:static-assets` verifies public images, fonts, favicon, and other files across dev, build, check, and preview, including nested pages.
- `pnpm test:browser` runs production hydration/navigation and route-chunk network checks, plus a real Chromium development-server suite for request-time SSR, Hydration, Metadata, Fast Refresh, history, Error Boundary recovery, and route file changes, followed by a Chromium SSR-to-SSR navigation suite (history, redirect, Cookie, error, abort, and fallback paths in both development and production) real-browser API Origin checks, and Server Function calls from SSG and SSR pages, and a TESSELANE DOM/CSS suite (computed-style parity with one-class-per-utility CSS including variants, cqi references at 1280/640/1408px in LTR and RTL, wrapper layout, hydration, and development updates), a responsive suite for SP:PC pairs (body widths 390–1440px, columns, nested and named containers, every family, variants, RTL, root font size, SSG/SSR/hydration, and breakpoint HMR — Chromium, plus Firefox and WebKit when Playwright is available), a column cqi suite (columns of 640–1408px at and below their max width, own / nested / legacy columns, flex values against Tailwind's CSS, flex SP:PC pairs, SSG/SSR/hydration, and column width HMR), a body container check comparing pages with and without the container in those engines, and a utility suite that compares typography, border, shadow, ring, opacity, and gap utilities with the real Tailwind CSS v4.3.5 output by computed style (1280px, 640px, md, dark, hover, focus) in SSG, SSR + hydration, and development config updates.
- `pnpm measure:tesselane` prints HTML size, CSS size, and render time for representative templates, and compares the typography/border/effect/gap scenarios with one-class-per-utility CSS and Tailwind CSS's own output; pass `--legacy=<path>` (pre-aggregation build) or `--base=<path>` (an earlier aggregated build) to a built checkout of an earlier commit to compare.
- `pnpm test:pack` packs both packages and verifies independent npm and pnpm consumers through development SSR, build, check, preview, and Node SSR start.

GitHub Actions runs lint, formatting, tests, generated-site checks, browser
tests, release guards, and the packed-consumer suite. The full test suite
includes SSR. Focused CLI and SSR smoke tests also run with Node.js 22.12.0.

Run the example development server:

```bash
pnpm --filter tesselane-example-react dev
```

Build and run its hybrid SSG/SSR production output:

```bash
pnpm --filter tesselane-example-react build
pnpm --filter tesselane-example-react start
```

## Package checks

```bash
pnpm release:check
pnpm --filter tesselane pack
pnpm --filter @tesselane/react pack
```

For local consumer testing, install the Core tarball and pass the React tarball
to `tesselane add react --from`. See the [Core installation guide](packages/tesselane/README.md#install-react-support).

## Architecture and supported scope

Today's React Integration accepts React JSX/TSX and the TESSELANE DOM template.
TESSELANE DOM is compiled into a UI-independent element tree
(`section > tesselane-dom > tsl-column > tsl-row > wrapper > cmp-ui > ui`, where
the Cmp-UI is a bare `display: contents` div reused for explicit SSG island
boundaries and the UI element carries every utility and attribute) that
both the HTML and the generated CSS come from; utilities written in templates
are emitted as style sets (`util-spacing` for padding, margin, and gap;
`util-radius`; role-based colors, typography, borders, shadows, rings, and
opacity) addressed by `data-tsl-style`, use Tailwind CSS v4 class names, and
their tokens can be changed in `css.utilities`. One class can carry the SP and
PC values (`p-2:4`): the body is a named container that decides SP / PC
(`@container body (inline-size >= 64rem)`), while every column stays the
reference of cqi values: each column's `maxWidth` (`R1[maxWidth="1408"]`)
sets the coefficients, so `p-4` is 16px at every column's max width. Flex
utilities (`basis-*`, `flex-*`, `grow`, `shrink`, `order-*`) follow Tailwind
CSS v4.
React is the supported UI integration in 1.0.0, and JSX/TSX can coexist with
TESSELANE DOM. Partial Hydration is available for SSG routes through explicit,
single-Cmp-UI islands. Node.js SSR routes use Full Hydration.

## License

MIT
