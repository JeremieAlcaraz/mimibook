export {
  constrainNormalizedFrame,
  layoutCoverContent,
  moveNormalizedFrame,
  resizeNormalizedFrame,
  type ContentLayoutWarning,
  type LaidOutCoverElement,
  type PhysicalElementFrame,
} from "./domain/contentLayout";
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
  generateCoverPdf,
  CoverPdfGenerationError,
  type CoverPdfFontResources,
  type CoverPdfGenerationErrorCode,
  type GenerateCoverPdfOptions,
  type GeneratedCoverPdf,
  type GeneratedCoverPdfElement,
  type GeneratedCoverPdfResource,
} from "./export/generateCoverPdf";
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
  renderBackComposite,
  type BackCompositeManifest,
  type RenderBackCompositeInput,
  type RenderBackCompositeResult,
} from "./render/renderBackComposite";
export {
  createCoverRelease,
  type CoverReleaseInput,
  type CoverReleaseManifest,
} from "./release/coverRelease";
export {
  preflightCoverPdf,
  type CoverPreflightCategory,
  type CoverPreflightCheck,
  type CoverPreflightOptions,
  type CoverPreflightReport,
} from "./preflight/coverPreflight";
export {
  COVER_PROJECT_SCHEMA_VERSION,
  CoverProjectError,
  assessCoverProjectFreshness,
  createCoverProject,
  migrateCoverProjectToLatest,
  migrateCoverProjectV1ToV2,
  parseCoverProject,
  serializeCoverProject,
  validateCoverProject,
  type CoverProject,
  type CoverProjectContentV1,
  type CoverProjectV1,
  type CoverProjectV2,
  type LatestCoverProject,
  type CoverProjectArtifactChangeReason,
  type CoverProjectCoverVerificationReason,
  type CoverProjectErrorCode,
  type CoverProjectFreshness,
  type CoverProjectStaleReason,
  type CoverRegionId,
  type CreateCoverProjectInput,
} from "./project/coverProject";
export {
  COVER_PANEL_IDS,
  loadCoverWorkspace,
  loadDeclarativeCoverPanels,
  panelRegion,
  type CoverAssetReader,
  type CoverRegistryAsset,
  type CoverRegistryFingerprint,
  type CoverRegistryPanel,
  type CoverRegistryProfile,
  type DeclarativeCoverPanelId,
  type DeclarativeCoverRegistry,
  type LoadedCoverWorkspace,
  type LoadedDeclarativeCoverPanel,
} from "./project/coverRegistry";
export {
  DEFAULT_ELEMENT_FRAME,
  type CoverContent,
  type CoverElement,
  type CoverImageElement,
  type CoverTextElement,
  type EmbeddedCoverAsset,
  type ImageFit,
  type NormalizedFrame,
  type TextAlign,
} from "./project/coverElements";
export {
  getLayoutProfile,
  isbnBarcodeClearanceFrame,
  LULU_POCKETBOOK_PAPERBACK_PROFILE,
  LULU_POCKETBOOK_PAPERBACK_PROFILE_ID,
  type LayoutProfile,
  type LayoutProfileId,
} from "./domain/layoutProfile";
