# TESSELANE React example

From the repository root, use Node.js 24 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter tesselane-example-react dev
```

Open the URL printed by the development server. `/` and `/about` are static
pages, and `/blog/hello-world` comes from a dynamic SSG path. `/live` is a
request-time SSR page with a Loader, a Server Function, and TESSELANE DOM
styled by `css.rules` in `tesselane.config.ts`. The sample also contains
an API Route under `src/routes/api/`. All demo reservation state is local
to the running process.

```sh
pnpm --filter tesselane-example-react build
pnpm --filter tesselane-example-react check
pnpm --filter tesselane-example-react start
```

Use `preview` in place of `start` to inspect the static output. Run `start`
to exercise the built SSR, API Routes, and Server Functions. The configured
`tesselane.example` origin is a placeholder for site metadata.

This example uses JSX/TSX alongside TESSELANE DOM, as supported today.
See the [Core guide](../../packages/tesselane/README.md) for independent package
installation.
