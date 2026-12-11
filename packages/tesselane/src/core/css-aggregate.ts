/** Compatibility entry: aggregated TESSELANE DOM utilities (see ./css/). */
export {
  aggregateClasses,
  colorVariable,
  compileTesselaneTemplate,
  createUtilityResolver,
  defaultUtilityResolver,
  emitTesselaneStyles,
  registerColorVariables,
  reservedUtilityClasses,
  styleSetId,
  variantMask,
} from "./css/index.js";
export type {
  CompiledTesselaneTemplate,
  CompileTesselaneOptions,
  EmittedTesselaneStyles,
  TesselaneDiagnostic,
  TesselaneLayoutSettings,
  ResolvedUtility,
  TesselaneStyleSet,
  TesselaneStyleSets,
  UtilityGroup,
  UtilityResolver,
} from "./css/index.js";
