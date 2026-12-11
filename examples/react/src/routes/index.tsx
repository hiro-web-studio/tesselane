import type { TesselaneMetadata } from "tesselane";

export const metadata: TesselaneMetadata = {
  title: "Home | TESSELANE Example",
  canonical: "/",
};

export default function Home() {
  return (
    <section>
      <h1 className="demo-heading p-[8px] text-[#226688]">Hello TESSELANE!</h1>
      <p>React rendering is working.</p>
    </section>
  );
}
