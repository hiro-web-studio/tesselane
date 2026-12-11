#!/usr/bin/env node

import { startDevServer } from "../core/vite.js";
import { startPreviewServer } from "../core/preview.js";
import { startProductionServer } from "../core/start.js";
import { checkProject } from "../core/project-check.js";
import { buildStaticSite } from "../build/index.js";
import { addReactIntegration } from "./add-react.js";
import { generateRoutes } from "./generate-routes.js";
import {
  getFrameworkPackageMetadata,
} from "../core/package-identity.js";

const help = `TESSELANE Framework

Usage:
  tesselane <command> [options]

Commands:
  dev                         Start the Vite development server
  build                       Generate the static site in dist/
  preview                     Serve an existing dist/ build
  start                       Start a built Node.js SSR server
  check                       Check config, types, and dist/ output
  add react [--from <tarball>] Install and configure React Integration
  generate routes <route...>  Generate static route files

Options:
  -h, --help                  Show this help
  -v, --version               Show the installed version`;

function printError(message: string): void {
  console.error(
    `${message}\nRun "tesselane --help" for usage.`
  );
  process.exitCode = 1;
}

function commandUsageError(
  message: string,
  usage: string
): Error {
  return new Error(
    `TESSELANE: ${message}\nUsage: ${usage}`
  );
}

function rejectUnexpectedArguments(
  command: string,
  args: string[]
): boolean {
  const argument = args[0];

  if (!argument) {
    return false;
  }

  if (argument.startsWith("-")) {
    printError(
      `TESSELANE: Unknown option "${argument}" ` +
      `for command "${command}".`
    );
  } else {
    printError(
      `TESSELANE: Unexpected argument "${argument}" ` +
      `for command "${command}".`
    );
  }

  return true;
}

// ---------------------------------------------
// TESSELANE CLI
// ---------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command) {
    console.log(help);
    return;
  }

  switch (command) {
    case "--help":
    case "-h":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        console.log(help);
      }
      break;

    case "--version":
    case "-v":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        console.log(
          getFrameworkPackageMetadata().version
        );
      }
      break;

    // 開発サーバー
    case "dev":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        await startDevServer();
      }
      break;

    // SSG・本番ビルド
    case "build":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        // The first Vite instance is a server used to render static pages.
        // Establish the CLI default before either Vite or React is loaded by the project.
        process.env.NODE_ENV ??= "production";
        await buildStaticSite();
      }
      break;

    // 本番プレビュー
    case "preview":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        await startPreviewServer();
      }
      break;

    // Node.js本番SSRサーバー
    case "start":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        process.env.NODE_ENV ??= "production";
        await startProductionServer();
      }
      break;

    // 本番ビルドの品質チェック
    case "check":
      if (!rejectUnexpectedArguments(command, args.slice(1))) {
        await checkProject();
      }
      break;

    case "add": {
      const integration = args[1];

      if (integration?.startsWith("-")) {
        rejectUnexpectedArguments("add", [integration]);
        break;
      }

      if (integration !== "react") {
        const message = integration
          ? `Unknown integration "${integration}". ` +
            `Only "react" is supported.`
          : "Missing integration name for \"tesselane add\".";

        throw commandUsageError(
          message,
          "tesselane add react [--from <tarball>]"
        );
      }

      const addArgs = args.slice(2);
      const fromIndex = addArgs.indexOf("--from");

      if (
        addArgs.length > 0 &&
        fromIndex !== 0
      ) {
        rejectUnexpectedArguments(
          "add react",
          addArgs
        );
        break;
      }

      const from = fromIndex === -1
        ? undefined
        : addArgs[1];

      if (fromIndex !== -1 && !from) {
        throw new Error(
          "TESSELANE: --from requires a local tarball path."
        );
      }

      if (
        fromIndex !== -1 &&
        addArgs.length > 2
      ) {
        rejectUnexpectedArguments(
          "add react",
          addArgs.slice(2)
        );
        break;
      }

      await addReactIntegration({ from });
      break;
    }

    case "generate": {
      const target = args[1];

      if (target?.startsWith("-")) {
        rejectUnexpectedArguments("generate", [target]);
        break;
      }

      if (target !== "routes") {
        const message = target
          ? `Unknown generator target "${target}". ` +
            `Only "routes" is supported.`
          : "Missing generator target for \"tesselane generate\".";

        throw commandUsageError(
          message,
          "tesselane generate routes <route...>"
        );
      }

      const routeNames = args.slice(2);

      if (routeNames.length === 0) {
        throw commandUsageError(
          "At least one route name is required.",
          "tesselane generate routes <route...>"
        );
      }

      const option = routeNames.find(
        (routeName) => routeName.startsWith("-")
      );

      if (option) {
        rejectUnexpectedArguments(
          "generate routes",
          [option]
        );
        break;
      }

      await generateRoutes(routeNames);
      break;
    }

    // コマンド案内
    default: {
      const kind = command.startsWith("-")
        ? "option"
        : "command";

      printError(
        `TESSELANE: Unknown ${kind} "${command}".`
      );
    }
  }
}

main().catch((error) => {
  console.error(
    error instanceof Error
      ? error.message
      : String(error)
  );
  process.exitCode = 1;
});
