import { Link, useParams } from "@tesselane/react";
import type {
  TesselaneMetadataContext,
} from "tesselane";

export function generateMetadata({
  params,
  pathname,
}: TesselaneMetadataContext) {
  const slug = params.slug;

  if (!slug) {
    throw new Error("Missing blog slug");
  }

  const title = slug
    .split("-")
    .map(
      (part) =>
        part.charAt(0).toUpperCase() + part.slice(1)
    )
    .join(" ");

  return {
    title: `${title} | TESSELANE Blog`,
    description: `Read the ${title} article.`,
    canonical: pathname,
    openGraph: {
      type: "article",
    },
    twitter: {
      creator: "@tesselane",
    },
  };
}

// ブラウザでも実行されるReactページ
export default function BlogPost() {
  const { slug } = useParams();

  return (
    <article>
      <h1>Blog Post</h1>

      <p>Slug: {slug}</p>

      <Link to="/blog">
        Back to Blog
      </Link>
    </article>
  );
}
