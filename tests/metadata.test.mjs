import test from "node:test";
import assert from "node:assert/strict";

import {
  applyTesselaneMetadataToHtml,
  getTesselaneHeadElements,
  renderTesselaneHead,
  resolveTesselaneMetadata,
  validateTesselaneSiteConfig,
} from "tesselane/metadata";

test("merges site, page, and dynamic metadata", () => {
  const metadata = resolveTesselaneMetadata(
    {
      url: "https://example.com",
      metadata: {
        title: "Site title",
        description: "Site description",
        htmlLang: "en",
        favicon: {
          href: "/favicon.svg",
          type: "image/svg+xml",
        },
        robots: {
          index: true,
          follow: true,
        },
        openGraph: {
          siteName: "TESSELANE Site",
          images: ["/og/default.png"],
        },
        twitter: {
          card: "summary_large_image",
          site: "@tesselane",
        },
      },
    },
    {
      default: null,
      metadata: {
        title: "Static post title",
        canonical: "/blog/static",
        robots: {
          index: false,
        },
        openGraph: {
          type: "article",
        },
      },
      generateMetadata({ params, pathname }) {
        return {
          title: `Post ${params.slug}`,
          description: `Article at ${pathname}`,
          canonical: pathname,
          twitter: {
            creator: "@author",
          },
        };
      },
    },
    {
      pathname: "/blog/hello-world",
      params: { slug: "hello-world" },
    }
  );

  assert.equal(metadata.title, "Post hello-world");
  assert.equal(
    metadata.description,
    "Article at /blog/hello-world"
  );
  assert.equal(
    metadata.canonical,
    "https://example.com/blog/hello-world"
  );
  assert.equal(metadata.htmlLang, "en");
  assert.deepEqual(metadata.favicon, {
    href: "/favicon.svg",
    type: "image/svg+xml",
  });
  assert.equal(metadata.robots, "noindex, follow");
  assert.deepEqual(metadata.openGraph, {
    siteName: "TESSELANE Site",
    images: ["https://example.com/og/default.png"],
    type: "article",
    title: "Post hello-world",
    description: "Article at /blog/hello-world",
    url: "https://example.com/blog/hello-world",
  });
  assert.deepEqual(metadata.twitter, {
    card: "summary_large_image",
    site: "@tesselane",
    creator: "@author",
    title: "Post hello-world",
    description: "Article at /blog/hello-world",
    images: [],
  });
});

test("uses backward-compatible document defaults", () => {
  assert.deepEqual(
    resolveTesselaneMetadata(undefined, undefined, {
      pathname: "/",
      params: {},
    }),
    {
      title: "TESSELANE",
      description: undefined,
      canonical: undefined,
      openGraph: undefined,
      twitter: undefined,
      robots: undefined,
      favicon: undefined,
      htmlLang: "ja",
    }
  );
});

test("only emits canonical and Open Graph URL when configured", () => {
  const metadata = resolveTesselaneMetadata(
    {
      url: "https://example.com",
      metadata: {
        openGraph: {
          type: "website",
        },
      },
    },
    undefined,
    {
      pathname: "/missing",
      params: {},
    }
  );

  assert.equal(metadata.canonical, undefined);
  assert.equal(metadata.openGraph?.url, undefined);
});

test("escapes metadata in generated HTML", () => {
  const metadata = resolveTesselaneMetadata(
    undefined,
    {
      default: null,
      metadata: {
        title: `</title><script>alert("x")</script>`,
        description: `Quotes " ' & <tag>`,
        favicon: `/icon" onload="alert(1).svg`,
        htmlLang: `en" data-unsafe="true`,
        openGraph: {
          type: "website",
        },
      },
    },
    {
      pathname: "/unsafe",
      params: {},
    }
  );

  const head = renderTesselaneHead(metadata);

  assert.doesNotMatch(head, /<script>/);
  assert.match(
    head,
    /&lt;\/title&gt;&lt;script&gt;/
  );
  assert.match(head, /Quotes &quot; &#39; &amp; &lt;tag&gt;/);
  assert.match(head, /icon&quot; onload=&quot;alert/);

  const html = applyTesselaneMetadataToHtml(
    `<!doctype html><html lang="ja"><head>` +
      `<meta charset="UTF-8"><title>TESSELANE</title>` +
      `</head><body></body></html>`,
    metadata
  );

  assert.match(
    html,
    /<html lang="en&quot; data-unsafe=&quot;true">/
  );
  assert.equal(
    (html.match(/<title\b/g) ?? []).length,
    1
  );
  assert.doesNotMatch(html, /<script>/);
});

test("creates deterministic managed head elements", () => {
  const metadata = resolveTesselaneMetadata(
    {
      url: "https://example.com",
      metadata: {
        title: "TESSELANE",
        description: "Description",
        canonical: "/docs",
        robots: "index, follow",
        favicon: "/favicon.svg",
        openGraph: {
          type: "website",
          images: ["/og.png"],
        },
        twitter: {
          card: "summary_large_image",
          images: ["/twitter.png"],
        },
      },
    },
    undefined,
    { pathname: "/docs", params: {} }
  );

  const elements = getTesselaneHeadElements(metadata);

  assert.equal(elements[0]?.tag, "title");
  assert.ok(
    elements.every(
      (element) =>
        element.attributes["data-tsl-head"] === "true"
    )
  );
  assert.ok(
    elements.some(
      (element) =>
        element.attributes.rel === "canonical"
    )
  );
  assert.ok(
    elements.some(
      (element) =>
        element.attributes.property === "og:image"
    )
  );
  assert.ok(
    elements.some(
      (element) =>
        element.attributes.name === "twitter:image"
    )
  );
});

test("rejects invalid site and asynchronous metadata", () => {
  assert.throws(
    () => validateTesselaneSiteConfig({
      url: "/relative",
    }),
    /absolute HTTP\(S\) URL/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      url: "https://example.com/docs",
    }),
    /without a path/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      url: "https://user:secret@example.com",
    }),
    /must not include a username or password/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      baseUrl: "https://example.com",
    }),
    /site\.baseUrl is not supported/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      metadata: {
        openGraph: {
          image: "/wrong-field.png",
        },
      },
    }),
    /openGraph\.image is not supported/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      metadata: {
        twitter: {
          card: "large",
        },
      },
    }),
    /twitter\.card must be summary/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      metadata: {
        robots: {
          index: "yes",
        },
      },
    }),
    /robots\.index and follow must be booleans/
  );

  assert.throws(
    () => validateTesselaneSiteConfig({
      metadata: {
        favicon: {
          href: "/favicon.svg",
          color: "black",
        },
      },
    }),
    /favicon\.color is not supported/
  );

  assert.throws(
    () => resolveTesselaneMetadata(
      undefined,
      {
        default: null,
        generateMetadata: async () => ({
          title: "Async",
        }),
      },
      { pathname: "/", params: {} }
    ),
    /must return synchronously/
  );
});
