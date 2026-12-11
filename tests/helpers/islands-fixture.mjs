export const publicLabel = "</script><b>public & safe</b>\u2028";
const file = (content) => `export const hydration = "${content}";`;
const counterImport = 'import Counter from "../islands/Counter";';
const copyImport = 'import Copy from "../islands/Copy";';
const islandImport = 'import { ExperimentalIsland } from "@tesselane/react/experimental-island";';
const counterProps = '{ label: data.label, start: 2, options: [true, null, { step: 1 }] }';
const copyProps = '{ message: "Shared snippet" }';
const boundary = (name, props) =>
  `<ExperimentalIsland source="/src/islands/${name}.tsx" component={${name}} props={${props}} />`;
const page = (children, imports = "") => `
  import { useLoaderData } from "@tesselane/react";
  import Body from "../Body";
  ${imports}
  export const metadata = { title: "Interactive document", description: "Island fixture" };
  export default function Page() {
    const data = ${imports.includes("Counter") ? 'useLoaderData<{ label: string }>()' : '{}'};
    return <><Body/>${children}</>;
  }
`;
const loader = `export function load() {
  return { label: ${JSON.stringify(publicLabel)}, secret: "FIXTURE_LOADER_PRIVATE" };
}`;
export const islandFiles = {
  "src/routes/index.tsx": 'export { default } from "../Body";',
  "src/routes/plain.tsx": 'export { default } from "../Body";',
  "src/routes/plain.server.ts": file("none"),
  "src/routes/empty.tsx": 'export { default } from "../Body";',
  "src/routes/empty.server.ts": file("islands"),
  "src/routes/counter.tsx": page(boundary("Counter", counterProps), islandImport + counterImport),
  "src/routes/counter.server.ts": file("islands") + loader,
  "src/routes/copy.tsx": page(boundary("Copy", copyProps), islandImport + copyImport),
  "src/routes/copy.server.ts": file("islands"),
  "src/routes/both.tsx": page(boundary("Counter", counterProps) + boundary("Copy", copyProps) + boundary("Counter", counterProps), islandImport + counterImport + copyImport),
  "src/routes/both.server.ts": file("islands") + loader,
  "src/routes/full.tsx": page(
    `<Counter {...${counterProps}}/><Copy {...${copyProps}}/><Counter {...${counterProps}}/>`,
    counterImport + copyImport
  ).replace('useLoaderData<{ label: string }>()', `{ label: ${JSON.stringify(publicLabel)} }`),
  "src/routes/__not-found.tsx": 'export default function Missing() { return <h1>Missing island fixture</h1>; }',
  "src/routes/__root.tsx": `
    import { useEffect } from "react";
    import { Link } from "@tesselane/react";
    export default function Root({children}) {
      useEffect(() => { window.pageHydrated = true; }, []);
      return <><nav>
        <Link to="/">Home</Link>{" "}<Link to="/full">Full</Link>{" "}<Link to="/both">Both</Link>{" "}
        <Link to="/counter?q=one#body">Counter page</Link>{" "}<Link to="/plain">Plain</Link>{" "}
        <Link to="/copy">Copy page</Link></nav>{children}</>;
    }`,
  "src/Body.tsx": `
    import { tesselane } from "@tesselane/react/dom";
    export default function Body() {
      return <main id="body"><h1>Shared body</h1>{tesselane\`
        Section[maxWidth="640"]
          Layout1[]
            "1 2",
            R1[maxWidth="320"]
              Detail[p-2:4 rounded-lg] "First column"
            R2[maxWidth="320"]
              Detail[p-2:4 rounded-lg] "Second column"
      \`}<a href="#body">Jump</a><img src="/mark.svg" alt="Mark" /></main>;
    }`,
  "src/islands/Counter.tsx": `
    import { createContext, useContext, useEffect, useId, useState } from "react";
    import style from "./Counter.module.css";
    const Step = createContext(0);
    function Active({ id, start, label }) {
      const step = useContext(Step);
      const [number, set] = useState(start);
      useEffect(() => { document.getElementById(id).dataset.ready = String(performance.now()); }, [id]);
      return <button type="button" className={style.counter} id={id} title={label} onClick={() => set(number + step)}>Count {number}</button>;
    }
    export default function Counter({label, start, options}) {
      const id = useId();
      return <Step.Provider value={options[2].step}><Active id={id} start={start} label={label}/></Step.Provider>;
    }
  `,
  "src/islands/Counter.module.css": ".counter { color: rgb(14, 54, 94); }",
  "src/islands/Copy.tsx": `
    import { useEffect, useId, useState } from "react";
    export default function Copy({message}) {
      const id = useId();
      const [copied, set] = useState(false);
      useEffect(() => { document.getElementById(id).dataset.ready = String(performance.now()); }, [id]);
      return <button type="button" id={id} onClick={async () => { await navigator.clipboard.writeText(message); set(true); }}>{copied ? "Copied" : "Copy snippet"}</button>;
    }
  `,
  "src/islands/Unused.tsx": 'export default () => <p>UNUSED_ISLAND_CHUNK_PROBE</p>;',
  "public/mark.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
};
