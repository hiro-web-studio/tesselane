// Shared project fixture for the API Route tests. Covers methods, params,
// bodies, limits, Origin checks, cookies, redirects, errors, streaming,
// static-file precedence, and page/API routing.

export const apiSecret = "API_SERVER_SECRET_55";

const lines = (...rows) => rows.join("\n") + "\n";

export const apiFiles = {
  "src/routes/index.tsx": lines(
    "export default function Home() {",
    "  return <h1>API fixture home</h1>;",
    "}"
  ),
  "src/routes/docs/new.tsx": lines(
    "export default function NewDoc() {",
    "  return <h1>New doc page</h1>;",
    "}"
  ),
  "src/routes/docs/[id].api.ts": lines(
    "import { defineApiHandler } from \"tesselane/server\";",
    "export const GET = defineApiHandler(({ params }) =>",
    "  Response.json({ doc: params.id })",
    ");"
  ),
  "src/routes/live.tsx": lines(
    'import { useLoaderData } from "@tesselane/react";',
    'import type { load } from "./live.server";',
    "export default function Live() {",
    "  const data = useLoaderData<typeof load>();",
    "  return <h1>Live {data.value}</h1>;",
    "}"
  ),
  "src/routes/live.server.ts": lines(
    'import { defineLoader } from "tesselane/server";',
    'export const render = "server";',
    'export const load = defineLoader(async () => ({ value: "ssr-ok" }));'
  ),
  "src/routes/api/items/index.api.ts": lines(
    'import { TesselaneHttpError, readJsonBody } from "tesselane/server";',
    'import type { TesselaneApiContext } from "tesselane/server";',
    "export function GET({ url }: TesselaneApiContext) {",
    '  return Response.json({ items: ["a", "b"], q: url.searchParams.get("q") });',
    "}",
    "export async function POST({ request, response }: TesselaneApiContext) {",
    "  const body = (await readJsonBody(request)) as { name?: unknown };",
    '  if (typeof body?.name !== "string" || body.name === "") {',
    '    throw new TesselaneHttpError(422, "name is required");',
    "  }",
    '  response.cookies.set("last-item", body.name);',
    '  response.headers.set("x-from-controller", "1");',
    "  return new Response(JSON.stringify({ created: body.name }), {",
    "    status: 201,",
    "    headers: {",
    '      "content-type": "application/json",',
    '      location: "/api/items/1",',
    '      "set-cookie": "own=1; Path=/",',
    "    },",
    "  });",
    "}"
  ),
  "src/routes/api/items/[id].api.ts": lines(
    'import { readJsonBody } from "tesselane/server";',
    'import type { TesselaneApiContext } from "tesselane/server";',
    "export function GET({ params, url, request }: TesselaneApiContext) {",
    "  return Response.json({",
    "    id: params.id,",
    '    q: url.searchParams.get("q"),',
    "    method: request.method,",
    "  }, { headers: { \"x-item\": params.id } });",
    "}",
    "export async function PUT({ params, request }: TesselaneApiContext) {",
    "  return Response.json({ replaced: params.id, body: await readJsonBody(request) });",
    "}",
    "export async function PATCH({ params, request }: TesselaneApiContext) {",
    "  return Response.json({ patched: params.id, body: await readJsonBody(request) });",
    "}",
    "export function DELETE() {",
    "  return new Response(null, { status: 204 });",
    "}"
  ),
  "src/routes/api/echo.api.ts": lines(
    'import type { TesselaneApiContext } from "tesselane/server";',
    "export const config = { maxBodySize: 64 };",
    "export async function POST({ request }: TesselaneApiContext) {",
    "  const text = await request.text();",
    "  return Response.json({ length: text.length });",
    "}"
  ),
  "src/routes/api/open.api.ts": lines(
    "export const config = { originCheck: false };",
    "export function POST() {",
    "  return Response.json({ ok: true });",
    "}"
  ),
  "src/routes/api/count.api.ts": lines(
    "const state = globalThis as typeof globalThis & { __apiCount?: number };",
    "export function GET() {",
    "  return Response.json({ count: state.__apiCount ?? 0 });",
    "}",
    "export function POST() {",
    "  state.__apiCount = (state.__apiCount ?? 0) + 1;",
    "  return Response.json({ count: state.__apiCount });",
    "}"
  ),
  "src/routes/api/redirect.api.ts": lines(
    'import type { TesselaneApiContext } from "tesselane/server";',
    "export function GET({ url, response }: TesselaneApiContext) {",
    '  response.cookies.set("via", "api");',
    '  response.redirect(url.searchParams.get("to") ?? "/", 303);',
    '  return new Response("unreachable");',
    "}"
  ),
  "src/routes/api/boom.api.ts": lines(
    `const serverOnlySecret = ${JSON.stringify(apiSecret)};`,
    "export function GET(): Response {",
    "  throw new Error(serverOnlySecret);",
    "}",
    "export function POST(): Response {",
    "  return undefined as unknown as Response;",
    "}"
  ),
  "src/routes/api/teapot.api.ts": lines(
    'import { TesselaneHttpError } from "tesselane/server";',
    "export function GET(): Response {",
    '  throw new TesselaneHttpError(418, "I am a teapot", { headers: { "x-teapot": "1" } });',
    "}"
  ),
  "src/routes/api/stream.api.ts": lines(
    "export function GET() {",
    "  const encoder = new TextEncoder();",
    "  const stream = new ReadableStream({",
    "    async start(controller) {",
    '      for (const part of ["one,", "two,", "three"]) {',
    "        controller.enqueue(encoder.encode(part));",
    "        await new Promise((resolve) => setTimeout(resolve, 20));",
    "      }",
    "      controller.close();",
    "    },",
    "  });",
    '  return new Response(stream, { headers: { "content-type": "text/plain" } });',
    "}"
  ),
  "src/routes/api/custom.api.ts": lines(
    "export function GET() {",
    '  return new Response("get-body", { headers: { "x-handler": "get" } });',
    "}",
    "export function HEAD() {",
    '  return new Response(null, { headers: { "x-handler": "head" } });',
    "}",
    "export function OPTIONS() {",
    '  return new Response(null, { status: 204, headers: { "x-handler": "options" } });',
    "}"
  ),
  "src/routes/api/bad-export.api.ts": lines(
    "export const GET = \"not a function\";"
  ),
  "src/routes/files/[name].api.ts": lines(
    "export function GET({ params }: { params: Record<string, string> }) {",
    "  return Response.json({ api: true, name: params.name });",
    "}"
  ),
  "public/files/static.txt": "static file\n",
};

export function apiConfig(devPort) {
  return lines(
    'import { defineTesselaneConfig } from "tesselane/config";',
    'import react from "@tesselane/react";',
    "export default defineTesselaneConfig({",
    "  integrations: [react()],",
    `  server: { port: ${devPort}, strictPort: true },`,
    "});"
  );
}
