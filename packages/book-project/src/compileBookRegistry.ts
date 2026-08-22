import { COVER_PANEL_IDS, type CoverPanelId, type CoverPanelV1 } from "./contracts.js";
import {
  BOOK_REGISTRY_SCHEMA_VERSION,
  type BookRegistryV1,
  type CompiledBookRegistry,
  type RegistryCoverAsset,
  type RegistryCoverPanel,
  type RegistryPublicationProfile,
  type RegistrySourceFile,
} from "./bookRegistry.js";
import { BookProjectError } from "./errors.js";
import { loadBookProject } from "./loadBookProject.js";
import { assertBookProjectRelativePath } from "./resolveBookPath.js";
import {
  decodeUtf8,
  readRegistrySource,
  sha256Hex,
  type ReadRegistrySource,
} from "./sourceFingerprint.js";
import { serializeStableJson } from "./stableJson.js";
import { validateBookRegistry } from "./validateBookRegistry.js";
import { parseCoverComposition } from "./validateBookProject.js";

export async function compileBookRegistry(bookRoot: string): Promise<CompiledBookRegistry> {
  const project = await loadBookProject(bookRoot);
  const sources = new SourceReader(project.root);
  await Promise.all([
    sources.read("book.yaml"),
    sources.read(project.book.paths.publication),
    sources.read(project.book.paths.cover),
  ]);

  const chapterManifestSource = await sources.read(project.publication.chapterManifest);
  const chapterPaths = parseChapterManifest(
    decodeUtf8(chapterManifestSource),
    project.publication.chapterManifest,
    project.book.paths.manuscriptRoot,
  );
  const chapters = await Promise.all(chapterPaths.map(async (path, order) => ({
    ...(await sources.read(path)).fingerprint,
    order,
  })));

  const profiles: RegistryPublicationProfile[] = await Promise.all(
    [...project.publication.profiles]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(async (profile) => ({
        id: profile.id,
        format: profile.format,
        template: (await sources.read(profile.template)).fingerprint,
        output: profile.output,
      })),
  );

  const assets: RegistryCoverAsset[] = await Promise.all(
    [...project.cover.assets]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(async (asset) => ({
        ...(await sources.read(asset.path)).fingerprint,
        id: asset.id,
        mediaType: asset.mediaType,
      })),
  );

  const panels: RegistryCoverPanel[] = [];
  for (const id of COVER_PANEL_IDS) {
    const panel = project.cover.panels[id];
    if (!panel) continue;
    panels.push(await compilePanel(id, panel, sources));
  }

  const sourceFiles = sources.fingerprints();
  const sourceFingerprint = {
    algorithm: "sha256" as const,
    sha256: sha256Hex(serializeStableJson(sourceFiles)),
  };
  const registry: BookRegistryV1 = {
    schemaVersion: BOOK_REGISTRY_SCHEMA_VERSION,
    sourceFingerprint,
    book: {
      id: project.book.id,
      title: project.book.title,
      language: project.book.language,
      authors: project.book.authors,
    },
    paths: {
      manuscriptRoot: project.book.paths.manuscriptRoot,
      editorialRoot: project.book.paths.editorialRoot,
      researchRoot: project.book.paths.researchRoot,
      releasesRoot: project.book.paths.releasesRoot,
    },
    publication: {
      chapterManifest: chapterManifestSource.fingerprint,
      chapters,
      defaultProfile: project.publication.defaultProfile,
      profiles,
    },
    cover: {
      profile: project.cover.profile,
      ...(project.cover.editorState ? { editorState: project.cover.editorState } : {}),
      assets,
      panels,
    },
    sources: sourceFiles,
  };
  validateBookRegistry(registry);
  const bytes = serializeStableJson(registry);
  return { registry, bytes, sha256: sha256Hex(bytes) };
}

async function compilePanel(
  id: CoverPanelId,
  panel: CoverPanelV1,
  sources: SourceReader,
): Promise<RegistryCoverPanel> {
  const markdown = panel.markdown ? await sources.read(panel.markdown) : null;
  const compositionPath = panel.composition;
  const compositionSource = compositionPath ? await sources.read(compositionPath) : null;
  const composition = compositionSource
    ? parseCoverComposition(decodeUtf8(compositionSource), compositionPath)
    : null;
  const panelAssets = panel.assets ?? [];
  if (composition?.background && !panelAssets.includes(composition.background.assetId)) {
    throw new BookProjectError(
      "UNKNOWN_REFERENCE",
      `${compositionPath} background references asset ${composition.background.assetId} outside panel ${id}`,
      { source: compositionPath!, details: [composition.background.assetId, id] },
    );
  }
  return {
    id,
    assets: panelAssets,
    ...(markdown ? {
      markdown: {
        ...markdown.fingerprint,
        content: decodeUtf8(markdown),
      },
    } : {}),
    ...(compositionSource && composition ? {
      composition: {
        ...compositionSource.fingerprint,
        content: composition,
      },
    } : {}),
  };
}

export function parseChapterManifest(source: string, sourceName: string, manuscriptRoot: string): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
    const path = rawLine.trim();
    if (path === "" || path.startsWith("#")) continue;
    try {
      assertBookProjectRelativePath(path, `${sourceName}:${index + 1}`);
    } catch (cause) {
      throw new BookProjectError("INVALID_MANIFEST", `Invalid chapter path at ${sourceName}:${index + 1}`, {
        source: sourceName,
        details: [path],
        cause,
      });
    }
    if (path !== manuscriptRoot && !path.startsWith(`${manuscriptRoot}/`)) {
      throw new BookProjectError(
        "INVALID_MANIFEST",
        `Chapter path must remain below manuscriptRoot at ${sourceName}:${index + 1}`,
        { source: sourceName, details: [path, manuscriptRoot] },
      );
    }
    if (seen.has(path)) {
      throw new BookProjectError("INVALID_MANIFEST", `Duplicate chapter path at ${sourceName}:${index + 1}`, {
        source: sourceName,
        details: [path],
      });
    }
    seen.add(path);
    paths.push(path);
  }
  if (paths.length === 0) {
    throw new BookProjectError("INVALID_MANIFEST", `${sourceName} must list at least one chapter`, {
      source: sourceName,
    });
  }
  return paths;
}

class SourceReader {
  readonly #bookRoot: string;
  readonly #pending = new Map<string, Promise<ReadRegistrySource>>();
  readonly #resolved = new Map<string, ReadRegistrySource>();

  constructor(bookRoot: string) {
    this.#bookRoot = bookRoot;
  }

  read(path: string): Promise<ReadRegistrySource> {
    const existing = this.#pending.get(path);
    if (existing) return existing;
    const pending = readRegistrySource(this.#bookRoot, path).then((source) => {
      this.#resolved.set(path, source);
      return source;
    });
    this.#pending.set(path, pending);
    return pending;
  }

  fingerprints(): RegistrySourceFile[] {
    if (this.#resolved.size !== this.#pending.size) {
      throw new TypeError("All source reads must complete before collecting fingerprints");
    }
    return [...this.#resolved.values()]
      .map(({ fingerprint }) => fingerprint)
      .sort((left, right) => left.path.localeCompare(right.path));
  }
}
