export interface TesselaneOpenGraphMetadata {
  title?: string;
  description?: string;
  type?: string;
  url?: string;
  siteName?: string;
  locale?: string;
  images?: string | string[];
}

export interface TesselaneTwitterMetadata {
  card?:
    | "summary"
    | "summary_large_image"
    | "app"
    | "player";
  title?: string;
  description?: string;
  site?: string;
  creator?: string;
  images?: string | string[];
}

export interface TesselaneRobotsMetadata {
  index?: boolean;
  follow?: boolean;
}

export interface TesselaneFaviconMetadata {
  href: string;
  type?: string;
  sizes?: string;
}

export interface TesselaneMetadata {
  title?: string;
  description?: string;
  canonical?: string;
  openGraph?: TesselaneOpenGraphMetadata;
  twitter?: TesselaneTwitterMetadata;
  robots?: string | TesselaneRobotsMetadata;
  favicon?: string | TesselaneFaviconMetadata;
  htmlLang?: string;
}

export interface TesselaneSiteConfig {
  url?: string;
  metadata?: TesselaneMetadata;
}

export interface TesselaneMetadataContext {
  pathname: string;
  params: Record<string, string>;
}

export type TesselaneGenerateMetadata = (
  context: TesselaneMetadataContext
) => TesselaneMetadata;

export interface TesselaneMetadataRouteModule {
  default?: unknown;
  metadata?: TesselaneMetadata;
  generateMetadata?: TesselaneGenerateMetadata;
}

export interface TesselaneResolvedOpenGraphMetadata {
  title?: string;
  description?: string;
  type?: string;
  url?: string;
  siteName?: string;
  locale?: string;
  images: string[];
}

export interface TesselaneResolvedTwitterMetadata {
  card?: string;
  title?: string;
  description?: string;
  site?: string;
  creator?: string;
  images: string[];
}

export interface TesselaneResolvedMetadata {
  title: string;
  description?: string;
  canonical?: string;
  openGraph?: TesselaneResolvedOpenGraphMetadata;
  twitter?: TesselaneResolvedTwitterMetadata;
  robots?: string;
  favicon?: TesselaneFaviconMetadata;
  htmlLang: string;
}

export interface TesselaneHeadElement {
  tag: "title" | "meta" | "link";
  attributes: Record<string, string>;
  text?: string;
}

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string
): void {
  const unknown = Object.keys(value).find(
    (key) => !allowed.includes(key)
  );

  if (unknown) {
    throw new Error(
      `TESSELANE: ${label}.${unknown} is not supported. ` +
      `Supported fields: ${allowed.join(", ")}.`
    );
  }
}

function isFaviconObject(
  value: unknown
): value is TesselaneFaviconMetadata {
  return (
    isRecord(value) &&
    typeof value.href === "string"
  );
}

function assertOptionalString(
  value: unknown,
  label: string
): asserts value is string | undefined {
  if (
    value !== undefined &&
    (typeof value !== "string" || value.trim() === "")
  ) {
    throw new Error(
      `TESSELANE: ${label} must be a non-empty string.`
    );
  }
}

function assertImages(
  value: unknown,
  label: string
): void {
  if (value === undefined) return;

  const images = Array.isArray(value)
    ? value
    : [value];

  if (
    !images.every(
      (image) =>
        typeof image === "string" &&
        image.trim() !== ""
    )
  ) {
    throw new Error(
      `TESSELANE: ${label} must contain non-empty strings.`
    );
  }
}

