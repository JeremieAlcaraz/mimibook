export {
  computeCoverGeometry,
  type CoverGeometry,
  type CoverGuides,
  type Measurement,
  type Rectangle,
  type Size,
  type SpineTextGeometry,
} from "./domain/coverGeometry";
export {
  inspectInteriorPdf,
  InteriorPdfInspectionError,
  type InteriorPdfFingerprint,
  type InteriorPdfInspection,
  type InteriorPdfInspectionErrorCode,
  type InteriorPdfMetadata,
  type InteriorPdfPageSize,
} from "./io/inspectInteriorPdf";
export {
  loadLuluCoverTemplateReference,
  parseLuluCoverTemplateReference,
  LuluCoverTemplateReferenceError,
  type LuluCoverTemplateProduct,
  type LuluCoverTemplateReference,
} from "./lulu/coverTemplateReference";
export {
  validateLuluCoverTemplate,
  type LuluCoverTemplateCheck,
  type LuluCoverTemplateCheckCategory,
  type LuluCoverTemplateValidationReport,
} from "./lulu/validateCoverTemplate";
export {
  getLayoutProfile,
  LULU_POCKETBOOK_PAPERBACK_PROFILE,
  LULU_POCKETBOOK_PAPERBACK_PROFILE_ID,
  type LayoutProfile,
  type LayoutProfileId,
} from "./domain/layoutProfile";
