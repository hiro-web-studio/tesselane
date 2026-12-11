const counter = `
import { useId, useState } from "react";
import { tesselane } from "@tesselane/react/dom";
export default function Counter({ label, start }: { label: string, start: number }) {
  const id = useId();
  const [count, set] = useState(start);
  return tesselane.fragment\`
    Button[p-4:8 text-sm:lg id=\${id} data-counter=\${label} onClick=\${() => set(n => n + 1)}] "{Icon[]check}\${label} \${count}"
  \`;
}
`;
const documents = (kind, shift = false) => {
  const control = (label, start) => kind === "full"
    ? `<Counter label="${label}" start={${start}} />`
    : `<Island source="/src/islands/Counter.tsx" component={Counter} props={{label:"${label}",start:${start}}} />`;
  return `
import { tesselane } from "@tesselane/react/dom";
import { Island } from "@tesselane/react/island";
import Counter from "../islands/Counter";
export default function Page() {
  return tesselane\`
    Section[]
      Layout1[]
        "1",
        R1[maxWidth="${shift ? 640 : 1280}"]
          +[]
            Heading2[] "Wide"
            Detail[] "Static {Strong[]text}"
            Link[href-/shift] "Swap columns"
            \${${control("wide", 1)}}
      Layout2[]
        "1",
        R1[maxWidth="${shift ? 1280 : 640}"]
          +[]
            Heading2[] "Narrow"
            \${${kind === "one" ? "null" : control("narrow", 2)}}
  \`;
}
`;
};
export const formalFiles = {
  "src/islands/Counter.tsx": counter,
  "src/islands/Field.tsx": `
    import { useState } from "react";
    import { tesselane } from "@tesselane/react/dom";
    export default function Field({ initial }: { initial: string }) {
      const [edits, set] = useState(0);
      return tesselane.fragment\`
        Textarea[name-notes data-edits=\${edits} value=\${initial} onInput=\${() => set(n => n + 1)}] "Notes"
      \`;
    }
  `,
  "src/routes/index.tsx": documents("full"),
  "src/routes/shift.tsx": documents("full", true),
  "src/routes/live.tsx": documents("full"),
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": documents("full"),
  "src/routes/zero.server.ts": 'export const hydration = "none";',
  "src/routes/plain.tsx": 'export default function Page() { return <h1>Static document</h1>; }',
  "src/routes/plain.server.ts": 'export const hydration = "islands";',
  "src/routes/one.tsx": documents("one"),
  "src/routes/one.server.ts": 'export const hydration = "islands";',
  "src/routes/both.tsx": documents("both"),
  "src/routes/both.server.ts": 'export const hydration = "islands";',
  "src/routes/form.tsx": `
    import { tesselane } from "@tesselane/react/dom";
    import { Island } from "@tesselane/react/island";
    import Field from "../islands/Field";
    import Counter from "../islands/Counter";
    export default function Page() {
      return tesselane\`
        Section[]
          Layout1[]
            "1",
            R1[maxWidth="1280"]
              Form[action-/api/echo]
                +[]
                  \${<Island source="/src/islands/Field.tsx" component={Field} props={{initial:"draft"}} />}
                  \${<Island source="/src/islands/Counter.tsx" component={Counter} props={{label:"separate",start:2}} />}
                  Button[type-submit] "Send"
      \`;
    }
  `,
  "src/routes/form.server.ts": 'export const hydration = "islands";',
  "src/routes/api/echo.api.ts": 'export function GET({ url }: { url: URL }) { return Response.json({ notes: url.searchParams.get("notes") }); }',
};
