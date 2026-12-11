import type { TesselaneMetadata } from "tesselane";

export const metadata: TesselaneMetadata = {
  title: "About | TESSELANE Example",
  description: "About the TESSELANE React example.",
  canonical: "/about",
  openGraph: {
    type: "website",
  },
};

export default function About() {
  return (
    <section>
      <h1>About TESSELANE</h1>
      <p>This is the about page.</p>
    </section>
  );
}