function assertMetadata(
  value: unknown,
  label: string
): asserts value is TesselaneMetadata {
  if (!isRecord(value)) {
    throw new Error(
      `TESSELANE: ${label} must be an object.`
    );
  }

  assertKnownKeys(
    value,
    [
      "title",
      "description",
      "canonical",
      "openGraph",
      "twitter",
      "robots",
      "favicon",
      "htmlLang",
    ],
    label
  );

  for (const key of [
    "title",
    "description",
    "canonical",
    "htmlLang",
  ] as const) {
    assertOptionalString(
      value[key],
      `${label}.${key}`
    );
  }

  if (value.openGraph !== undefined) {
    if (!isRecord(value.openGraph)) {
      throw new Error(
        `TESSELANE: ${label}.openGraph must be an object.`
      );
    }

    assertKnownKeys(
      value.openGraph,
      [
        "title",
        "description",
        "type",
        "url",
        "siteName",
        "locale",
        "images",
      ],
      `${label}.openGraph`
    );

    for (const key of [
      "title",
      "description",
      "type",
      "url",
      "siteName",
      "locale",
    ] as const) {
      assertOptionalString(
        value.openGraph[key],
        `${label}.openGraph.${key}`
      );
    }

    assertImages(
      value.openGraph.images,
      `${label}.openGraph.images`
    );
  }

  if (value.twitter !== undefined) {
    if (!isRecord(value.twitter)) {
      throw new Error(
        `TESSELANE: ${label}.twitter must be an object.`
      );
    }

    assertKnownKeys(
      value.twitter,
      [
        "card",
        "title",
        "description",
        "site",
        "creator",
        "images",
      ],
      `${label}.twitter`
    );

    for (const key of [
      "card",
      "title",
      "description",
      "site",
      "creator",
    ] as const) {
      assertOptionalString(
        value.twitter[key],
        `${label}.twitter.${key}`
      );
    }

    assertImages(
      value.twitter.images,
      `${label}.twitter.images`
    );

    if (
      value.twitter.card !== undefined &&
      ![
        "summary",
        "summary_large_image",
        "app",
        "player",
      ].includes(value.twitter.card as string)
    ) {
      throw new Error(
        `TESSELANE: ${label}.twitter.card must be ` +
        "summary, summary_large_image, app, or player."
      );
    }
  }

  if (value.robots !== undefined) {
    if (typeof value.robots === "string") {
      assertOptionalString(
        value.robots,
        `${label}.robots`
      );
    } else {
      if (!isRecord(value.robots)) {
        throw new Error(
          `TESSELANE: ${label}.robots must be a string or object.`
        );
      }

      assertKnownKeys(
        value.robots,
        ["index", "follow"],
        `${label}.robots`
      );

      if (
        (value.robots.index !== undefined &&
          typeof value.robots.index !== "boolean") ||
        (value.robots.follow !== undefined &&
          typeof value.robots.follow !== "boolean")
      ) {
        throw new Error(
          `TESSELANE: ${label}.robots.index and follow must be booleans.`
        );
      }
    }
  }

  if (value.favicon !== undefined) {
    if (typeof value.favicon === "string") {
      assertOptionalString(
        value.favicon,
        `${label}.favicon`
      );
    } else if (isRecord(value.favicon)) {
      assertKnownKeys(
        value.favicon,
        ["href", "type", "sizes"],
        `${label}.favicon`
      );

      assertOptionalString(
        value.favicon.href,
        `${label}.favicon.href`
      );
      assertOptionalString(
        value.favicon.type,
        `${label}.favicon.type`
      );
      assertOptionalString(
        value.favicon.sizes,
        `${label}.favicon.sizes`
      );

      if (value.favicon.href === undefined) {
        throw new Error(
          `TESSELANE: ${label}.favicon.href is required.`
        );
      }
    } else {
      throw new Error(
        `TESSELANE: ${label}.favicon must be a string or object.`
      );
    }
  }
}

export function validateTesselaneSiteConfig(
  value: unknown
): asserts value is TesselaneSiteConfig {
  if (!isRecord(value)) {
    throw new Error(
      "TESSELANE: site must be an object."
    );
  }

  assertKnownKeys(
    value,
    ["url", "metadata"],
    "site"
  );

  if (value.url !== undefined) {
    assertOptionalString(value.url, "site.url");

    let url: URL;

    try {
      url = new URL(value.url);
    } catch {
      throw new Error(
        "TESSELANE: site.url must be an absolute HTTP(S) URL."
      );
    }

    if (
      (url.protocol !== "http:" &&
        url.protocol !== "https:") ||
      url.pathname !== "/" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      throw new Error(
        "TESSELANE: site.url must be an HTTP(S) origin without a path, query, or hash."
      );
    }

    if (url.username || url.password) {
      throw new Error(
        "TESSELANE: site.url must not include a username or password."
      );
    }
  }

  if (value.metadata !== undefined) {
    assertMetadata(value.metadata, "site.metadata");
  }
}

function mergeObjects<T extends object>(
  base: T | undefined,
  override: T | undefined
): T | undefined {
  if (!base) return override;
  if (!override) return base;

  return {
    ...base,
    ...override,
  };
}

