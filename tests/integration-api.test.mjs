import test from "node:test";
import assert from "node:assert/strict";

import react from "@tesselane/react";

import {
  resolveIntegration,
} from "tesselane/integration";

test("React integration exposes the shared contract", () => {
  const integration = react();

  assert.equal(integration.name, "react");
  assert.equal(integration.packageName, "@tesselane/react");
  assert.deepEqual(integration.routeExtensions, [".tsx"]);
  assert.equal(
    integration.serverRuntimeEntry,
    "@tesselane/react/server"
  );
  assert.equal(
    typeof integration.createVitePlugins,
    "function"
  );
  assert.equal(
    typeof integration.generateRouteFile,
    "function"
  );
  assert.deepEqual(
    integration.generateRouteFile({
      routeName: "about",
      componentName: "About",
    }),
    {
      extension: ".tsx",
      content:
        `export default function About() {\n` +
        `  return (\n` +
        `    <>\n` +
        `      <h1>About</h1>\n` +
        `    </>\n` +
        `  );\n` +
        `}\n`,
    }
  );
  assert.equal(
    typeof integration.renderRouteToString,
    "function"
  );
  assert.equal(
    resolveIntegration([integration]),
    integration
  );
});

test("a UI integration is required", () => {
  assert.throws(
    () => resolveIntegration(undefined),
    /No UI integration is configured/
  );
});

test("only one UI integration is accepted", () => {
  const integration = react();

  assert.throws(
    () => resolveIntegration([
      integration,
      integration,
    ]),
    /Exactly one UI integration/
  );
});

test("invalid integrations are rejected", () => {
  assert.throws(
    () => resolveIntegration([{
      name: "broken",
    }]),
    /Invalid UI integration/
  );
});

test("reports the invalid integration field", () => {
  const integration = react();
  const invalidIntegrations = [
    [
      { ...integration, name: "" },
      /integrations\[0\]\.name.*non-empty string/,
    ],
    [
      { ...integration, packageName: null },
      /integrations\[0\]\.packageName.*non-empty string/,
    ],
    [
      { ...integration, routeExtensions: [] },
      /integrations\[0\]\.routeExtensions.*non-empty array/,
    ],
    [
      {
        ...integration,
        routeExtensions: [".tsx", ".tsx"],
      },
      /integrations\[0\]\.routeExtensions.*unique/,
    ],
    [
      {
        ...integration,
        serverRouteExtension: "server.ts",
      },
      /integrations\[0\]\.serverRouteExtension.*extension/,
    ],
    [
      { ...integration, specialRouteNames: null },
      /integrations\[0\]\.specialRouteNames.*array/,
    ],
    [
      {
        ...integration,
        specialRouteNames: ["__root", "__root"],
      },
      /integrations\[0\]\.specialRouteNames.*unique/,
    ],
    [
      { ...integration, createVitePlugins: null },
      /integrations\[0\]\.createVitePlugins.*function/,
    ],
    [
      { ...integration, generateRouteFile: true },
      /integrations\[0\]\.generateRouteFile.*function/,
    ],
    [
      { ...integration, serverRuntimeEntry: "" },
      /integrations\[0\]\.serverRuntimeEntry.*non-empty module id/,
    ],
    [
      { ...integration, renderRouteToString: null },
      /integrations\[0\]\.renderRouteToString.*function/,
    ],
  ];

  for (const [invalid, pattern] of invalidIntegrations) {
    assert.throws(
      () => resolveIntegration([invalid]),
      pattern
    );
  }
});
