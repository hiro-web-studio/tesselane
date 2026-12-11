type IconShape = readonly [tag: string, attributes: Readonly<Record<string, string>>];
export type IconDefinition = readonly [size: number, shapes: readonly IconShape[]];
export type ResolveIcon = (name: string) => IconDefinition | undefined;

export const iconNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const invalidIconName = "Icon needs a Lucide kebab-case name, such as arrow-right.";

export function iconAttributes(size: number, attributes: Record<string, string>): Record<string, string> {
  const { "aria-hidden": _hidden, ...authored } = attributes;
  const named = Boolean(authored["aria-label"]?.trim() || authored["aria-labelledby"]?.trim());
  return {
    xmlns: "http://www.w3.org/2000/svg",
    viewBox: `0 0 ${size} ${size}`,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    ...authored,
    ...(named ? { role: authored.role ?? "img" } : { "aria-hidden": "true" }),
  };
}
