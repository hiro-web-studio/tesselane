import { createTesselaneProject } from "./project-fixture.mjs";

export const headingIds = ["service-3", "service-2", "service-4", "service-5", "plain", "variants", "service", "heading", "語創造-web-design"];
export const headingLevels = [2, 3, 1, 2, 4, 5, 6, 2, 2];
const layout = `
import { tesselane } from "@tesselane/react/dom";
import { Link } from "@tesselane/react";

export default function Layout({ children }) {
  return <main style={{fontSize:"19px",fontWeight:500}}>
    <style>{"body{margin:0} html{scrollbar-width:none}"}</style>
    <Link id="next-route" to="/other">Other</Link>
    {tesselane\`Heading2[] "Service"\`}
    {children}
  </main>;
}
`;

const source = `
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";

export default function Page() {
  const [count, setCount] = useState(0);
  return <>
    <a id="anchor" href="#service-3">Jump</a>
    <button id="probe" type="button" onClick={() => setCount(count + 1)}>{count}</button>
    {tesselane\`Heading3[] "Service-2"\`}
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            Heading1[text-sm font-normal] "Service"
            Heading2[text-xl font-bold] "Service"
            Heading4[] "Plain"
            Heading5[] "Variants"
            Heading6[id="service"] "Manual"
            Heading2[] "!?…"
            Heading2[] "語{Ruby[]創造=そうぞう}{br[sp]}Web{Strong[] Design}"
            Detail[] "One{br[sp]}Two"
            Detail[] "Three{br[pc]}Four"
            Detail[] "Five{br[]}Six"
            Detail[] "{Strong[]重要}{Em[]強調}{Mark[]注目}{Code[]const}{Small[]注意事項}{Del[]旧}{Ins[]新}{S[]外}{B[]語}{I[]術}{U[]誤}"
            Detail[] "A {br[pc]} B"
            Button[] "Button{br[sp]}{Em[]Next}"
    \`}
    <h1 id="plain-jsx">Ordinary heading</h1>
  </>;
}
`;

export function headingProject(port) {
  return createTesselaneProject({
    "src/routes/__root.tsx": layout,
    "src/routes/index.tsx": source,
    "src/routes/live.tsx": source,
    "src/routes/live.server.ts": 'export const render = "server";',
    "src/routes/zero.tsx": source,
    "src/routes/zero.server.ts": 'export const hydration = "none";',
    "src/routes/other.tsx": 'import { tesselane } from "@tesselane/react/dom"; export default function Other() { return <>{tesselane`Heading1[] "Service"`}<span id="service">Reserved</span><span id="service-2">Reserved</span></>; }',
  }, {
    config: `import react from "@tesselane/react"; export default {
      integrations: [react()],
      server: { port: ${port}, strictPort: true },
      css: { responsive: { container: "page", pc: "900px", bodyContainer: "auto" } },
    };`,
  });
}
