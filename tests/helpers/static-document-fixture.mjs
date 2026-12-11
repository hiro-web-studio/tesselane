export const staticDocumentFiles = {
  "src/routes/index.tsx": 'export { default } from "../document";',
  "src/routes/document.tsx": 'export { default } from "../document";',
  "src/routes/document.server.ts": 'export const hydration = "none";',
  "src/routes/plain.tsx": "export default () => <h1>Plain document</h1>;",
  "src/routes/plain.server.ts": 'export const hydration = "none";',
  "src/routes/interactive.tsx": `
    import { useState } from "react";
    export default function Page() {
      const [count, setCount] = useState(0);
      return <button onClick={() => setCount(count + 1)}>Count {count}</button>;
    }
  `,
  "src/routes/notes/[slug].server.ts": `
    import { defineLoader } from "tesselane/server";
    export const hydration = "none";
    export const generateStaticParams = () => [{ slug: "blue" }, { slug: "green" }];
    export const load = defineLoader(({ params, url, request }) => ({
      label: params.slug + " " + url.pathname,
      privateMarker: "not rendered anywhere",
      query: request.url.includes("?")
    }));
  `,
  "src/routes/notes/[slug].tsx": `
    import { useLoaderData } from "@tesselane/react";
    import type { load } from "./[slug].server";
    import "./note.css";
    export const generateMetadata = ({ params }) => ({
      title: "Note " + params.slug,
      description: "Document note",
      canonical: "/notes/" + params.slug,
    });
    export default function Note() {
      const data = useLoaderData<typeof load>();
      return <h1 className="note">{data.label} / {String(data.query)}</h1>;
    }
  `,
  "src/routes/notes/note.css": ".note { color: rgb(20, 40, 60); }",
  "src/routes/live.server.ts": 'export const render = "server"; export const hydration = "full";',
  "src/routes/live.tsx": 'export default function Live() { return <h1>Live SSR</h1>; }',
  "src/routes/__not-found.tsx": 'export default function Missing() { return <h1>Missing document fixture</h1>; }',
  "src/routes/__root.tsx": `
    import { useEffect } from "react";
    import { Link } from "@tesselane/react";
    export default function Root({ children }) {
      useEffect(() => { window.documentFixtureHydrated = true; }, []);
      return <><nav><Link to="/">Home</Link>{" "}
        <Link to="/interactive">Interactive</Link>{" "}
        <Link to="/document/?kept=1#content">Document</Link>{" "}
        <Link to="/notes/blue">Note</Link>{" "}
        <Link to="/live">SSR</Link></nav>{children}</>;
    }
  `,
  "src/document.tsx": `
    import { tesselane } from "@tesselane/react/dom";
    import styles from "./document.module.css";
    export default function Document() {
      return <main id="content" className={styles.document}><h1>Same content</h1>{tesselane\`
        Section[maxWidth="640"]
          Layout1[]
            "1 2",
            R1[maxWidth="320"]
              Detail[p-2:4 rounded-lg] "First column"
            R2[maxWidth="320"]
              Detail[p-2:4 rounded-lg] "Second column"
      \`}<a href="#content">Jump</a><img src="/mark.svg" width="10" height="10" alt="Mark" /></main>;
    }
  `,
  "src/document.module.css": ".document { background-color: rgb(240, 242, 244); }",
  "public/mark.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="blue"/></svg>',
};
