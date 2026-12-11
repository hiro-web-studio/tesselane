import { Link } from "@tesselane/react";

export default function ErrorPage() {
  return (
    <section>
      <h1>Something went wrong</h1>
      <p>An unexpected error occurred.</p>

      <Link to="/">
        Back to Home
      </Link>
    </section>
  );
}
