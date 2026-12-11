import { closeSync, constants, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { imageSize } from "image-size";
import type { MediaAsset, ResolveMediaAsset } from "../dom/media.js";

const excluded = new Set([".git", "node_modules", "dist"]);
const dimensionsFormats: Record<string, string> = {
  jpg: "jpg", jpeg: "jpg", png: "png", gif: "gif", webp: "webp", avif: "avif", svg: "svg",
};

function svgSize(buffer: Buffer) {
  const source = buffer.toString("utf8");
  // Only the root start tag contributes dimensions. Units that depend on
  // external CSS/viewport have no intrinsic pixel size.
  const tag = /^\s*(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(source)?.[1];
  if (!tag) return;
  const attributes = new Map([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map(match => [match[1], match[2] ?? match[3]]));
  const length = (value?: string) => {
    const match = /^(\d+(?:\.\d+)?|\.\d+)(px|in|cm|mm|pt|pc|q)?$/i.exec(value?.trim() ?? "");
    if (match) {
      const scale = { px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16, q: 96 / 101.6 };
      return Number(match[1]) * (scale[match[2]?.toLowerCase() as keyof typeof scale] ?? 1);
    }
  };
  const width = length(attributes.get("width"));
  const height = length(attributes.get("height"));
  if (width && height) return { width, height };
  const box = attributes.get("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) {
    return {
      width: width ?? (height ? height * box[2] / box[3] : box[2]),
      height: height ?? (width ? width * box[3] / box[2] : box[3]),
    };
  }
}

export function readMediaDimensions(file: string): Pick<MediaAsset, "width" | "height"> {
  const format = dimensionsFormats[extname(file).slice(1).toLowerCase()];
  if (!format) return {};
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const limit = 512 * 1024;
    let data = Buffer.alloc(2048);
    let offset = 0;
    for (;;) {
      const count = readSync(fd, data, offset, data.length - offset, offset);
      offset += count;
      const header = data.subarray(0, offset);
      try {
        const size = format === "svg" ? svgSize(header) : imageSize(header);
        if (size && (!("type" in size) || size.type === format) &&
            size.width > 0 && size.height > 0 && [size.width, size.height].every(value => Number.isFinite(value) && value <= 2 ** 32 - 1)) {
          const swap = "orientation" in size && Number(size.orientation) >= 5 && Number(size.orientation) <= 8;
          // Scale tiny fractional viewBoxes before converting to attribute integers.
          const scale = Math.max(1, 1 / Math.min(size.width, size.height));
          return { width: Math.round((swap ? size.height : size.width) * scale), height: Math.round((swap ? size.width : size.height) * scale) };
        }
      } catch {
        // A truncated header may become readable as more bytes arrive.
      }
      if (count === 0 || offset === limit) return {};
      if (offset === data.length) {
        const next = Buffer.alloc(Math.min(limit, data.length * 4));
        data.copy(next, 0, 0, offset);
        data = next;
      }
    }
  } finally {
    closeSync(fd);
  }
}

function eligible(path: string): boolean {
  return !path.split("/").some(segment => !segment || segment === "." || segment === ".." ||
    /[\\]|\p{Cc}/u.test(segment) || excluded.has(segment.toLowerCase()));
}

export interface MediaAssets {
  resolve: ResolveMediaAsset;
  invalidate(file: string): boolean;
}

export function createMediaAssets(publicDir: string | false, base: string, onFirstUse?: () => void): MediaAssets {
  let used = false;
  let basenames: Map<string, string[]> | undefined;
  const fileCache = new Map<string, boolean>();
  const dimensions = new Map<string, Pick<MediaAsset, "width" | "height">>();

  function direct(path: string): boolean {
    const known = fileCache.get(path);
    if (known !== undefined) return known;
    let exists = false;
    if (!eligible(path)) throw new Error("Unsafe Media path outside the public asset index.");
    if (publicDir) {
      let current = publicDir;
      const parts = path.split("/");
      const root = lstatSync(current, { throwIfNoEntry: false });
      if (root?.isSymbolicLink()) throw new Error("Media publicDir symlinks are excluded.");
      exists = root?.isDirectory() === true && parts.every((segment, index) => {
        current = join(current, segment);
        const info = lstatSync(current, { throwIfNoEntry: false });
        if (info?.isSymbolicLink()) throw new Error(`Media "${path}" is a symlink or traverses one.`);
        return index === parts.length - 1 ? info?.isFile() === true : info?.isDirectory() === true;
      });
    }
    fileCache.set(path, exists);
    return exists;
  }

  function indexFiles(directory: string) {
    const index = new Map<string, string[]>();
    if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return index;
    function walk(path: string) {
      for (const entry of readdirSync(join(directory, path), { withFileTypes: true })) {
        const name = path ? path + "/" + entry.name : entry.name;
        if (!eligible(name)) continue;
        if (entry.isDirectory()) walk(name);
        else if (entry.isFile()) {
          const matches = index.get(entry.name) ?? [];
          matches.push(name);
          index.set(entry.name, matches);
        }
      }
    }
    walk("");
    return index;
  }

  return {
    resolve(path, suffix, kind, required, search) {
      if (!used) {
        used = true;
        onFirstUse?.();
      }
      if (!publicDir) {
        if (required) throw new Error("Local Media requires Vite publicDir; use an HTTP(S) URL when it is disabled.");
        return;
      }
      if (search) {
        basenames ??= indexFiles(publicDir);
        const matches = basenames.get(path) ?? [];
        if (matches.length > 1) throw new Error(`Ambiguous Media "${path}". Specify one of: ${[...matches].sort().map(name => "/" + name).join(", ")}.`);
        path = matches[0] ?? path;
      }
      if (!direct(path)) {
        if (required) throw new Error(`Media "${path}" is missing from publicDir (symlinks are excluded).`);
        return;
      }
      let size = dimensions.get(path);
      if (kind === "image" && !size) {
        try {
          size = readMediaDimensions(join(publicDir, path));
        } catch {
          size = {};
        }
        dimensions.set(path, size);
      }
      return { url: base + path.split("/").map(encodeURIComponent).join("/") + suffix, ...size };
    },
    invalidate(file) {
      if (!used || !publicDir) return false;
      const path = relative(publicDir, file);
      if (path === ".." || path.startsWith(".." + sep) || !eligible(path.split(sep).join("/"))) return false;
      basenames = undefined;
      fileCache.clear();
      dimensions.delete(path.split(sep).join("/"));
      // Removing a directory also invalidates cached dimensions of its files.
      for (const key of dimensions.keys()) {
        if (key.startsWith(path.split(sep).join("/") + "/")) dimensions.delete(key);
      }
      return true;
    },
  };
}
