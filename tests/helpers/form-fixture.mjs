export const formPage = `
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";
export default function Page() {
  const [count, setCount] = useState(0);
  return <main>
    <style>{"body {margin:0} html {scrollbar-width:none}"}</style>
    <button id="probe" type="button" onClick={() => setCount(count + 1)}>{count}</button>
    {tesselane\`
      Section[]
        Layout1[]
          "1",
          R1[maxWidth="1280"]
            Heading2[] "Contact"
            Detail[] "{Icon[]mail}Send here"
            Media[] "/marker.svg"
            Form[id-contact action-/api/form method-get]
              +[gap-2]
                Input[id-full type-text name-full required pattern-[[A-Z]+] minlength-2 maxlength-8 text-red-500 p-2:4] "Full name"
                -[gap-2 items-center]
                  Label[for-email] "{Strong[]Email}"
                  Input[id-email type-email name-email required autocomplete-email]
                Input[type-number name-count min-1 max-5 step-2 value-3 aria-label="Count"]
                Input[type-hidden name-source value-web]
                Input[name-read readonly value-fixed aria-label="Read only"]
                Input[name-omit disabled value-bad aria-label="Disabled"]
                Textarea[name-notes value-Incoming rows-5 cols-20] "Notes"
                Select[name-region required] "Region"
                  Option[value-[] disabled selected] "Choose"
                  Optgroup[label-East]
                    Option[] "  New    York  "
                  Hr[]
                  Optgroup[label-West disabled]
                    Option[value-west] "West"
                  Option[value-none] "None"
                Select[name-topics multiple] "Topics"
                  Option[value-web selected] "Web"
                  Optgroup[label-Other]
                    Option[selected] " Blue  Sky "
                    Option[value-photo] "Photo"
                Fieldset[]
                  Legend[] "{Icon[]check}Contact method"
                  +[gap-2]
                    Radio[name-channel value-email checked] "By email"
                    Radio[name-channel value-phone] "By phone"
                Checkbox[name-flags value-terms required] "Accept terms"
                Checkbox[name-flags checked] "Updates"
                Fieldset[disabled]
                  Legend[] "Unavailable"
                  Input[name-locked-field value-secret] "Locked"
                Button[type="submit"] "Send GET"
            Form[id-upload action-/api/form method-post enctype-multipart/form-data]
              Input[type-file name-file required accept-[text/plain]] "File"
              Input[name-category value-contact] "Category"
              Button[type="submit"] "Send multipart"
            Form[id-post action-/api/form method-post novalidate]
              Input[name-missing required] "Missing"
              Button[type="submit"] "Send POST"
    \`}
  </main>;
}
`;

export const formFiles = {
  "src/routes/index.tsx": formPage,
  "src/routes/live.tsx": formPage,
  "src/routes/live.server.ts": 'export const render = "server";',
  "src/routes/zero.tsx": formPage,
  "src/routes/zero.server.ts": 'export const hydration = "none";',
  "public/marker.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"/>',
  "src/routes/api/form.api.ts": `
import type { TesselaneApiContext } from "tesselane/server";
export function GET({ url }: TesselaneApiContext) {
  return Response.json({ method: "GET", fields: Array.from(url.searchParams) });
}
export async function POST({ request }: TesselaneApiContext) {
  const body = await request.formData();
  const fields = await Promise.all(Array.from(body, async ([name, value]) =>
    [name, typeof value === "string" ? value : { name: value.name, type: value.type, text: await value.text() }]
  ));
  return Response.json({ method: "POST", enctype: request.headers.get("content-type"), fields });
}
`,
};
