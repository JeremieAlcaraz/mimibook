import type {
  BookAuthorV1,
  CoverAssetMediaType,
  CoverCompositionV1,
  CoverPanelId,
  PublicationFormat,
} from "./contracts.js";

export const BOOK_REGISTRY_SCHEMA_VERSION = 1 as const;

export interface RegistryFingerprint {
  readonly algorithm: "sha256";
  readonly sha256: string;
}

export interface RegistrySourceFile extends RegistryFingerprint {
  readonly path: string;
  readonly byteSize: number;
}

export interface RegistryChapter extends RegistrySourceFile {
  readonly order: number;
}

export interface RegistryPublicationProfile {
  readonly id: string;
  readonly format: PublicationFormat;
  readonly template: RegistrySourceFile;
  readonly output: string;
}

export interface RegistryCoverAsset extends RegistrySourceFile {
  readonly id: string;
  readonly mediaType: CoverAssetMediaType;
}

export interface RegistryCoverMarkdown extends RegistrySourceFile {
  readonly content: string;
}

export interface RegistryCoverComposition extends RegistrySourceFile {
  readonly content: CoverCompositionV1;
}

export interface RegistryCoverPanel {
  readonly id: CoverPanelId;
  readonly assets: readonly string[];
  readonly markdown?: RegistryCoverMarkdown;
  readonly composition?: RegistryCoverComposition;
}

export interface BookRegistryV1 {
  readonly schemaVersion: typeof BOOK_REGISTRY_SCHEMA_VERSION;
  readonly sourceFingerprint: RegistryFingerprint;
  readonly book: Readonly<{
    id: string;
    title: string;
    language: string;
    authors: readonly BookAuthorV1[];
  }>;
  readonly paths: Readonly<{
    manuscriptRoot: string;
    editorialRoot: string;
    researchRoot: string;
    releasesRoot: string;
  }>;
  readonly publication: Readonly<{
    chapterManifest: RegistrySourceFile;
    chapters: readonly RegistryChapter[];
    defaultProfile: string;
    profiles: readonly RegistryPublicationProfile[];
  }>;
  readonly cover: Readonly<{
    profile: string;
    editorState?: string;
    assets: readonly RegistryCoverAsset[];
    panels: readonly RegistryCoverPanel[];
  }>;
  readonly sources: readonly RegistrySourceFile[];
}

export interface CompiledBookRegistry {
  readonly registry: BookRegistryV1;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

export interface WrittenBookRegistry extends CompiledBookRegistry {
  readonly outputPath: string;
}
