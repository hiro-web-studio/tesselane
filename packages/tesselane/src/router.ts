export {
  matchRoute,
} from "./router/matcher.js";

export type {
  RouteMatch,
  RouteModules,
} from "./router/matcher.js";

export {
  TESSELANE_DATA_HEADER,
  TESSELANE_DATA_VERSION,
  TesselaneRouteDataError,
  fetchTesselaneRouteData,
  parseTesselaneRouteDataEnvelope,
} from "./router/data.js";

export type {
  FetchTesselaneRouteDataOptions,
  TesselaneRouteDataFailureReason,
  TesselaneRouteDataResult,
} from "./router/data.js";

export {
  TESSELANE_FUNCTION_HEADER,
  TESSELANE_FUNCTION_PATH,
  TESSELANE_FUNCTION_VERSION,
  TesselaneServerFunctionError,
  callServerFunction,
  createServerFunctionStub,
  setServerFunctionRedirectHandler,
} from "./router/functions.js";

export type {
  CallServerFunctionOptions,
  TesselaneServerFunctionErrorCode,
  TesselaneServerFunctionRedirectHandler,
} from "./router/functions.js";
