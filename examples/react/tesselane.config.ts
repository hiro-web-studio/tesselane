
import { defineTesselaneConfig } from "tesselane/config";
import react from "@tesselane/react";

export default defineTesselaneConfig({
  integrations: [react()],
  css: {
    rules: {
      "demo/spacing:card": { padding: "8px" },
      "demo-heading": { fontSize: "24px", fontWeight: 700 },
    },
    // Utility tokens can be changed here without editing node_modules.
    // These are the defaults; e.g. referenceWidth: 1408 for a wider column.
    utilities: {
      spacing: { referenceWidth: 1280, baseStep: 4 },
      // Font sizes are px at this width, written as cqi (text-xl = 20px).
      fontSize: { referenceWidth: 1280 },
    },
    // SP:PC pairs (p-2:4) switch at this inline size of the body container.
    responsive: { container: "body", pc: "64rem" },
    // cqi values follow each column's maxWidth (R1[maxWidth="1280"]);
    // columns without one use this default (layout and cqi).
    layout: { columnMaxWidth: 1280 },
  },
  site: {
    url: "https://tesselane.example",
    metadata: {
      title: "TESSELANE Example",
      description:
        "An SSG-first TESSELANE example with React.",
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
        siteName: "TESSELANE Example",
        type: "website",
        images: ["/og-default.svg"],
      },
      twitter: {
        card: "summary_large_image",
        images: ["/og-default.svg"],
      },
    },
  },
  server: {
    port: 3000,
    strictPort: true,
  },
});
