export type RouteModules = Record<
  string,
  { default: unknown }
>;

export interface RouteMatch {
  file: string;
  component: unknown;
  params: Record<string, string>;
  module: RouteModules[string];
}

export const apiRouteExtensions = [
  ".api.ts",
  ".api.mts",
  ".api.cts",
  ".api.js",
  ".api.mjs",
  ".api.cjs",
] as const;

const reservedRouteNames = new Set([
  "__root",
  "__not-found",
  "__error",
]);

// ファイル名をURLのセグメントに変換
function getRouteSegments(
  file: string,
  routeExtensions: readonly string[]
): string[] | null {
  const extension = [...routeExtensions]
    .sort((a, b) => b.length - a.length)
    .find((item) => file.endsWith(item));

  if (
    !file.startsWith("./routes/") ||
    !extension
  ) {
    return null;
  }

  const name = file.slice(
    "./routes/".length,
    -extension.length
  );

  if (reservedRouteNames.has(name)) {
    return null;
  }

  const segments = name.split("/");

  // index.tsx はディレクトリのURLに対応
  if (segments.at(-1) === "index") {
    segments.pop();
  }

  const dynamicKeys = new Set<string>();

  for (const segment of segments) {
    const dynamic = segment.match(
      /^\[([a-zA-Z0-9_-]+)\]$/
    );

    if (dynamic) {
      if (dynamicKeys.has(dynamic[1])) {
        return null;
      }

      dynamicKeys.add(dynamic[1]);
      continue;
    }

    if (segment.includes("[") || segment.includes("]")) {
      return null;
    }
  }

  return segments;
}

/**
 * The URL shape of a route file with dynamic segments anonymized, so
 * `/users/[id]` and `/users/[slug]` share one signature. Returns null for
 * reserved or invalid route files.
 */
export function getRouteSignature(
  file: string,
  routeExtensions: readonly string[]
): string | null {
  const segments = getRouteSegments(
    file,
    routeExtensions
  );

  if (!segments) return null;

  return "/" + segments
    .map((segment) =>
      /^\[[a-zA-Z0-9_-]+\]$/.test(segment)
        ? "[]"
        : segment
    )
    .join("/");
}

// 固定ルートを動的ルートより優先
function getScore(segments: string[]): number {
  return segments.reduce(
    (score, segment) =>
      score * 2 + (/^\[[a-zA-Z0-9_-]+\]$/.test(segment) ? 0 : 1),
    0
  );
}

export function matchRoute(
  modules: RouteModules,
  pathname: string,
  options: {
    routeExtensions?: readonly string[];
  } = {}
): RouteMatch | null {
  const routeExtensions =
    options.routeExtensions ?? [".tsx"];

  const rawSegments = pathname
    .split("/")
    .filter(Boolean);

  const urlSegments: string[] = [];

  for (const segment of rawSegments) {
    try {
      urlSegments.push(
        decodeURIComponent(segment)
      );
    } catch {
      return null;
    }
  }

  const candidates = Object.entries(modules)
    .map(([file, module]) => ({
      file,
      segments: getRouteSegments(
        file,
        routeExtensions
      ),
      module,
    }))
    .filter(
      (route): route is {
        file: string;
        segments: string[];
        module: { default: unknown };
      } =>
        route.segments !== null &&
        route.segments.length === urlSegments.length
    )
    .sort(
      (a, b) =>
        getScore(b.segments) - getScore(a.segments)
    );

  for (const route of candidates) {
    const params: Record<string, string> = {};
    let matched = true;

    for (let i = 0; i < route.segments.length; i++) {
      const pattern = route.segments[i];
      const value = urlSegments[i];
      const dynamic = pattern.match(/^\[([a-zA-Z0-9_-]+)\]$/);

      if (dynamic) {
        params[dynamic[1]] = value;
      } else if (pattern !== value) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return {
        file: route.file,
        component: route.module.default,
        params,
        module: route.module,
      };
    }
  }

  return null;
}
