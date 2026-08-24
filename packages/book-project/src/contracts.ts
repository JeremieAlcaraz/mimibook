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

export interface NormalizedCoverFrameV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type DeclarativeFontFamilyV1 = "lora" | "montserrat" | "kalam";
export type DeclarativeFontWeightV1 = 400 | 600 | 700;
export type DeclarativeFontStyleV1 = "normal" | "italic";
export type DeclarativeTextAlignV1 = "left" | "center" | "right" | "justify";

export interface DeclarativeTypographyV1 {
  readonly fontFamily: DeclarativeFontFamilyV1;
  readonly fontWeight: DeclarativeFontWeightV1;
  readonly fontStyle: DeclarativeFontStyleV1;
  readonly sizePoints: number;
  readonly lineHeight: number;
  readonly letterSpacingPoints: number;
  readonly color: string;
  readonly align: DeclarativeTextAlignV1;
}

interface DeclarativeBlockBaseV1 {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

interface DeclarativeFramedBlockV1 extends DeclarativeBlockBaseV1 {
  readonly frame: NormalizedCoverFrameV1;
}

export interface DeclarativeTextBlockV1 extends DeclarativeFramedBlockV1 {
  readonly type: "text";
  readonly typography: DeclarativeTypographyV1;
  readonly text: string;
}

export interface DeclarativeRichTextRunV1 {
  readonly text: string;
  readonly fontWeight?: DeclarativeFontWeightV1;
  readonly fontStyle?: DeclarativeFontStyleV1;
}

export interface DeclarativeRichTextBlockV1 extends DeclarativeFramedBlockV1 {
  readonly type: "richText";
  readonly typography: DeclarativeTypographyV1;
  readonly runs: readonly DeclarativeRichTextRunV1[];
}

export type DeclarativeReservedAreaV1 =
  | (DeclarativeFramedBlockV1 & Readonly<{ readonly type: "reservedArea" }>)
  | (DeclarativeBlockBaseV1 & Readonly<{
    readonly type: "reservedArea";
    readonly role: "printer-barcode";
    readonly preset: "isbn-barcode";
    readonly placement: "bottom-back";
  }>);

export interface DeclarativePanelBackgroundV1 {
  readonly id: string;
  readonly type: "image";
  readonly role: "background";
  readonly assetId: string;
  readonly reference: "trimBox" | "bleedBox";
  readonly focalPoint: Readonly<{ readonly x: number; readonly y: number }>;
  readonly fit: "contain" | "cover";
  readonly alt: string;
  readonly opacity: number;
}

export interface CoverCompositionV1 {
  readonly schemaVersion: typeof BOOK_PROJECT_SCHEMA_VERSION;
  readonly coordinateSpace: Readonly<{
    readonly reference: "trimBox";
    readonly origin: "top-left";
    readonly units: "normalized";
  }>;
  readonly background?: DeclarativePanelBackgroundV1;
  readonly blocks: readonly (DeclarativeTextBlockV1 | DeclarativeRichTextBlockV1 | DeclarativeReservedAreaV1)[];
}

export interface CoverPanelV1 {
  readonly markdown?: string;
  readonly composition?: string;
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
