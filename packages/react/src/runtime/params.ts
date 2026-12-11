import { createContext, useContext } from "react";

export type RouteParams = Record<string, string>;

export const RouteParamsContext =
  createContext<RouteParams>({});

export function useParams(): RouteParams {
  return useContext(RouteParamsContext);
}
