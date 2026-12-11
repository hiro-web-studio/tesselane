import { readFileSync } from "node:fs";

const packageJsonUrl = new URL(
  "../package.json",
  import.meta.url
);

export function getReactIntegrationPackageName(): string {
  const content = readFileSync(
    packageJsonUrl,
    "utf8"
  );

  const metadata: unknown = JSON.parse(content);

  if (
    typeof metadata !== "object" ||
    metadata === null ||
    !("name" in metadata) ||
    typeof metadata.name !== "string" ||
    metadata.name.trim() === ""
  ) {
    throw new Error(
      "TESSELANE React: Invalid package name in package.json"
    );
  }

  return metadata.name;
}
