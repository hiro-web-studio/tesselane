import type { TesselaneMetadata } from "tesselane";
import { useState } from "react";
import { tesselane } from "@tesselane/react/dom";

import {
  Link,
  useLoaderData,
} from "@tesselane/react";

import {
  reserveSlot,
} from "../functions/reservations.fn";

import type {
  load,
} from "./live.server";

export const metadata: TesselaneMetadata = {
  title: "Live SSR | TESSELANE Example",
  description:
    "A TESSELANE React page rendered by Node.js on every request.",
  canonical: "/live",
};

export default function Live() {
  const data = useLoaderData<typeof load>();
  const [status, setStatus] = useState("");

  async function reserveFirstSlot() {
    const slot = data.availableSlots[0];

    if (!slot) return;

    try {
      const result = await reserveSlot({ slot });

      setStatus(`Reserved ${result.slot} (${result.total} total)`);
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Failed"
      );
    }
  }

  return (
    <section>
      <h1>Live SSR Page</h1>
      {tesselane`
        Section[demo/spacing:card maxWidth="1280" data-tesselane-dom="example"]
          +[s/c]
            Heading2[demo-heading] "TESSELANE DOM"
            Detail[p-[16px] rounded-lg text-mauve-500/[0.37] bg-[#123456]/50 border-s-mist-500] "通常のTSXと共存するインデント構文"
      `}
      <p>Rendered by Node.js on every request.</p>
      <p data-loader-message>{data.message}</p>
      <ul data-loader-slots>
        {data.availableSlots.map((slot) => (
          <li key={slot}>{slot}</li>
        ))}
      </ul>
      <p>
        <button type="button" onClick={reserveFirstSlot}>
          Reserve the first slot
        </button>{" "}
        <span data-reserve-status>{status}</span>
      </p>
      <p>
        <Link to="/live?message=Loaded%20by%20SPA%20navigation">
          Reload data without a page refresh
        </Link>
      </p>
    </section>
  );
}
