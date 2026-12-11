import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const packageRoot = resolve(
  fileURLToPath(new URL("../", import.meta.url))
);

await rm(resolve(packageRoot, "dist"), {
  recursive: true,
  force: true,
});
