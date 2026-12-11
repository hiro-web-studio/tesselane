// Shared project fixture for the SSR SPA navigation tests and the
// browser check. Routes cover: dynamic params, query, Loader counters,
// redirects, cookies, Loader failures, slow Loaders and SSG/SSR mixing.

export const navigationSecret = "NAV_SERVER_SECRET_77";

const lines = (...rows) => rows.join("\n") + "\n";

export const navigationFiles = {
  "src/routes/__root.tsx": lines(
    'import type { ReactNode } from "react";',
    'import { Link } from "@tesselane/react";',
    "export default function Root({ children }: { children: ReactNode }) {",
    "  return (",
    "    <div>",
    "      <nav>",
    '        <Link to="/">home</Link>',
    '        <Link to="/about">about</Link>',
    '        <Link to="/nav/1">nav1</Link>',
    '        <Link to="/nav/2?q=x">nav2x</Link>',
    '        <Link to="/nav/2?q=y">nav2y</Link>',
    '        <Link to="/nav/2?q=y#frag">nav2hash</Link>',
    '        <Link to="/nav/3">nav3</Link>',
    '        <Link to="/nav/4">nav4</Link>',
    '        <Link to="/go?to=/nav/9">go9</Link>',
    '        <Link to="/loop?x=0">loop</Link>',
    '        <Link to="/boom">boom</Link>',
    '        <Link to="/slow/700">slow</Link>',
    "      </nav>",
    "      {children}",
    "    </div>",
    "  );",
    "}"
  ),
  "src/routes/__not-found.tsx": lines(
    "export default function NotFound() {",
    "  return <h1>Custom 404</h1>;",
    "}"
  ),
  "src/routes/__error.tsx": lines(
    "export default function ErrorPage({ error }: { error: Error }) {",
    "  return (",
    "    <section>",
    "      <h1>Route error</h1>",
    "      <p data-error-message>{error.message}</p>",
    "    </section>",
    "  );",
    "}"
  ),
  "src/routes/index.tsx": lines(
    "export default function Home() {",
    "  return <h1>Static Home</h1>;",
    "}"
  ),
  "src/routes/about.tsx": lines(
    'import type { TesselaneMetadata } from "tesselane";',
    'export const metadata: TesselaneMetadata = { title: "About static" };',
    "export default function About() {",
    "  return <h1>Static About</h1>;",
    "}"
  ),
  "src/routes/nav/[id].tsx": lines(
    'import type { TesselaneMetadataContext } from "tesselane";',
    'import { useLoaderData, useParams } from "@tesselane/react";',
    'import type { load } from "./[id].server";',
    "export const generateMetadata = ({ params }: TesselaneMetadataContext) => ({",
    "  title: \"Item \" + params.id,",
    "  description: \"Item \" + params.id + \" description\",",
    "});",
    "export default function Item() {",
    "  const data = useLoaderData<typeof load>();",
    "  const params = useParams();",
    "  return (",
    "    <section>",
    "      <h1>Item {params.id}</h1>",
    "      <p data-id>{data.id}</p>",
    "      <p data-q>{data.q}</p>",
    "      <p data-run>{data.run}</p>",
    "      <p data-cookie>{String(data.hasNavCookie)}</p>",
    "    </section>",
    "  );",
    "}"
  ),
  "src/routes/nav/[id].server.ts": lines(
    'import { defineLoader } from "tesselane/server";',
    'export const render = "server";',
    `const serverOnlySecret = ${JSON.stringify(navigationSecret)};`,
    "const counter = globalThis as typeof globalThis & { __navRuns?: number };",
    "export const load = defineLoader(async ({ params, url, request, response }) => {",
    "  counter.__navRuns = (counter.__navRuns ?? 0) + 1;",
    '  response.headers.set("x-nav-id", params.id ?? "");',
    '  response.cookies.set("visited", "1");',
    '  response.cookies.set("last-id", params.id ?? "");',
    "  void serverOnlySecret;",
    "  return {",
    '    id: params.id ?? "",',
    '    q: url.searchParams.get("q") ?? "",',
    "    run: counter.__navRuns,",
    '    hasNavCookie: (request.headers.get("cookie") ?? "").includes("nav-go="),',
    "  };",
    "});"
  ),
  "src/routes/go.tsx": lines(
    "export default function Go() {",
    "  return <h1>Never rendered</h1>;",
    "}"
  ),
  "src/routes/go.server.ts": lines(
    'import { defineLoader } from "tesselane/server";',
    'export const render = "server";',
    "export const load = defineLoader(async ({ url, response }) => {",
    '  response.cookies.set("nav-go", "1");',
    '  response.headers.set("x-nav-go", "1");',
    '  response.redirect(url.searchParams.get("to") ?? "/", 303);',
    "  return null;",
    "});"
  ),
  "src/routes/loop.tsx": lines(
    "export default function Loop() {",
    "  return <h1>Never rendered</h1>;",
    "}"
  ),
  "src/routes/loop.server.ts": lines(
    'import { defineLoader } from "tesselane/server";',
    'export const render = "server";',
    "export const load = defineLoader(async ({ url, response }) => {",
    '  const next = Number(url.searchParams.get("x") ?? "0") + 1;',
    "  response.redirect(\"/loop?x=\" + next, 302);",
    "  return null;",
    "});"
  ),
  "src/routes/boom.tsx": lines(
    "export default function Boom() {",
    "  return <h1>Never rendered</h1>;",
    "}"
  ),
  "src/routes/boom.server.ts": lines(
    'import { defineLoader } from "tesselane/server";',
    'export const render = "server";',
    "export const load = defineLoader(async () => {",
    `  throw new Error(${JSON.stringify(navigationSecret + "_BOOM")});`,
    "});"
  ),
  "src/routes/slow/[ms].tsx": lines(
    'import { useLoaderData } from "@tesselane/react";',
    'import type { load } from "./[ms].server";',
    "export default function Slow() {",
    "  const data = useLoaderData<typeof load>();",
    "  return <h1 data-slow>Slow {data.ms}</h1>;",
    "}"
  ),
  "src/routes/slow/[ms].server.ts": lines(
    'import { defineLoader } from "tesselane/server";',
    'export const render = "server";',
    "export const load = defineLoader(async ({ params, signal }) => {",
    "  const ms = Number(params.ms);",
    "  await new Promise<void>((resolve) => {",
    "    const timer = setTimeout(resolve, ms);",
    '    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });',
    "  });",
    "  return { ms };",
    "});"
  ),
};

export function navigationConfig(devPort) {
  return lines(
    'import { defineTesselaneConfig } from "tesselane/config";',
    'import react from "@tesselane/react";',
    "export default defineTesselaneConfig({",
    "  integrations: [react()],",
    `  server: { port: ${devPort}, strictPort: true },`,
    "});"
  );
}
