// The Vite ESTree walk recognizes imported tags, excluding lexical shadows.
// This is deliberately limited to value bindings rather than TS type names.
interface Node {
  type?: string;
  [key: string]: unknown;
}

export function syntaxNode(value: unknown): Node | undefined {
  return value !== null && typeof value === "object" && "type" in value ? value as Node : undefined;
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function bindings(value: unknown, names: Set<string>) {
  const node = syntaxNode(value);
  switch (node?.type) {
    case "Identifier":
      if (typeof node.name === "string") names.add(node.name);
      break;
    case "AssignmentPattern":
      bindings(node.left, names);
      break;
    case "RestElement":
      bindings(node.argument, names);
      break;
    case "ArrayPattern":
      for (const entry of items(node.elements)) bindings(entry, names);
      break;
    case "ObjectPattern":
      for (const entry of items(node.properties)) {
        const property = syntaxNode(entry);
        bindings(property?.type === "Property" ? property.value : property, names);
      }
      break;
    case "TSParameterProperty":
      bindings(node.parameter, names);
      break;
  }
}

function declaration(value: unknown, names: Set<string>, vars: boolean) {
  const node = syntaxNode(value);
  if (!node) return;
  if (node.type === "VariableDeclaration" && (node.kind === "var") === vars) {
    for (const entry of items(node.declarations)) bindings(syntaxNode(entry)?.id, names);
  }
  if (!vars && /^(?:FunctionDeclaration|ClassDeclaration|TSEnumDeclaration|TSModuleDeclaration)$/.test(node.type ?? "")) {
    bindings(node.id, names);
  }
}

const functionScope = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
function functionVars(body: unknown, names: Set<string>) {
  const pending = [body];
  while (pending.length) {
    const current = pending.pop();
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    const node = syntaxNode(current);
    if (!node || functionScope.test(node.type ?? "") || /^(?:StaticBlock|ClassBody)$/.test(node.type ?? "")) continue;
    declaration(node, names, true);
    pending.push(...Object.values(node));
  }
}

const lexicalScopes = new Set(["BlockStatement", "StaticBlock", "CatchClause", "ForStatement", "ForInStatement",
  "ForOfStatement", "SwitchStatement", "ClassExpression", "ClassDeclaration"]);

export function functionBodyScope(node: Node): Set<string> | undefined {
  if (!functionScope.test(node.type ?? "")) return;
  const names = new Set<string>();
  functionVars(node.body, names);
  return names.size ? names : undefined;
}

export function localValueNames(node: Node): Set<string> | undefined {
  const type = node.type ?? "";
  if (!functionScope.test(type) && !lexicalScopes.has(type)) return;
  const names = new Set<string>();
  if (functionScope.test(type)) {
    bindings(node.id, names);
    for (const parameter of items(node.params)) bindings(parameter, names);
  } else if (type === "BlockStatement" || type === "StaticBlock") {
    for (const statement of items(node.body)) declaration(statement, names, false);
    if (type === "StaticBlock") functionVars({ type: "BlockStatement", body: node.body }, names);
  } else if (type === "CatchClause") {
    bindings(node.param, names);
  } else if (/^For(?:In|Of)?Statement$/.test(type)) {
    declaration(node.init ?? node.left, names, false);
  } else if (type === "SwitchStatement") {
    for (const clause of items(node.cases)) {
      for (const statement of items(syntaxNode(clause)?.consequent)) declaration(statement, names, false);
    }
  } else if (type === "ClassExpression" || type === "ClassDeclaration") {
    bindings(node.id, names);
  }
  return names.size ? names : undefined;
}
