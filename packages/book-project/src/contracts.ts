export const BOOK_PROJECT_SCHEMA_VERSION = 1 as const;
export const COVER_PANEL_IDS = ["front", "spine", "back", "insideFront", "insideBack"] as const;

export type CoverPanelId = typeof COVER_PANEL_IDS[number];
export type PublicationFormat = "pocket" | "a4";
export type CoverAssetMediaType = "image/png" | "image/jpeg" | "image/webp";

export interface BookAuthorV1 {
  readonly id: string;
  readonly name: string;
}

export interface BookProjectPathsV1 {
  readonly manuscriptRoot: string;
  readonly publication: string;
  readonly cover: string;
  readonly editorialRoot: string;
  readonly researchRoot: string;
  readonly releasesRoot: string;
}

export interface BookDescriptorV1 {
  readonly schemaVersion: typeof BOOK_PROJECT_SCHEMA_VERSION;
  readonly id: string;
  readonly title: string;
  readonly language: string;
  readonly authors: readonly BookAuthorV1[];
  readonly paths: BookProjectPathsV1;
}

export interface PublicationProfileV1 {
  readonly id: string;
  readonly format: PublicationFormat;
  readonly template: string;
  readonly output: string;
}

export interface PublicationManifestV1 {
  readonly schemaVersion: typeof BOOK_PROJECT_SCHEMA_VERSION;
  readonly chapterManifest: string;
  readonly defaultProfile: string;
  readonly profiles: readonly PublicationProfileV1[];
}

export interface CoverAssetV1 {
  readonly id: string;
  readonly path: string;
  readonly mediaType: CoverAssetMediaType;
}

export interface CoverPanelV1 {
  readonly markdown?: string;
  readonly assets?: readonly string[];
}

export interface CoverPanelsV1 {
  readonly front: CoverPanelV1;
  readonly spine: CoverPanelV1;
  readonly back: CoverPanelV1;
  readonly insideFront?: CoverPanelV1;
  readonly insideBack?: CoverPanelV1;
}

export interface CoverDescriptorV1 {
  readonly schemaVersion: typeof BOOK_PROJECT_SCHEMA_VERSION;
  readonly profile: string;
  readonly editorState?: string;
  readonly assets: readonly CoverAssetV1[];
  readonly panels: CoverPanelsV1;
}

export interface BookProjectContractsV1 {
  readonly book: BookDescriptorV1;
  readonly publication: PublicationManifestV1;
  readonly cover: CoverDescriptorV1;
}

export interface LoadedBookProjectV1 extends BookProjectContractsV1 {
  readonly root: string;
  readonly files: Readonly<{
    book: string;
    publication: string;
    cover: string;
  }>;
}
