import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { once } from "node:events";
import {
  createServer,
} from "node:http";

import type {
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";

import {
  readFile,
  realpath,
  stat,
} from "node:fs/promises";

import {
  extname,
  join,
  resolve,
  sep,
} from "node:path";

import type {
  TesselaneRequestHandler,
} from "../server/index.js";

const contentTypes: Record<string, string> = {
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "application/ogg",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export interface TesselaneNodeServerOptions {
  handler: TesselaneRequestHandler;
  root: string;
  host?: string;
  assetBase?: string;
  port?: number;
}

function isInsideRoot(
  root: string,
  file: string
): boolean {
  return file === root || file.startsWith(root + sep);
}

async function getStaticResponse(
  request: Request,
  root: string,
  assetBase = "/"
): Promise<Response | undefined> {
  if (
    request.method !== "GET" &&
    request.method !== "HEAD"
  ) {
    return;
  }

  const url = new URL(request.url);
  let pathname: string;

  try {
    const path = url.pathname;
    pathname = decodeURIComponent(assetBase !== "/" && path.startsWith(assetBase) && extname(path)
      ? "/" + path.slice(assetBase.length)
      : path);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  if (
    pathname === "/server" ||
    pathname.startsWith("/server/")
  ) {
    return new Response("Not Found", { status: 404 });
  }

  const rootPath = resolve(root);
  const requested = resolve(
    rootPath,
    pathname.replace(/^\/+/, "")
  );

  if (!isInsideRoot(rootPath, requested)) {
    return new Response("Not Found", { status: 404 });
  }

  const candidates = extname(requested)
    ? [requested]
    : [
        join(requested, "index.html"),
        requested,
      ];

  for (const candidate of candidates) {
    let realFile: string;

    try {
      realFile = await realpath(candidate);
    } catch {
      continue;
    }

    if (!isInsideRoot(rootPath, realFile)) {
      return new Response("Not Found", { status: 404 });
    }

    const info = await stat(realFile);

    if (!info.isFile()) continue;

    const contentType = contentTypes[
      extname(realFile).toLowerCase()
    ] ?? "application/octet-stream";

    if (/^(?:video\/|audio\/|application\/ogg$)/.test(contentType)) {
      return mediaFileResponse(request, realFile, info.size, contentType);
    }

    return new Response(
      request.method === "HEAD"
        ? null
        : await readFile(realFile),
      {
        status: 200,
        headers: {
          "content-length": String(info.size),
          "content-type": contentType,
        },
      }
    );
  }
}

/** Single byte ranges let native players preload metadata and seek. */
function mediaFileResponse(request: Request, file: string, size: number, contentType: string): Response {
  const headers = new Headers({ "content-type": contentType, "accept-ranges": "bytes" });
  const range = request.method === "GET" && !request.headers.has("if-range")
    ? /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "")
    : null;
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(end, Number(range[2])) : end;
    if (start > end || start >= size) {
      headers.set("content-range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("content-range", `bytes ${start}-${end}/${size}`);
    status = 206;
  }
  headers.set("content-length", String(end - start + 1));
  const body = request.method === "HEAD" || size === 0 ? null :
    Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}

/**
 * Exposes the incoming request body as a web stream. Cancelling it (for
 * example when a size limit is exceeded) drains the rest of the upload
 * instead of destroying the socket, so the server can still send its
 * error response.
 */
function toWebBody(
  request: IncomingMessage
): ReadableStream<Uint8Array> {
  let cancelled = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      request.on("data", (chunk: Buffer) => {
        if (cancelled) return;

        controller.enqueue(new Uint8Array(chunk));

        if ((controller.desiredSize ?? 0) <= 0) {
          request.pause();
        }
      });
      request.once("end", () => {
        if (!cancelled) controller.close();
      });
      request.once("error", (error) => {
        if (!cancelled) controller.error(error);
      });
    },
    pull() {
      request.resume();
    },
    cancel() {
      cancelled = true;
      request.resume();
    },
  });
}

