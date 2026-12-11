import { readFileSync } from "node:fs";
import type { IconDefinition, ResolveIcon } from "../dom/icon.js";

interface LucideCatalogue {
  icons: Record<string, IconDefinition>;
  aliases: Record<string, string>;
}

let catalogue: LucideCatalogue | undefined;

/** Build-time only. Read the compact catalogue on the first static Icon. */
export const resolveLucideIcon: ResolveIcon = (name) => {
  catalogue ??= JSON.parse(readFileSync(new URL("../lucide/icons.json", import.meta.url), "utf8")) as LucideCatalogue;
  const canonical = Object.hasOwn(catalogue.aliases, name) ? catalogue.aliases[name] : name;
  return Object.hasOwn(catalogue.icons, canonical) ? catalogue.icons[canonical] : undefined;
};

export function lucideLicense(): string {
  return readFileSync(new URL("../lucide/LICENSE", import.meta.url), "utf8");
}
