import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const iconsDirectory = new URL("./", import.meta.resolve("@lucide/icons/icons/mail"));
const output = new URL("../dist/lucide/", import.meta.url);
const tags = new Set(["path", "rect", "circle", "line", "ellipse", "polyline", "polygon"]);
const allowed = new Set(["d", "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "x2", "y1", "y2", "points", "fill"]);
const iconName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const definitions = Object.create(null);
const aliases = Object.create(null);
const files = (await readdir(iconsDirectory)).filter(file => file !== "index.mjs" && file.endsWith(".mjs")).sort();

for (const file of files) {
  const { default: icon } = await import(new URL(file, iconsDirectory).href);
  const name = file.slice(0, -4);
  if (icon.name !== name || !iconName.test(name) || !Number.isInteger(icon.size) || icon.size <= 0) {
    throw new Error(`Unsupported official Lucide definition: ${fileURLToPath(new URL(file, iconsDirectory))}`);
  }

  // Keep the upstream drawing data. The React-specific key isn't an SVG attribute.
  const nodes = icon.node.map(([tag, { key: _key, ...attributes }]) => {
    if (!tags.has(tag) || !Object.entries(attributes).every(([key, value]) => allowed.has(key) &&
      (typeof value === "string" || Number.isFinite(value)) &&
      (key !== "fill" || /^(?:none|currentColor)$/i.test(String(value))))) {
      throw new Error(`Unsupported SVG node in Lucide icon ${name}`);
    }
    return [tag, Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, String(value)]))];
  });
  definitions[name] = [icon.size, nodes];
  for (const alias of icon.aliases ?? []) {
    if (!iconName.test(alias) || Object.hasOwn(aliases, alias)) {
      throw new Error(`Invalid or duplicate Lucide alias ${alias} for ${name}`);
    }
    aliases[alias] = name;
  }
}

for (const alias of Object.keys(aliases)) {
  if (Object.hasOwn(definitions, alias)) throw new Error(`Lucide alias collides with icon ${alias}`);
}
const metadata = JSON.parse(await readFile(new URL("../../../package.json", iconsDirectory), "utf8"));
await mkdir(output, { recursive: true });
await writeFile(new URL("icons.json", output), JSON.stringify({ version: metadata.version, icons: definitions, aliases }) + "\n");
await copyFile(new URL("../../../LICENSE", iconsDirectory), new URL("LICENSE", output));
