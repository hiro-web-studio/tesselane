import { relative, sep } from "node:path";

import { getServerFunctionModuleId } from "../router/files.js";

interface AstNode {
  type: string;
  [key: string]: unknown;
}

const clientRuntime = "tesselane/router";

function asNode(value: unknown): AstNode | undefined {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as AstNode).type === "string"
    ? (value as AstNode)
    : undefined;
}

function nameOf(value: unknown): string | undefined {
  const node = asNode(value);

  if (node?.type === "Identifier") {
    return node.name as string;
  }

  if (node?.type === "Literal") {
    return String(node.value);
  }

  return undefined;
}

/**
 * The id of a server function: `<module id>#<export name>`.
 * `file` is the absolute path of the module, `srcDir` the project `src`.
 */
export function getServerFunctionId(
  srcDir: string,
  file: string,
  exportName: string
): string {
  return (
    getServerFunctionModuleId(
      relative(srcDir, file).split(sep).join("/")
    ) + `#${exportName}`
  );
}

export function isServerFunctionModuleId(id: string): boolean {
  return /\.fn\.[cm]?[jt]s$/.test(id.split("?")[0]);
}

function fail(file: string, detail: string): never {
  throw new Error(
    `TESSELANE: Invalid server function module ${file}\n${detail}\n` +
    "A *.fn.ts module may only contain " +
    "`export const name = defineServerFunction(...)` exports."
  );
}

/**
 * Replaces a server function module with client stubs. Every export must be
 * `export const name = defineServerFunction(...)`, so a helper, a secret, or
 * an implementation can never be exported to the browser by accident. The
 * original code (and everything it imports) is dropped from the client.
 *
 * `ast` is the parsed module after TypeScript was removed.
 */
export function createServerFunctionStubModule(
  ast: unknown,
  file: string,
  srcDir: string
): string {
  const program = asNode(ast);
  const body = program?.body;

  if (!Array.isArray(body)) {
    fail(file, "The module could not be analyzed.");
  }

  const directNames = new Set<string>();
  const namespaceNames = new Set<string>();

  for (const statement of body) {
    const node = asNode(statement);

    if (
      node?.type !== "ImportDeclaration" ||
      nameOf(node.source) !== "tesselane/server"
    ) {
      continue;
    }

    for (const specifier of node.specifiers as unknown[]) {
      const item = asNode(specifier);
      const local = nameOf(item?.local);

      if (!item || !local) continue;

      if (item.type === "ImportNamespaceSpecifier") {
        namespaceNames.add(local);
      } else if (
        item.type === "ImportSpecifier" &&
        nameOf(item.imported) === "defineServerFunction"
      ) {
        directNames.add(local);
      }
    }
  }

  const isDefinition = (init: unknown): boolean => {
    const call = asNode(init);

    if (call?.type !== "CallExpression") return false;

    const callee = asNode(call.callee);

    if (callee?.type === "Identifier") {
      return directNames.has(callee.name as string);
    }

    return (
      callee?.type === "MemberExpression" &&
      !callee.computed &&
      nameOf(callee.property) === "defineServerFunction" &&
      namespaceNames.has(nameOf(callee.object) ?? "")
    );
  };

  const names: string[] = [];

  for (const statement of body) {
    const node = asNode(statement);

    if (!node) continue;

    if (node.type === "ExportDefaultDeclaration") {
      fail(file, "`export default` is not allowed.");
    }

    if (node.type === "ExportAllDeclaration") {
      fail(file, "`export *` is not allowed.");
    }

    if (node.type !== "ExportNamedDeclaration") continue;

    const declaration = asNode(node.declaration);

    if (
      declaration?.type !== "VariableDeclaration" ||
      declaration.kind !== "const"
    ) {
      fail(
        file,
        "Exports must be `export const name = " +
          "defineServerFunction(...)`."
      );
    }

    for (const declarator of declaration.declarations as unknown[]) {
      const item = asNode(declarator);
      const name = nameOf(item?.id);

      if (
        !item ||
        asNode(item.id)?.type !== "Identifier" ||
        !name ||
        !isDefinition(item.init)
      ) {
        fail(
          file,
          `Export ${name ? `"${name}" ` : ""}must be initialized ` +
            "with defineServerFunction() from tesselane/server."
        );
      }

      names.push(name);
    }
  }

  return [
    `import { createServerFunctionStub } from ${JSON.stringify(
      clientRuntime
    )};`,
    ...names.map(
      (name) =>
        `export const ${name} = createServerFunctionStub(` +
        `${JSON.stringify(getServerFunctionId(srcDir, file, name))});`
    ),
    "",
  ].join("\n");
}
