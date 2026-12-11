import { readFileSync } from "node:fs";

// src/core/ と dist/core/ のどちらからでも
// packages/tesselane/package.json を参照できる
const packageJsonUrl = new URL(
  "../../package.json",
  import.meta.url
);

/**
 * 現在のnpmパッケージ名を取得する。
 *
 * 例:
 * tesselane
 * @example/web
 */
export function getFrameworkPackageName(): string {
  return getFrameworkPackageMetadata().name;
}

export interface FrameworkPackageMetadata {
  name: string;
  version: string;
  private: boolean;
  dependencies: Record<string, string>;
}

export function getFrameworkPackageMetadata(): FrameworkPackageMetadata {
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
    metadata.name.trim() === "" ||
    !("version" in metadata) ||
    typeof metadata.version !== "string" ||
    metadata.version.trim() === ""
  ) {
    throw new Error(
      "TESSELANE: Invalid package name in package.json"
    );
  }

  const dependencies =
    "dependencies" in metadata &&
    typeof metadata.dependencies === "object" &&
    metadata.dependencies !== null
      ? Object.fromEntries(
          Object.entries(metadata.dependencies)
            .filter(
              (entry): entry is [string, string] =>
                typeof entry[1] === "string"
            )
        )
      : {};

  return {
    name: metadata.name,
    version: metadata.version,
    private:
      "private" in metadata &&
      metadata.private === true,
    dependencies,
  };
}
