import { Link } from "@tesselane/react";

export default function Header() {
  return (
    <header>
      <p>TESSELANE Header</p>

      <nav>
        <Link to="/">Home</Link>
        {" | "}
        <Link to="/about">About</Link>
        {" | "}
        <Link to="/blog/hello-world">Blog Post</Link>
        {" | "}
        <Link to="/live">Live SSR</Link>
      </nav>
    </header>
  );
}
