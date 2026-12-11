import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cp,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  dirname,
  join,
} from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = dirname(
  dirname(fileURLToPath(import.meta.url))
);
const packageRoot = join(
  repositoryRoot,
  "packages",
  "tesselane"
);
const cli = join(
  packageRoot,
  "dist",
  "cli",
  "index.js"
);
const metadata = JSON.parse(
  await readFile(
    join(packageRoot, "package.json"),
    "utf8"
  )
);

function runCli(args, options = {}) {
  const result = spawnSync(
    process.execPath,
    [options.cli ?? cli, ...args],
    {
      cwd: options.cwd ?? repositoryRoot,
      encoding: "utf8",
    }
  );

  assert.equal(result.error, undefined);

  return result;
}

test("shows command guidance without arguments", () => {
  const result = runCli([]);

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /TESSELANE Framework/);
  assert.match(
    result.stdout,
    /tesselane <command> \[options\]/
  );
  assert.match(result.stdout, /add react/);
  assert.match(result.stdout, /generate routes/);
  assert.match(result.stdout, /existing dist\/ build/);
  assert.match(result.stdout, /Node\.js SSR server/);
  assert.match(result.stdout, /config, types, and dist\/ output/);
  assert.match(result.stdout, /--help/);
  assert.match(result.stdout, /--version/);
});

test("supports long and short help options", () => {
  const long = runCli(["--help"]);
  const short = runCli(["-h"]);

  assert.equal(long.status, 0);
  assert.equal(short.status, 0);
  assert.equal(long.stderr, "");
  assert.equal(short.stderr, "");
  assert.equal(short.stdout, long.stdout);
});

test("supports long and short version options", () => {
  for (const option of ["--version", "-v"]) {
    const result = runCli([option]);

    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(
      result.stdout,
      `${metadata.version}\n`
    );
  }
});

test("reads the version from an installed package copy", async (t) => {
  const root = await mkdtemp(
    join(tmpdir(), "tesselane-cli-package-")
  );
  const installedVersion = "9.8.7-test";

  t.after(() =>
    rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    })
  );

  await cp(
    join(packageRoot, "dist"),
    join(root, "dist"),
    { recursive: true }
  );
  await symlink(
    join(packageRoot, "node_modules"),
    join(root, "node_modules"),
    process.platform === "win32" ? "junction" : "dir"
  );
  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        ...metadata,
        version: installedVersion,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  const result = runCli(["--version"], {
    cli: join(root, "dist", "cli", "index.js"),
    cwd: root,
  });

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.equal(
    result.stdout,
    `${installedVersion}\n`
  );
});

test("reports an unknown command", () => {
  const result = runCli(["deploy"]);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(
    result.stderr,
    /Unknown command "deploy"/
  );
  assert.match(
    result.stderr,
    /tesselane --help/
  );
});

test("reports missing SSR output for start", () => {
  const result = runCli(["start"]);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(
    result.stderr,
    /SSR build output not found/
  );
  assert.match(
    result.stderr,
    /render = "server"/
  );
});

test("reports invalid top-level and command options", () => {
  const topLevel = runCli(["--unknown"]);
  const command = runCli(["build", "--unknown"]);
  const start = runCli(["start", "--unknown"]);
  const add = runCli([
    "add",
    "react",
    "--unknown",
  ]);
  const generate = runCli([
    "generate",
    "routes",
    "--unknown",
  ]);

  assert.equal(topLevel.status, 1);
  assert.equal(command.status, 1);
  assert.equal(start.status, 1);
  assert.equal(add.status, 1);
  assert.equal(generate.status, 1);
  assert.match(
    topLevel.stderr,
    /Unknown option "--unknown"/
  );
  assert.match(
    command.stderr,
    /Unknown option "--unknown" for command "build"/
  );
  assert.match(
    start.stderr,
    /Unknown option "--unknown" for command "start"/
  );
  assert.match(
    add.stderr,
    /Unknown option "--unknown" for command "add react"/
  );
  assert.match(
    generate.stderr,
    /Unknown option "--unknown" for command "generate routes"/
  );
});

test("reports invalid generate command usage", () => {
  const missingTarget = runCli(["generate"]);
  const unknownTarget = runCli([
    "generate",
    "pages",
  ]);
  const missingRoutes = runCli([
    "generate",
    "routes",
  ]);

  assert.equal(missingTarget.status, 1);
  assert.equal(unknownTarget.status, 1);
  assert.equal(missingRoutes.status, 1);
  assert.match(
    missingTarget.stderr,
    /Missing generator target/
  );
  assert.match(
    unknownTarget.stderr,
    /Unknown generator target "pages"/
  );
  assert.match(
    missingRoutes.stderr,
    /At least one route name is required/
  );
  assert.match(
    missingTarget.stderr,
    /tesselane generate routes <route\.\.\.>/
  );
  assert.match(
    missingRoutes.stderr,
    /tesselane generate routes <route\.\.\.>/
  );
});

test("reports invalid add command usage", () => {
  const missingIntegration = runCli(["add"]);
  const unknownIntegration = runCli(["add", "vue"]);

  assert.equal(missingIntegration.status, 1);
  assert.equal(unknownIntegration.status, 1);
  assert.match(
    missingIntegration.stderr,
    /Missing integration name/
  );
  assert.match(
    unknownIntegration.stderr,
    /Unknown integration "vue"/
  );

  for (const result of [
    missingIntegration,
    unknownIntegration,
  ]) {
    assert.match(
      result.stderr,
      /tesselane add react \[--from <tarball>\]/
    );
  }
});

test("prints config errors without an internal stack trace", async (t) => {
  const root = await mkdtemp(
    join(tmpdir(), "tesselane-cli-config-")
  );

  t.after(() =>
    rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    })
  );

  await writeFile(
    join(root, "tesselane.config.ts"),
    `export default { server: null };\n`,
    "utf8"
  );

  const result = runCli(["build"], {
    cwd: root,
  });

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(
    result.stderr,
    /TESSELANE: server must be an object/
  );
  assert.doesNotMatch(
    result.stderr,
    /at loadTesselaneConfig|Error: TESSELANE:/
  );
});