function mergeMetadata(
  base: TesselaneMetadata | undefined,
  override: TesselaneMetadata | undefined
): TesselaneMetadata {
  const baseFavicon = base?.favicon;
  const overrideFavicon = override?.favicon;

  return {
    ...base,
    ...override,
    openGraph: mergeObjects(
      base?.openGraph,
      override?.openGraph
    ),
    twitter: mergeObjects(
      base?.twitter,
      override?.twitter
    ),
    robots:
      isRecord(base?.robots) &&
      isRecord(override?.robots)
        ? {
            ...base.robots,
            ...override.robots,
          }
        : override?.robots ?? base?.robots,
    favicon:
      isFaviconObject(baseFavicon) &&
      isFaviconObject(overrideFavicon)
        ? {
            ...baseFavicon,
            ...overrideFavicon,
          } as TesselaneFaviconMetadata
        : overrideFavicon ?? baseFavicon,
  };
}

function resolveWebUrl(
  value: string,
  siteUrl: string | undefined,
  label: string
): string {
  let parsed: URL;

  try {
    parsed = siteUrl
      ? new URL(value, siteUrl)
      : new URL(value);
  } catch {
    if (!siteUrl) return value;

    throw new Error(
      `TESSELANE: ${label} must be a valid URL.`
    );
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:"
  ) {
    throw new Error(
      `TESSELANE: ${label} must use HTTP(S).`
    );
  }

  return parsed.href;
}

function resolveImages(
  value: string | string[] | undefined,
  siteUrl: string | undefined,
  label: string
): string[] {
  if (!value) return [];

  return (Array.isArray(value) ? value : [value])
    .map((image) =>
      resolveWebUrl(image, siteUrl, label)
    );
}

function resolveRobots(
  value: string | TesselaneRobotsMetadata | undefined
): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (!value) return undefined;

  const directives: string[] = [];

  if (value.index !== undefined) {
    directives.push(value.index ? "index" : "noindex");
  }

  if (value.follow !== undefined) {
    directives.push(value.follow ? "follow" : "nofollow");
  }

  return directives.length > 0
    ? directives.join(", ")
    : undefined;
}

function resolveFavicon(
  value: string | TesselaneFaviconMetadata | undefined
): TesselaneFaviconMetadata | undefined {
  if (typeof value === "string") {
    return { href: value };
  }

  return value;
}

export function resolveTesselaneMetadata(
  site: TesselaneSiteConfig | undefined,
  route: TesselaneMetadataRouteModule | undefined,
  context: TesselaneMetadataContext
): TesselaneResolvedMetadata {
  if (site !== undefined) {
    validateTesselaneSiteConfig(site);
  }

  if (route?.metadata !== undefined) {
    assertMetadata(route.metadata, "route metadata");
  }

  let generated: TesselaneMetadata | undefined;

  if (route?.generateMetadata !== undefined) {
    generated = route.generateMetadata(context);

    if (
      generated instanceof Promise ||
      isRecord(generated) &&
        typeof generated.then === "function"
    ) {
      throw new Error(
        "TESSELANE: generateMetadata() must return synchronously."
      );
    }

    assertMetadata(
      generated,
      "generateMetadata() result"
    );
  }

  const page = mergeMetadata(
    route?.metadata,
    generated
  );
  const merged = mergeMetadata(
    site?.metadata,
    page
  );

  const title = merged.title ?? "TESSELANE";
  const htmlLang = merged.htmlLang ?? "ja";
  const canonicalInput = merged.canonical;
  const canonical = canonicalInput
    ? resolveWebUrl(
        canonicalInput,
        site?.url,
        "metadata.canonical"
      )
    : undefined;

  const openGraphUrl =
    merged.openGraph?.url ?? canonical;

  const openGraph = merged.openGraph
    ? {
        ...merged.openGraph,
        title: merged.openGraph.title ?? title,
        description:
          merged.openGraph.description ??
          merged.description,
        url: openGraphUrl
          ? resolveWebUrl(
              openGraphUrl,
              site?.url,
              "metadata.openGraph.url"
            )
          : undefined,
        images: resolveImages(
          merged.openGraph.images,
          site?.url,
          "metadata.openGraph.images"
        ),
      }
    : undefined;

  const twitter = merged.twitter
    ? {
        ...merged.twitter,
        card: merged.twitter.card ?? "summary",
        title: merged.twitter.title ?? title,
        description:
          merged.twitter.description ??
          merged.description,
        images: resolveImages(
          merged.twitter.images,
          site?.url,
          "metadata.twitter.images"
        ),
      }
    : undefined;

  return {
    title,
    description: merged.description,
    canonical,
    openGraph,
    twitter,
    robots: resolveRobots(merged.robots),
    favicon: resolveFavicon(merged.favicon),
    htmlLang,
  };
}

