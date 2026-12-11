import {
  createContext,
  createElement,
  useContext,
} from "react";

import type {
  Context,
  ReactNode,
} from "react";

const missingLoaderData = Symbol.for(
  "tesselane.react.missing-loader-data"
);

const loaderDataContextKey = Symbol.for(
  "tesselane.react.loader-data-context"
);

const contextRegistry = globalThis as typeof globalThis & {
  [loaderDataContextKey]?: Context<unknown>;
};

const registeredLoaderDataContext =
  contextRegistry[loaderDataContextKey];

const LoaderDataContext =
  registeredLoaderDataContext ??
  createContext<unknown>(missingLoaderData);

if (!registeredLoaderDataContext) {
  contextRegistry[loaderDataContextKey] =
    LoaderDataContext;
}

export interface TesselaneInitialLoaderData {
  route: string;
  data: unknown;
}

export type LoaderData<TLoaderOrData> =
  TLoaderOrData extends (
    ...args: never[]
  ) => infer TResult
    ? Awaited<TResult>
    : TLoaderOrData;

export function TesselaneLoaderDataProvider({
  data,
  children,
}: {
  data: unknown;
  children?: ReactNode;
}) {
  return createElement(
    LoaderDataContext.Provider,
    { value: data },
    children
  );
}

export function useLoaderData<
  TLoaderOrData = unknown,
>(): LoaderData<TLoaderOrData> {
  const data = useContext(LoaderDataContext);

  if (data === missingLoaderData) {
    throw new Error(
      "TESSELANE: useLoaderData() requires a server Loader " +
      "on the current SSR route or static document."
    );
  }

  return data as LoaderData<TLoaderOrData>;
}
