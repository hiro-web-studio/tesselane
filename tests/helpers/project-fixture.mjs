import {
  mkdir,
  readdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = dirname(
  dirname(
    dirname(fileURLToPath(import.meta.url))
  )
);

// The workspace root only holds the packages a project declares. Type
// packages and the bundler live in the workspace packages (pnpm does not
// hoist them), so a fixture gets the root entries plus those.
async function linkNodeModules(root) {
  const target = join(root, "node_modules");
  const type = process.platform === "win32" ? "junction" : "dir";

  await mkdir(target, { recursive: true });

  const sources = [
    join(repositoryRoot, "packages", "react", "node_modules"),
    join(repositoryRoot, "packages", "tesselane", "node_modules"),
    join(repositoryRoot, "node_modules"),
  ];
  const linked = new Set();

  for (const source of sources) {
    let entries;

    try {
      entries = await readdir(source);
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry === ".bin" || entry.startsWith(".")) continue;

      if (entry === "@types") {
        // Merge scopes so @types/node and @types/react both resolve.
        await mkdir(join(target, "@types"), { recursive: true });

        for (const name of await readdir(join(source, entry))) {
          if (linked.has(`@types/${name}`)) continue;
          linked.add(`@types/${name}`);
          await symlink(
            join(source, entry, name),
            join(target, "@types", name),
            type
          );
        }

        continue;
      }

      if (linked.has(entry)) continue;
      linked.add(entry);
      await symlink(join(source, entry), join(target, entry), type);
    }
  }
}

export async function createTesselaneProject(
  files = {},
  options = {}
) {
  const root = await mkdtemp(
    join(tmpdir(), "tesselane-project-")
  );

  await mkdir(join(root, "src", "routes"), {
    recursive: true,
  });

  await linkNodeModules(root);

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "tesselane-test-project",
        private: true,
        type: "module",
      },
      null,
      2
    ) + "\n"
  );

  if (options.config !== false) {
    await writeFile(
      join(root, "tesselane.config.ts"),
      options.config ??
        `import { defineTesselaneConfig } from "tesselane/config";\n` +
          `import react from "@tesselane/react";\n\n` +
          `export default defineTesselaneConfig({\n` +
          `  integrations: [react()],\n` +
          `});\n`
    );
  }

  for (const [relativePath, content] of Object.entries(files)) {
    const file = join(root, relativePath);

    await mkdir(dirname(file), {
      recursive: true,
    });

    await writeFile(file, content, "utf8");
  }

  return root;
}

export async function removeTesselaneProject(root) {
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}

export async function inProject(root, callback) {
  const previous = process.cwd();

  process.chdir(root);

  try {
    return await callback();
  } finally {
    process.chdir(previous);
  }
}
