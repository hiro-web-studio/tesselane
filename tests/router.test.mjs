import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { matchRoute } from "tesselane/router";
import { renderRouteToString } from "@tesselane/react/server";
import { useParams } from "@tesselane/react";

function StaticPage() {
  return createElement("h1", null, "Static");
}

function DynamicPage() {
  const params = useParams();

  return createElement(
    "h1",
    null,
    `Dynamic ${params.slug}`
  );
}

function NotFound() {
  return createElement("h1", null, "Not found");
}

const modules = {
  "./routes/__not-found.tsx": {
    default: NotFound,
  },
  "./routes/blog/[slug].tsx": {
    default: DynamicPage,
  },
  "./routes/blog/archive.tsx": {
    default: StaticPage,
  },
  "./routes/docs/index.tsx": {
    default: StaticPage,
  },
};

test("static routes win over dynamic routes", () => {
  const match = matchRoute(
    modules,
    "/blog/archive"
  );

  assert.equal(match?.component, StaticPage);
  assert.equal(
    match?.file,
    "./routes/blog/archive.tsx"
  );
  assert.deepEqual(match?.params, {});
});

test("nested index routes map to their directory", () => {
  const match = matchRoute(modules, "/docs");

  assert.equal(match?.component, StaticPage);
});

test("dynamic parameters are decoded once", () => {
  const result = renderRouteToString(
    modules,
    "/blog/hello%20world?draft=1#intro"
  );

  assert.equal(result.status, 200);
  assert.match(result.html, /Dynamic hello world/);
});

test("malformed percent encoding returns 404", () => {
  assert.equal(
    matchRoute(modules, "/blog/%E0%A4%A"),
    null
  );

  const result = renderRouteToString(
    modules,
    "/blog/%E0%A4%A"
  );

  assert.equal(result.status, 404);
  assert.match(result.html, /Not found/);
});

test("invalid and duplicate route parameters do not match", () => {
  const invalidModules = {
    "./routes/[broken.tsx": {
      default: DynamicPage,
    },
    "./routes/[id]/[id].tsx": {
      default: DynamicPage,
    },
  };

  assert.equal(
    matchRoute(invalidModules, "/anything"),
    null
  );
  assert.equal(
    matchRoute(invalidModules, "/one/two"),
    null
  );
});
