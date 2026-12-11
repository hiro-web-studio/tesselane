import { Link } from "@tesselane/react";
import type { TesselaneMetadata } from "tesselane";

export const metadata: TesselaneMetadata = {
  title: "Page Not Found | TESSELANE Example",
  description: "The requested TESSELANE page was not found.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function NotFound() {
  return (
    <section>
      <h1>404 - Page Not Found</h1>
      <p>The requested page does not exist.</p>

      <Link to="/">
        Back to Home
      </Link>
    </section>
  );
}
