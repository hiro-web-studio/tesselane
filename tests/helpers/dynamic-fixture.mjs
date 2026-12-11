export const dynamicSource = `
import { useContext, useEffect, useRef, useState } from "react";
import { tesselane } from "@tesselane/react/dom";
import { Scope } from "../scope";
import type { FormEventHandler } from "react";

function Item({ item }: { item: string }) {
  const scope = useContext(Scope);
  const [count, setCount] = useState(0);
  const target = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (target.current) target.current.dataset.ready = "yes"; }, []);
  // React ref stays on ordinary TSX. Tags compose across the shared context.
  return tesselane.fragment\`
    +[]
      Heading3[] "{Strong[]\${item}}"
      Detail[p-4 data-item=\${item}] "\${scope}: \${count}"
      Button[data-inc=\${item} onClick=\${() => setCount(n => n + 1)}] "Add"
      \${<button ref={target} data-ref={item} type="button">Native ref</button>}
  \`;
}

export default function Page() {
  const [items, setItems] = useState(["alpha", "beta"]);
  const [show, setShow] = useState(true);
  const [title, setTitle] = useState("My title");
  const [clicked, setClicked] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const submit: FormEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    setSubmitted(true);
  };
  return <Scope.Provider value="Context">
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            +[gap-2]
              Heading2[] "\${title}"
              Heading2[] "\${title}"
              Detail[] "\${'<b> {Icon[]mail}'}"
              Button[id="reverse" onClick=\${() => setItems(prev => [...prev].reverse())}] "Reverse"
              Button[id="toggle" onClick=\${() => setShow(v => !v)}] "Toggle"
              Button[id="title" onClick=\${() => setTitle("New title")}] "Update title"
              Button[id="count" onClick=\${() => setClicked(v => v + 1)}] "Count \${clicked}"
              Button[id="disabled" disabled=\${clicked > 0}] "Dynamic Disabled"
              Form[onSubmit=\${submit} data-submitted=\${submitted}]
                Input[id-editor value=\${"initial"}] "Value"
                Button[type-submit] "Submit"
              Link[href=\${"/live"}] "Live"
              \${0}
              \${show && items.map(item => <Item key={item} item={item} />)}
    \`}
  </Scope.Provider>;
}
`;

export const dynamicFiles = {
  "src/scope.ts": 'import { createContext } from "react"; export const Scope = createContext("missing");',
  "src/routes/index.tsx": dynamicSource,
  "src/routes/live.tsx": dynamicSource,
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": dynamicSource,
  "src/routes/zero.server.ts": 'export const hydration = "none";',
};
