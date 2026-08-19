export {
  BOOK_PROJECT_SCHEMA_VERSION,
  COVER_PANEL_IDS,
  type BookAuthorV1,
  type BookDescriptorV1,
  type BookProjectContractsV1,
  type BookProjectPathsV1,
  type CoverAssetMediaType,
  type CoverAssetV1,
  type CoverDescriptorV1,
  type CoverPanelId,
  type CoverPanelV1,
  type CoverPanelsV1,
  type LoadedBookProjectV1,
  type PublicationFormat,
  type PublicationManifestV1,
  type PublicationProfileV1,
} from "./contracts.js";
export { BookProjectError, type BookProjectErrorCode } from "./errors.js";
export { loadBookProject } from "./loadBookProject.js";
export {
  assertBookProjectRelativePath,
  isBookProjectRelativePath,
  resolveBookPath,
} from "./resolveBookPath.js";
export {
  parseBookDescriptor,
  parseCoverDescriptor,
  parsePublicationManifest,
  validateBookProjectContracts,
} from "./validateBookProject.js";
