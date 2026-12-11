export type MediaKind = "image" | "video" | "audio";

export interface MediaAsset {
  url: string;
  width?: number;
  height?: number;
}

export type ResolveMediaAsset = (path: string, suffix: string, kind: MediaKind, required: boolean, search: boolean) => MediaAsset | undefined;

const extensions = {
  image: ["webp", "avif", "jpg", "jpeg", "png", "gif", "svg"],
  video: ["mp4", "webm"],
  audio: ["mp3", "wav", "ogg"],
};

const mediaScheme = /^(?:https?:\/\/|\/\/)/i;
const urlTail = (value: string): [string, string] => {
  const offset = value.search(/[?#]/);
  return offset < 0 ? [value, ""] : [value.slice(0, offset), value.slice(offset)];
};

function extension(path: string): string {
  return /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? "";
}

function mediaKind(path: string, forced?: MediaKind, legacy?: boolean): MediaKind {
  const ext = extension(path);
  if (ext === "glb" || ext === "gltf") throw new Error("3D Media (.glb/.gltf) is not supported.");
  for (const kind of ["image", "video", "audio"] as const) {
    if (!extensions[kind].includes(ext)) continue;
    if (forced && forced !== kind && !(forced === "video" && ext === "ogg") && !(forced === "audio" && ext === "webm")) {
      throw new Error(`kind-${forced} conflicts with the .${ext} format.`);
    }
    return forced ?? kind;
  }
  if (forced || legacy) return forced ?? "image";
  throw new Error("Cannot determine the Media kind. Use kind-image, kind-video, or kind-audio.");
}

export function mediaSource(value: string, resolve: ResolveMediaAsset | undefined, forced?: MediaKind, legacy = false) {
  if (!value || value.trim() !== value || /\p{Cc}/u.test(value)) throw new Error("Media requires a valid asset path or HTTP(S) URL.");
  if (mediaScheme.test(value)) {
    const url = new URL(value, "https://tesselane.invalid");
    if (/:(?:https?:)?\/\//i.test(url.pathname)) {
      throw new Error("SP:PC Media accepts local images only.");
    }
    return { asset: { url: value } as MediaAsset, kind: mediaKind(url.pathname, forced, legacy) };
  }
  // Legacy authored src may be an inline image or an application URL.
  if (legacy && /^(?:data:image\/|blob:)/i.test(value)) return { asset: { url: value }, kind: forced ?? "image" };
  if (/^(?:[A-Za-z][\w+.-]*:\/\/|(?:data|javascript|file|blob):)/i.test(value)) {
    throw new Error("Media external URLs must use HTTP or HTTPS.");
  }

  const [path, suffix] = urlTail(value);
  const local = path.replace(/^\//, "").replace(/^\.\//, "");
  const parts = local.split("/").map(part => decodeURIComponent(part));
  if (parts.some(part => !part || part === "." || part === ".." || /[/\\:]|\p{Cc}/u.test(part))) {
    throw new Error("Unsafe Media path. Use a filename or a path inside publicDir.");
  }

  const kind = mediaKind(parts.at(-1) ?? "", forced, legacy);
  const asset = resolve?.(parts.join("/"), suffix, kind, !legacy, !legacy && !path.includes("/"));
  return { asset: asset ?? { url: legacy ? value : "/" + parts.map(encodeURIComponent).join("/") + suffix }, kind };
}

export function mediaSelection(value: string | undefined, explicit: string | undefined, forced: MediaKind | undefined, resolve?: ResolveMediaAsset) {
  if (value === undefined) {
    return explicit === undefined
      ? { asset: {}, kind: forced ?? "image" }
      : mediaSource(explicit, resolve, forced, true);
  }
  const [path, suffix] = urlTail(value);
  const colon = path.indexOf(":");
  if (mediaScheme.test(value) || colon < 0) return mediaSource(value, resolve, forced);
  if (!colon || colon === path.length - 1 || path.indexOf(":", colon + 1) >= 0 || path.startsWith("//", colon + 1)) {
    throw new Error("Use two local image paths for SP:PC Media (sp.webp:pc.webp).");
  }
  const sp = mediaSource(path.slice(0, colon), resolve, forced);
  const pc = mediaSource(path.slice(colon + 1) + suffix, resolve, forced);
  if (sp.kind !== "image" || pc.kind !== "image") throw new Error("SP:PC Media accepts local images only.");
  return { ...sp, pc: pc.asset };
}

export function imageDimensions(asset: { width?: number; height?: number }, attributes: Record<string, string> = {}) {
  let width = attributes.width;
  let height = attributes.height;
  if (asset.width && asset.height) {
    if (width === undefined && height === undefined) {
      width = String(asset.width);
      height = String(asset.height);
    } else if (width === undefined && Number(height) > 0) {
      width = String(Math.max(1, Math.round(Number(height) * asset.width / asset.height)));
    } else if (height === undefined && Number(width) > 0) {
      height = String(Math.max(1, Math.round(Number(width) * asset.height / asset.width)));
    }
  }
  return { ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) };
}