function addMeta(
  elements: TesselaneHeadElement[],
  attribute: "name" | "property",
  key: string,
  content: string | undefined
): void {
  if (!content) return;

  elements.push({
    tag: "meta",
    attributes: {
      "data-tsl-head": "true",
      [attribute]: key,
      content,
    },
  });
}

export function getTesselaneHeadElements(
  metadata: TesselaneResolvedMetadata
): TesselaneHeadElement[] {
  const elements: TesselaneHeadElement[] = [
    {
      tag: "title",
      attributes: {
        "data-tsl-head": "true",
      },
      text: metadata.title,
    },
  ];

  addMeta(
    elements,
    "name",
    "description",
    metadata.description
  );

  if (metadata.canonical) {
    elements.push({
      tag: "link",
      attributes: {
        "data-tsl-head": "true",
        rel: "canonical",
        href: metadata.canonical,
      },
    });
  }

  addMeta(
    elements,
    "name",
    "robots",
    metadata.robots
  );

  if (metadata.favicon) {
    elements.push({
      tag: "link",
      attributes: {
        "data-tsl-head": "true",
        rel: "icon",
        href: metadata.favicon.href,
        ...(metadata.favicon.type
          ? { type: metadata.favicon.type }
          : {}),
        ...(metadata.favicon.sizes
          ? { sizes: metadata.favicon.sizes }
          : {}),
      },
    });
  }

  const openGraph = metadata.openGraph;

  if (openGraph) {
    addMeta(elements, "property", "og:title", openGraph.title);
    addMeta(
      elements,
      "property",
      "og:description",
      openGraph.description
    );
    addMeta(elements, "property", "og:type", openGraph.type);
    addMeta(elements, "property", "og:url", openGraph.url);
    addMeta(
      elements,
      "property",
      "og:site_name",
      openGraph.siteName
    );
    addMeta(
      elements,
      "property",
      "og:locale",
      openGraph.locale
    );

    for (const image of openGraph.images) {
      addMeta(elements, "property", "og:image", image);
    }
  }

  const twitter = metadata.twitter;

  if (twitter) {
    addMeta(elements, "name", "twitter:card", twitter.card);
    addMeta(elements, "name", "twitter:title", twitter.title);
    addMeta(
      elements,
      "name",
      "twitter:description",
      twitter.description
    );
    addMeta(elements, "name", "twitter:site", twitter.site);
    addMeta(
      elements,
      "name",
      "twitter:creator",
      twitter.creator
    );

    for (const image of twitter.images) {
      addMeta(elements, "name", "twitter:image", image);
    }
  }

  return elements;
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value)
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderTesselaneHead(
  metadata: TesselaneResolvedMetadata
): string {
  return getTesselaneHeadElements(metadata)
    .map((element) => {
      const attributes = Object.entries(
        element.attributes
      )
        .map(
          ([name, value]) =>
            `${name}="${escapeHtmlAttribute(value)}"`
        )
        .join(" ");

      if (element.tag === "title") {
        return `<title ${attributes}>${escapeHtmlText(
          element.text ?? ""
        )}</title>`;
      }

      return `<${element.tag} ${attributes}>`;
    })
    .join("\n");
}

export function applyTesselaneMetadataToHtml(
  html: string,
  metadata: TesselaneResolvedMetadata
): string {
  const document = html.replace(
    /<html\b([^>]*)>/i,
    (_tag, attributes: string) => {
      const withoutLang = attributes.replace(
        /\s+lang\s*=\s*(?:"[^"]*"|'[^']*')/i,
        ""
      );

      return (
        `<html${withoutLang} ` +
        `lang="${escapeHtmlAttribute(metadata.htmlLang)}">`
      );
    }
  );

  const head = renderTesselaneHead(metadata);

  if (!/<head\b[^>]*>[\s\S]*?<\/head>/i.test(document)) {
    throw new Error("TESSELANE HTML head not found");
  }

  return document.replace(
    /<head\b([^>]*)>([\s\S]*?)<\/head>/i,
    (_tag, attributes: string, contents: string) => {
      const withoutTitle = contents.replace(
        /<title\b[^>]*>[\s\S]*?<\/title>\s*/gi,
        ""
      );

      return (
        `<head${attributes}>${withoutTitle}` +
        `${head}\n</head>`
      );
    }
  );
}
