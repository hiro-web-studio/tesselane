// Shared project fixture for the Server Function tests. Covers validated
// and unvalidated input, typed errors, cookies, redirects, server-side
// calls (Loader / API Route), a non-function export, and SSG + SSR pages
// that call functions from the browser.

export const functionSecret = "FN_SERVER_SECRET_66";

const lines = (...rows) => rows.join("\n") + "\n";

export const functionFiles = {
  "src/functions/math.fn.ts": lines(
    'import { createHash } from "node:crypto";',
    'import { TesselaneHttpError, defineServerFunction } from "tesselane/server";',
    `const serverOnlySecret = ${JSON.stringify(functionSecret)};`,
    "export const add = defineServerFunction({",
    "  input: (value: unknown) => {",
    "    const v = value as { a?: unknown; b?: unknown } | null;",
    '    if (typeof v?.a !== "number" || typeof v?.b !== "number") throw new Error("bad input " + serverOnlySecret);',
    "    return { a: v.a, b: v.b };",
    "  },",
    "  handler: async ({ a, b }) => ({",
    "    sum: a + b,",
    '    digest: createHash("sha256").update(serverOnlySecret).digest("hex").slice(0, 8),',
    "  }),",
    "});",
    'export const ping = defineServerFunction(async () => "pong");',
    "export const echo = defineServerFunction(async (input: { text: string }) => ({ text: input.text }));",
    "export const nothing = defineServerFunction(async (): Promise<void> => {});",
    "export const conflict = defineServerFunction(async (): Promise<string> => {",
    '  throw new TesselaneHttpError(409, "Slot taken");',
    "});",
    "export const boom = defineServerFunction(async (): Promise<string> => {",
    '  throw new Error(serverOnlySecret + "_BOOM");',
    "});",
    "export const badResult = defineServerFunction(async () => ({ when: new Date() }) as never);"
  ),
  "src/functions/session.fn.ts": lines(
    'import { defineServerFunction } from "tesselane/server";',
    "export const login = defineServerFunction(async (input: { name: string }, { response }) => {",
    '  response.cookies.set("session", input.name);',
    '  response.cookies.set("theme", "dark", { httpOnly: false });',
    "  return { ok: true };",
    "});",
    "export const whoami = defineServerFunction(async (_input: undefined, { request }) => {",
    '  const match = /(?:^|; )session=([^;]*)/.exec(request.headers.get("cookie") ?? "");',
    "  return { name: match ? decodeURIComponent(match[1]) : null };",
    "});",
    "export const go = defineServerFunction(async (input: { to: string }, { response }) => {",
    '  response.cookies.set("went", "1");',
    "  response.redirect(input.to, 303);",
    "  return null;",
    "});"
  ),
  "src/functions/counter.fn.ts": lines(
    'import { defineServerFunction } from "tesselane/server";',
    "const state = globalThis as typeof globalThis & { __fnCount?: number };",
    "export const bump = defineServerFunction(async () => {",
    "  state.__fnCount = (state.__fnCount ?? 0) + 1;",
    "  return { count: state.__fnCount };",
    "});",
    "export const read = defineServerFunction(async () => ({ count: state.__fnCount ?? 0 }));"
  ),
  // Never imported by client code: its non-function exports must not be
  // callable by id.
  "src/functions/internal.fn.ts": lines(
    'import { defineServerFunction } from "tesselane/server";',
    'export const helper = (value: string) => "helper:" + value;',
    'export const constant = "internal-constant";',
    'export const real = defineServerFunction(async () => "real");'
  ),
};

export const functionPages = {
  "src/routes/api/direct.api.ts": lines(
    'import { runServerFunction } from "tesselane/server";',
    'import type { TesselaneApiContext } from "tesselane/server";',
    'import { whoami } from "../../functions/session.fn";',
    "export async function GET(context: TesselaneApiContext) {",
    "  return Response.json({",
    "    viaRun: await runServerFunction(whoami, undefined, context),",
    "    direct: await whoami(),",
    "  });",
    "}"
  ),
  "src/routes/fn.tsx": lines(
    'import { useState } from "react";',
    'import { Link } from "@tesselane/react";',
    'import { add, boom, conflict, echo } from "../functions/math.fn";',
    'import { go, login, whoami } from "../functions/session.fn";',
    "export default function FnPage() {",
    '  const [out, setOut] = useState("idle");',
    "  const run = (label: string, call: () => Promise<unknown>) => async () => {",
    "    try {",
    '      setOut(label + ":ok:" + JSON.stringify(await call()));',
    "    } catch (error) {",
    "      const e = error as Error & { status?: number; code?: string };",
    '      setOut(label + ":error:" + e.code + ":" + e.status + ":" + e.message);',
    "    }",
    "  };",
    "  return (",
    "    <section>",
    "      <h1>Fn page</h1>",
    "      <p data-out>{out}</p>",
    '      <button data-action="add" onClick={run("add", () => add({ a: 2, b: 3 }))}>add</button>',
    '      <button data-action="bad" onClick={run("bad", () => add({ a: "x", b: 1 } as never))}>bad</button>',
    '      <button data-action="conflict" onClick={run("conflict", () => conflict())}>conflict</button>',
    '      <button data-action="boom" onClick={run("boom", () => boom())}>boom</button>',
    '      <button data-action="login" onClick={run("login", () => login({ name: "alice" }))}>login</button>',
    '      <button data-action="whoami" onClick={run("whoami", () => whoami())}>whoami</button>',
    '      <button data-action="echo" onClick={run("echo", () => echo({ text: "hi" }))}>echo</button>',
    '      <button data-action="go-ssr" onClick={run("go", () => go({ to: "/fnssr" }))}>go</button>',
    '      <Link to="/fnssr">fnssr</Link>',
    "    </section>",
    "  );",
    "}"
  ),
  "src/routes/fnssr.tsx": lines(
    'import { useState } from "react";',
    'import { Link, useLoaderData } from "@tesselane/react";',
    'import type { load } from "./fnssr.server";',
    'import { go, whoami } from "../functions/session.fn";',
    "export default function FnSsr() {",
    "  const data = useLoaderData<typeof load>();",
    '  const [out, setOut] = useState("idle");',
    "  return (",
    "    <section>",
    "      <h1>Fn SSR</h1>",
    "      <p data-loader-name>{String(data.name)}</p>",
    "      <p data-out>{out}</p>",
    '      <button data-action="whoami" onClick={async () => setOut(JSON.stringify(await whoami()))}>whoami</button>',
    '      <button data-action="go-fn" onClick={() => void go({ to: "/fn" })}>go</button>',
    '      <Link to="/fn">fn</Link>',
    "    </section>",
    "  );",
    "}"
  ),
  "src/routes/fnssr.server.ts": lines(
    'import { defineLoader, runServerFunction } from "tesselane/server";',
    'import { whoami } from "../functions/session.fn";',
    'export const render = "server";',
    "export const load = defineLoader(async (context) => ({",
    "  name: (await runServerFunction(whoami, undefined, context)).name,",
    "}));"
  ),
};

export function functionsConfig(devPort) {
  return lines(
    'import { defineTesselaneConfig } from "tesselane/config";',
    'import react from "@tesselane/react";',
    "export default defineTesselaneConfig({",
    "  integrations: [react()],",
    `  server: { port: ${devPort}, strictPort: true },`,
    "});"
  );
}

export const functionHomePage = lines(
  "export default function Home() {",
  "  return <h1>Functions fixture home</h1>;",
  "}"
);
