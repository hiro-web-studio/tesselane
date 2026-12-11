/** A readable anchor base made from the heading's plain, visible text. */
export function headingSlug(text: string): string {
  const slug = text.normalize("NFKC").toLowerCase().normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  return /[\p{L}\p{N}]/u.test(slug) ? slug : "heading";
}

/** Reserves explicit IDs and natural bases before assigning duplicate suffixes. */
export function allocateHeadingIds(bases: readonly string[], reserved: ReadonlySet<string>): string[] {
  const taken = new Set(reserved);
  const natural = new Set(bases);
  const next = new Map<string, number>();
  return bases.map((base) => {
    let id = base;
    if (taken.has(id)) {
      let suffix = next.get(base) ?? 2;
      do {
        id = `${base}-${suffix++}`;
      } while (taken.has(id) || natural.has(id));
      next.set(base, suffix);
    }
    taken.add(id);
    return id;
  });
}
