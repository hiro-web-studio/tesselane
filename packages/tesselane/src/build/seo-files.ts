import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  TesselaneResolvedMetadata,
} from "../metadata.js";

export interface TesselaneSitemapPage {
  pathname: string;
  metadata?: TesselaneResolvedMetadata;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isIndexable(
  metadata: TesselaneResolvedMetadata | undefined
): boolean {
  const robots = metadata?.robots;

  if (!robots) return true;

  return !robots
    .split(/[\s,]+/)
    .some((directive) => {
      const normalized = directive.toLowerCase();

      return (
        normalized === "noindex" ||
        normalized === "none"
      );
    });
}

export function createSitemapXml(
  siteUrl: string,
  pages: readonly TesselaneSitemapPage[]
): string {
  const urls = [
    ...new Set(
      pages
        .filter((page) => isIndexable(page.metadata))
        .map((page) =>
          new URL(page.pathname, siteUrl).href
        )
    ),
  ].sort();

  const entries = urls
    .map(
      (url) =>
        `  <url>\n` +
        `    <loc>${escapeXml(url)}</loc>\n` +
        `  </url>`
    )
    .join("\n");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    (entries ? `${entries}\n` : "") +
    `</urlset>\n`
  );
}

export function createRobotsText(
  siteUrl: string
): string {
  const sitemapUrl = new URL(
    "/sitemap.xml",
    siteUrl
  ).href;

  return (
    `User-agent: *\n` +
    `Allow: /\n\n` +
    `Sitemap: ${sitemapUrl}\n`
  );
}

export async function writeSeoFiles({
  outDir,
  siteUrl,
  pages,
}: {
  outDir: string;
  siteUrl: string | undefined;
  pages: readonly TesselaneSitemapPage[];
}): Promise<void> {
  const sitemapFile = join(
    outDir,
    "sitemap.xml"
  );
  const robotsFile = join(
    outDir,
    "robots.txt"
  );

  if (!siteUrl) {
    console.log(
      "TESSELANE: site.url is not configured; " +
      "automatic sitemap.xml and robots.txt generation skipped."
    );
    return;
  }

  if (existsSync(sitemapFile)) {
    console.log(
      "TESSELANE: Existing /sitemap.xml preserved."
    );
  } else {
    await writeFile(
      sitemapFile,
      createSitemapXml(siteUrl, pages),
      "utf8"
    );

    console.log("Generated: /sitemap.xml");
  }

  if (existsSync(robotsFile)) {
    console.log(
      "TESSELANE: Existing /robots.txt preserved."
    );
  } else {
    await writeFile(
      robotsFile,
      createRobotsText(siteUrl),
      "utf8"
    );

    console.log("Generated: /robots.txt");
  }
}
