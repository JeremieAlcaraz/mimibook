import type { InteriorPdfFingerprint } from "../io/inspectInteriorPdf";
import {
  createCoverProject,
  migrateCoverProjectToLatest,
  parseCoverProject,
  type LatestCoverProject,
} from "./coverProject";
import type { CoverRegionId, EmbeddedCoverAsset } from "./coverElements";

export const COVER_PANEL_IDS = ["front", "spine", "back", "insideFront", "insideBack"] as const;
export type DeclarativeCoverPanelId = typeof COVER_PANEL_IDS[number];

export interface CoverRegistryFingerprint {
  readonly path: string;
  readonly algorithm: "sha256";
  readonly sha256: string;
  readonly byteSize: number;
}

export interface CoverRegistryPanel {
  readonly id: DeclarativeCoverPanelId;
  readonly assets: readonly string[];
  readonly markdown?: CoverRegistryFingerprint & { readonly content: string };
}

export interface CoverRegistryAsset extends CoverRegistryFingerprint {
  readonly id: string;
  readonly mediaType: EmbeddedCoverAsset["mediaType"];
}

export interface CoverRegistryProfile {
  readonly id: string;
  readonly format: "pocket" | "a4";
  readonly output: CoverRegistryFingerprint;
}

export interface DeclarativeCoverRegistry {
  readonly schemaVersion: 1;
  readonly book: Readonly<{ id: string; title: string }>;
  readonly publication: Readonly<{
    readonly defaultProfile: string;
    readonly profiles: readonly CoverRegistryProfile[];
  }>;
  readonly cover: Readonly<{
    readonly profile: string;
    readonly editorState?: CoverRegistryFingerprint;
    readonly assets: readonly CoverRegistryAsset[];
    readonly panels: readonly CoverRegistryPanel[];
  }>;
}

export interface LoadedDeclarativeCoverPanel {
  readonly id: DeclarativeCoverPanelId;
  readonly markdown?: Readonly<{ path: string; content: string; sha256: string }>;
  readonly assets: readonly CoverRegistryAsset[];
}

export interface CoverAssetReader {
  readBytes(path: string): Promise<Uint8Array>;
  readText?(path: string): Promise<string>;
}

export interface LoadedCoverWorkspace {
  /** Declarative source content and asset provenance, never editor state. */
  readonly panels: Readonly<Record<DeclarativeCoverPanelId, LoadedDeclarativeCoverPanel>>;
  /** Visual layout/content state is loaded separately when declared. */
  readonly editorState: LatestCoverProject | null;
  readonly assets: readonly EmbeddedCoverAsset[];
  readonly project: LatestCoverProject;
}

function fail(message: string): never {
  throw new TypeError(`Invalid declarative cover registry: ${message}`);
}

function panelId(value: string): DeclarativeCoverPanelId {
  if ((COVER_PANEL_IDS as readonly string[]).includes(value)) return value as DeclarativeCoverPanelId;
  return fail(`unsupported panel id ${value}`);
}

function fingerprint(value: CoverRegistryFingerprint, field: string): CoverRegistryFingerprint {
  if (value.algorithm !== "sha256" || !/^[a-f0-9]{64}$/.test(value.sha256) || value.byteSize < 1) {
    return fail(`${field} has an invalid SHA-256 fingerprint`);
  }
  if (!value.path || value.path.startsWith("/") || value.path.split("/").includes("..")) {
    return fail(`${field}.path must be a safe relative path`);
  }
  return value;
}

function asPanelMap(registry: DeclarativeCoverRegistry): Readonly<Record<DeclarativeCoverPanelId, LoadedDeclarativeCoverPanel>> {
  if (registry.schemaVersion !== 1) return fail(`unsupported schema version ${registry.schemaVersion}`);
  const knownAssets = new Map(registry.cover.assets.map((asset) => [asset.id, fingerprint(asset, `cover.assets.${asset.id}`)]));
  if (knownAssets.size !== registry.cover.assets.length) return fail("asset ids must be unique");
  const panels = {} as Record<DeclarativeCoverPanelId, LoadedDeclarativeCoverPanel>;
  for (const rawPanel of registry.cover.panels) {
    const id = panelId(rawPanel.id);
    if (panels[id]) return fail(`panel ${id} is declared more than once`);
    const assets = rawPanel.assets.map((assetId) => {
      const asset = knownAssets.get(assetId);
      if (!asset) return fail(`panel ${id} references unknown asset ${assetId}`);
      return registry.cover.assets.find((candidate) => candidate.id === assetId)!;
    });
    panels[id] = {
      id,
      assets,
      ...(rawPanel.markdown
        ? { markdown: { path: rawPanel.markdown.path, content: rawPanel.markdown.content, sha256: rawPanel.markdown.sha256 } }
        : {}),
    };
  }
  return panels;
}

export function loadDeclarativeCoverPanels(
  registry: DeclarativeCoverRegistry,
): Readonly<Record<DeclarativeCoverPanelId, LoadedDeclarativeCoverPanel>> {
  return asPanelMap(registry);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function sha256Hex(bytes: Uint8Array): Promise<string> {
  return crypto.subtle.digest("SHA-256", bytes as BufferSource).then((digest) =>
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
}

export async function loadCoverWorkspace(
  registry: DeclarativeCoverRegistry,
  reader: CoverAssetReader,
  interiorFingerprint: InteriorPdfFingerprint,
): Promise<LoadedCoverWorkspace> {
  const panels = loadDeclarativeCoverPanels(registry);
  const assets = await Promise.all(registry.cover.assets.map(async (declared) => {
    const bytes = await reader.readBytes(declared.path);
    const actualSha256 = await sha256Hex(bytes);
    if (actualSha256 !== declared.sha256) fail(`asset ${declared.id} does not match its registry SHA-256`);
    return {
      id: declared.id,
      fileName: declared.path.split("/").at(-1) ?? declared.path,
      mediaType: declared.mediaType,
      sha256: actualSha256,
      dataUrl: `data:${declared.mediaType};base64,${bytesToBase64(bytes)}`,
    } satisfies EmbeddedCoverAsset;
  }));

  const profile = registry.publication.profiles.find(({ id }) => id === registry.publication.defaultProfile);
  if (!profile) return fail(`default publication profile ${registry.publication.defaultProfile} is missing`);
  const interior = profile.output;
  const fingerprintedInterior: InteriorPdfFingerprint = {
    algorithm: "sha256",
    sha256: interiorFingerprint.sha256,
    byteSize: interiorFingerprint.byteSize,
    pageCount: interiorFingerprint.pageCount,
  };
  const editorState = registry.cover.editorState && reader.readText
    ? migrateCoverProjectToLatest(parseCoverProject(await reader.readText(registry.cover.editorState.path)))
    : null;
  const project = editorState ?? createCoverProject({
    projectId: `${registry.book.id}-cover`,
    profileId: "lulu-pocketbook-paperback",
    sourcePath: interior.path,
    fingerprint: fingerprintedInterior,
  });
  return { panels, editorState, assets, project: { ...project, assets } };
}

export function panelRegion(id: DeclarativeCoverPanelId): CoverRegionId | null {
  if (id === "back") return "backCover";
  if (id === "spine") return "spine";
  if (id === "front") return "frontCover";
  return null;
}
