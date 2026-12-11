import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type {
  ComponentType,
  ReactNode,
} from "react";

import {
  fetchTesselaneRouteData,
  matchRoute,
  TesselaneRouteDataError,
  setServerFunctionRedirectHandler,
} from "tesselane/router";
import {
  resolveTesselaneMetadata,
} from "tesselane/metadata";

import type {
  TesselaneRouteModule,
  TesselaneRouteModules,
  TesselaneSiteConfig,
} from "tesselane/integration";

import {
  getLocationSnapshot,
  handleTesselaneLinkClick,
  isServerRenderedPath,
  isSsrDocument,
  navigate,
  subscribeToNavigation,
} from "./navigation.js";

import { RouteParamsContext } from "./params.js";
import { TesselaneErrorBoundary } from "./error-boundary.js";
import {
  applyMetadataToDocument,
} from "./metadata.js";
import {
  TesselaneLoaderDataProvider,
} from "./loader-data.js";

import type {
  TesselaneInitialLoaderData,
} from "./loader-data.js";

export type TesselaneRouteLoader = () =>
  Promise<TesselaneRouteModule>;

export type TesselaneRouteLoaders = Record<
  string,
  TesselaneRouteLoader
>;

function RouteLoadFailure({
  error,
}: {
  error: Error;
}): never {
  throw error;
}

function isGeneratedPath(
  pathname: string
): boolean {
  const element = document.getElementById(
    "tesselane-static-paths"
  );

  if (!element) {
    return true;
  }

  try {
    const paths: unknown = JSON.parse(
      element.textContent ?? "[]"
    );

    return (
      Array.isArray(paths) &&
      paths.includes(pathname)
    );
  } catch {
    console.error(
      "TESSELANE: Invalid static route manifest"
    );

    return false;
  }
}

interface TesselaneRouteView {
  /** The location whose page is currently on screen. */
  location: string;
  data?: TesselaneInitialLoaderData;
  error?: Error;
}

const maxDataRedirects = 10;

function withoutHash(location: string): string {
  return location.split("#")[0];
}

