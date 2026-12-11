/** Structural tokens shared by the DOM builder and its stylesheet. */
export const columnLines = ["1/4", "1/3", "2/3", "2/4"] as const;
export const justify = { start: "s", center: "c", end: "e", between: "b" } as const;
export const items = { start: "s", center: "c", end: "e" } as const;

export function alignItems(value: string): string {
  return value === "center" ? value : "flex-" + value;
}

export function columnPlacement(classes: readonly string[], standard: boolean, line?: number) {
  let placement: string | undefined;
  const rest: string[] = [];
  for (const token of classes) {
    const match = /^(?:column-)?(\d+\/\d+)$/.exec(token);
    if (!match) {
      rest.push(token);
      continue;
    }
    const value = match[1];
    if (!columnLines.some(pair => pair === value) || (placement && placement !== value)) {
      throw new Error(`TESSELANE DOM: line ${line}: invalid or conflicting column placement ${token}.`);
    }
    placement = value;
  }
  // Legacy modifiers in a named grid remain class hooks; its areas own placement.
  if (placement || standard) rest.unshift("column-" + (placement ?? "2/3"));
  return rest;
}

export function wrapperAlignment(classes: readonly string[], line?: number, isUtility = (_token: string) => true) {
  let main: string | undefined;
  let cross: string | undefined;
  const rest: string[] = [];
  for (const token of classes) {
    const responsive = /^([sceb])\/([sce]):([sceb])\/([sce])$/.exec(token);
    if (responsive) {
      const keyword = (axis: typeof justify | typeof items, code: string) =>
        Object.keys(axis).find(key => axis[key as keyof typeof axis] === code);
      rest.push(`justify-${keyword(justify, responsive[1])}:${keyword(justify, responsive[3])}`,
        `items-${keyword(items, responsive[2])}:${keyword(items, responsive[4])}`);
      continue;
    }
    const pair = /^(?:row-)?([sceb])\/([sce])$/.exec(token);
    const long = /^(justify|items)-(start|center|end|between)$/.exec(token);
    if (!pair && (!long || !isUtility(token) || (long[1] === "items" && long[2] === "between"))) {
      rest.push(token);
      continue;
    }
    const j = pair?.[1] ?? (long?.[1] === "justify" ? justify[long[2] as keyof typeof justify] : undefined);
    const a = pair?.[2] ?? (long?.[1] === "items" ? items[long[2] as keyof typeof items] : undefined);
    if ((j && main && main !== j) || (a && cross && cross !== a)) {
      throw new Error(`TESSELANE DOM: line ${line}: conflicting wrapper alignment ${token}.`);
    }
    main = j ?? main;
    cross = a ?? cross;
  }
  if (main && cross) rest.unshift(`row-${main}/${cross}`);
  else if (main || cross) {
    const entry = Object.entries(main ? justify : items).find(([, code]) => code === (main ?? cross));
    if (entry) rest.unshift((main ? "justify-" : "items-") + entry[0]);
  }
  return rest;
}