export function createNodeRequest(
  request: IncomingMessage
): Request {
  const abortController = new AbortController();

  if (request.aborted) {
    abortController.abort();
  } else {
    request.once("aborted", () => {
      abortController.abort();
    });
  }

  const headers = new Headers();

  for (const [name, value] of Object.entries(
    request.headers
  )) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }

  const host = headers.get("host") ?? "localhost";
  const protocol = headers.get("x-forwarded-proto") ?? "http";

  const method = request.method ?? "GET";
  const contentLength = headers.get("content-length");
  const hasBody =
    method !== "GET" &&
    method !== "HEAD" &&
    (headers.has("transfer-encoding") ||
      (contentLength !== null && contentLength !== "0"));

  // The body is passed through as a stream. Size limits and parsing
  // belong to the Core handler, not to the transport.
  return new Request(
    `${protocol}://${host}${request.url ?? "/"}`,
    {
      method,
      headers,
      signal: abortController.signal,
      ...(hasBody
        ? {
            body: toWebBody(request),
            duplex: "half",
          }
        : {}),
    } as RequestInit
  );
}

export async function sendNodeResponse(
  response: Response,
  target: ServerResponse
): Promise<void> {
  target.statusCode = response.status;

  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies = headers.getSetCookie
    ? headers.getSetCookie()
    : headers.get("set-cookie")
      ? [headers.get("set-cookie") as string]
      : [];

  response.headers.forEach((value, name) => {
    if (name === "set-cookie") return;
    target.setHeader(name, value);
  });

  if (setCookies.length > 0) {
    target.setHeader("set-cookie", setCookies);
  }

  if (!response.body) {
    target.end();
    return;
  }

  const reader = response.body.getReader();
  const connection = new AbortController();
  const close = () => {
    connection.abort();
    void reader.cancel().catch(() => {});
  };
  if (target.destroyed) close();
  target.once("close", close);

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) break;

      if (!target.write(Buffer.from(result.value))) {
        await once(target, "drain", { signal: connection.signal });
      }
    }
  } catch (error) {
    if (!connection.signal.aborted) throw error;
  } finally {
    target.off("close", close);
    reader.releaseLock();
  }

  if (!connection.signal.aborted) target.end();
}

export function createNodeServer(
  options: TesselaneNodeServerOptions
): Server {
  return createServer((incoming, outgoing) => {
    void (async () => {
      // These methods cannot become a Web Request. Answer them directly.
      if (
        ["CONNECT", "TRACE", "TRACK"].includes(
          (incoming.method ?? "").toUpperCase()
        )
      ) {
        outgoing.statusCode = 405;
        outgoing.setHeader("Allow", "GET, HEAD");
        outgoing.setHeader("Cache-Control", "no-store");
        incoming.resume();
        outgoing.end("Method Not Allowed");
        return;
      }

      const request = createNodeRequest(incoming);
      const response =
        await getStaticResponse(request, options.root, options.assetBase) ??
        await options.handler(request);

      await sendNodeResponse(response, outgoing);
    })().catch((error) => {
      console.error(
        "TESSELANE: Node adapter request failed.",
        error
      );

      if (!outgoing.headersSent) {
        outgoing.statusCode = 500;
        outgoing.setHeader(
          "Content-Type",
          "text/plain; charset=utf-8"
        );
      }

      outgoing.end("Internal Server Error");
    });
  });
}

function readPort(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return;

  const port = Number(value);

  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error(
      "TESSELANE: PORT must be an integer between 1 and 65535."
    );
  }

  return port;
}

export async function startNodeServer(
  options: TesselaneNodeServerOptions
): Promise<Server> {
  const port = readPort(process.env.PORT) ??
    options.port ??
    3000;

  const host = process.env.HOST ??
    options.host ??
    "localhost";

  const server = createNodeServer(options);

  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolvePromise();
    });
  });

  console.log("TESSELANE: Node SSR server ready.");
  console.log(`  ➜  Local:   http://${host}:${port}/`);

  return server;
}