function toPathname(location: string): string {
  return (
    location.split(/[?#]/)[0].replace(/\/+$/, "") || "/"
  );
}

function toError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error(String(error));
}

export function TesselaneRouter({
  modules,
  routeLoaders,
  site,
  initialLoaderData,
}: {
  modules: TesselaneRouteModules;
  routeLoaders?: TesselaneRouteLoaders;
  site?: TesselaneSiteConfig;
  initialLoaderData?: TesselaneInitialLoaderData;
}) {
  const [loadedModules, setLoadedModules] =
    useState<TesselaneRouteModules>(modules);

  const [loadErrors, setLoadErrors] = useState<
    Record<string, Error | undefined>
  >({});

  const liveLocation = useSyncExternalStore(
    subscribeToNavigation,
    getLocationSnapshot,
    getLocationSnapshot
  );

  // The page on screen. It follows the browser location immediately
  // for client-only routes, and only after the Loader data has
  // arrived for SSR routes, so the previous page stays visible while
  // the next one loads.
  const [view, setView] = useState<TesselaneRouteView>(
    () => ({
      location: getLocationSnapshot(),
      data: initialLoaderData,
    })
  );

  const location = view.location;
  const pathname = toPathname(location);

  const allowed =
    isGeneratedPath(pathname) ||
    isServerRenderedPath(pathname);

  const routeDefinitions = useMemo(() => {
    const definitions: TesselaneRouteModules = {
      ...loadedModules,
    };

    for (const file of Object.keys(
      routeLoaders ?? {}
    )) {
      definitions[file] ??= {
        default: null,
      };
    }

    return definitions;
  }, [loadedModules, routeLoaders]);

  const match = allowed
    ? matchRoute(routeDefinitions, pathname, {
        routeExtensions: [".tsx"],
      })
    : null;

  const routeFile = match?.file;
  const routeModule = routeFile
    ? loadedModules[routeFile]
    : undefined;
  const routeLoader = routeFile
    ? routeLoaders?.[routeFile]
    : undefined;
  const routeError = routeFile
    ? loadErrors[routeFile]
    : undefined;

  // A server function redirect navigates through this router, so SSR
  // targets keep the SPA data navigation and SSG targets stay SPA.
  useEffect(() => {
    setServerFunctionRedirectHandler((location) => {
      navigate(location);
    });

    return () => {
      setServerFunctionRedirectHandler(undefined);
    };
  }, []);

  // TESSELANE DOM links are plain anchors; the router navigates them.
  useEffect(() => {
    document.addEventListener("click", handleTesselaneLinkClick);
    return () => document.removeEventListener("click", handleTesselaneLinkClick);
  }, []);

  const viewRef = useRef(view);
  viewRef.current = view;
  const loadedModulesRef = useRef(loadedModules);
  loadedModulesRef.current = loadedModules;
  const redirectCount = useRef(0);

  // Reacts to browser location changes (links, back/forward).
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only the browser location triggers a transition; everything else is read through refs.
  useEffect(() => {
    const current = viewRef.current;

    if (
      withoutHash(current.location) ===
      withoutHash(liveLocation)
    ) {
      // Same document and query: at most the hash changed.
      if (current.location !== liveLocation) {
        setView({ ...current, location: liveLocation });
      }

      return;
    }

    const targetPath = toPathname(liveLocation);

    if (
      !isSsrDocument() ||
      !isServerRenderedPath(targetPath)
    ) {
      redirectCount.current = 0;
      setView({ location: liveLocation });
      return;
    }

    const fallbackToDocument = () => {
      window.location.replace(
        window.location.pathname +
          window.location.search +
          window.location.hash
      );
    };

    const target = matchRoute(
      Object.fromEntries(
        Object.keys({
          ...loadedModulesRef.current,
          ...routeLoaders,
        }).map((file) => [file, { default: null }])
      ),
      targetPath,
      { routeExtensions: [".tsx"] }
    );

    if (!target) {
      fallbackToDocument();
      return;
    }

    const controller = new AbortController();
    let active = true;
    const targetLoader = routeLoaders?.[target.file];
    const targetLoaded =
      loadedModulesRef.current[target.file];

    Promise.all([
      fetchTesselaneRouteData(
        new URL(liveLocation, window.location.href),
        { signal: controller.signal }
      ),
      targetLoaded
        ? Promise.resolve(targetLoaded)
        : targetLoader
          ? targetLoader()
          : Promise.reject(
              new Error(
                `TESSELANE: No route module for ${target.file}.`
              )
            ),
    ]).then(
      ([result, loadedModule]) => {
        if (!active) return;

        if (result.kind === "redirect") {
          redirectCount.current++;

          if (redirectCount.current > maxDataRedirects) {
            redirectCount.current = 0;
            setView({
              location: liveLocation,
              error: new Error(
                "TESSELANE: Too many Loader redirects."
              ),
            });
            return;
          }

          const next = new URL(
            result.location,
            window.location.href
          );

          if (next.href === window.location.href) {
            fallbackToDocument();
            return;
          }

          navigate(result.location, { replace: true });
          return;
        }

        if (
          result.kind === "not-found" ||
          result.route !== target.file
        ) {
          // The server disagrees with this client about the route
          // (for example after a deployment). Let the server answer.
          fallbackToDocument();
          return;
        }

        redirectCount.current = 0;
        setLoadedModules((modulesNow) =>
          modulesNow[target.file]
            ? modulesNow
            : { ...modulesNow, [target.file]: loadedModule }
        );
        setView({
          location: liveLocation,
          data: result.hasData
            ? { route: result.route, data: result.data }
            : undefined,
        });
      },
      (error: unknown) => {
        if (!active || controller.signal.aborted) return;

        if (
          error instanceof TesselaneRouteDataError &&
          error.reason === "protocol"
        ) {
          fallbackToDocument();
          return;
        }

        redirectCount.current = 0;
        setView({
          location: liveLocation,
          error: toError(error),
        });
      }
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [liveLocation]);

  useEffect(() => {
    if (
      !routeFile ||
      routeModule ||
      routeError ||
      !routeLoader
    ) {
      return;
    }

    let active = true;

    routeLoader().then(
      (loaded) => {
        if (!active) return;

        setLoadedModules((current) => ({
          ...current,
          [routeFile]: loaded,
        }));
      },
      (error: unknown) => {
        if (!active) return;

        setLoadErrors((current) => ({
          ...current,
          [routeFile]:
            error instanceof Error
              ? error
              : new Error(String(error)),
        }));
      }
    );

    return () => {
      active = false;
    };
  }, [
    routeError,
    routeFile,
    routeLoader,
    routeModule,
  ]);

  const RootLayout =
    loadedModules["./routes/__root.tsx"]
      ?.default as
      | ComponentType<{ children: ReactNode }>
      | undefined;

  const NotFoundPage =
    loadedModules["./routes/__not-found.tsx"]
      ?.default as
      | ComponentType
      | undefined;

  const ErrorPage =
    loadedModules["./routes/__error.tsx"]
      ?.default as
      | ComponentType<{ error: Error }>
      | undefined;

  const metadataModule = match
    ? routeModule
    : loadedModules["./routes/__not-found.tsx"];

  const metadata = metadataModule
    ? resolveTesselaneMetadata(
        site,
        metadataModule,
        {
          pathname,
          params: match?.params ?? {},
        }
      )
    : undefined;

  const metadataKey = metadata
    ? JSON.stringify(metadata)
    : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: Metadata changes are tracked by its stable serialized value.
  useEffect(() => {
    if (metadata) {
      applyMetadataToDocument(metadata);
    }
  }, [metadataKey]);

  const content = view.error
    ? createElement(RouteLoadFailure, {
        error: view.error,
      })
    : match
    ? routeError
      ? createElement(RouteLoadFailure, {
          error: routeError,
        })
      : routeModule
        ? createElement(
            routeModule.default as ComponentType
          )
        : null
    : NotFoundPage
      ? createElement(NotFoundPage)
      : createElement(
          "h1",
          null,
          "404 Not Found"
        );

  const protectedContent = createElement(
    TesselaneErrorBoundary,
    {
      key: pathname,
      resetKey: location,
      Fallback: ErrorPage,
      // biome-ignore lint/correctness/noChildrenProp: React's createElement typing requires the Error Boundary's children prop.
      children: content,
    }
  );

  const page = RootLayout
    ? createElement(
        RootLayout,
        null,
        protectedContent
      )
    : protectedContent;

  const pageWithData =
    view.data !== undefined &&
    routeFile === view.data.route
      ? createElement(
          TesselaneLoaderDataProvider,
          { data: view.data.data },
          page
        )
      : page;

  return createElement(
    RouteParamsContext.Provider,
    {
      value: match?.params ?? {},
    },
    pageWithData
  );
}
