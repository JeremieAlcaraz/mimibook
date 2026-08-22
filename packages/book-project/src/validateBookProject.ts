import { Ajv2020, type AnySchema, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import { parseDocument } from "yaml";

import bookSchema from "../schemas/book.schema.json" with { type: "json" };
import coverCompositionSchema from "../schemas/cover-composition.schema.json" with { type: "json" };
import coverSchema from "../schemas/cover.schema.json" with { type: "json" };
import publicationSchema from "../schemas/publication.schema.json" with { type: "json" };
import type {
  BookDescriptorV1,
  BookProjectContractsV1,
  CoverCompositionV1,
  CoverDescriptorV1,
  DeclarativePanelBackgroundV1,
  PublicationManifestV1,
} from "./contracts.js";
import { BookProjectError } from "./errors.js";
import { isBookProjectRelativePath } from "./resolveBookPath.js";

const ajv = new Ajv2020({
  allErrors: true,
  coerceTypes: false,
  removeAdditional: false,
  strict: true,
});
ajv.addFormat("book-project-relative-path", {
  type: "string",
  validate: isBookProjectRelativePath,
});

const validateBook = ajv.compile<BookDescriptorV1>(bookSchema as AnySchema);
const validatePublication = ajv.compile<PublicationManifestV1>(publicationSchema as AnySchema);
const validateCover = ajv.compile<CoverDescriptorV1>(coverSchema as AnySchema);
type LegacyPanelBackgroundV1 = Omit<DeclarativePanelBackgroundV1, "reference" | "focalPoint"> & {
  readonly bleed: boolean;
};
type CoverCompositionSourceV1 = Omit<CoverCompositionV1, "background"> & {
  readonly background?: DeclarativePanelBackgroundV1 | LegacyPanelBackgroundV1;
};
const validateCoverComposition = ajv.compile<CoverCompositionSourceV1>(coverCompositionSchema as AnySchema);

export function parseBookDescriptor(source: string, sourceName = "book.yaml"): BookDescriptorV1 {
  const book = parseAndValidate(source, sourceName, validateBook);
  assertUniqueIds(book.authors, "authors", sourceName);
  return book;
}

export function parsePublicationManifest(
  source: string,
  sourceName = "publication/publication.yaml",
): PublicationManifestV1 {
  const publication = parseAndValidate(source, sourceName, validatePublication);
  assertUniqueIds(publication.profiles, "publication profiles", sourceName);
  if (!publication.profiles.some(({ id }) => id === publication.defaultProfile)) {
    throw new BookProjectError(
      "UNKNOWN_REFERENCE",
      `${sourceName} defaultProfile references unknown profile ${publication.defaultProfile}`,
      { source: sourceName, details: [publication.defaultProfile] },
    );
  }
  return publication;
}

export function parseCoverComposition(
  source: string,
  sourceName = "cover/composition.yaml",
): CoverCompositionV1 {
  const parsed = parseAndValidate(source, sourceName, validateCoverComposition);
  const { background: sourceBackground, ...compositionBase } = parsed;
  const background = sourceBackground && "bleed" in sourceBackground
    ? migrateLegacyBackground(sourceBackground)
    : sourceBackground;
  const composition: CoverCompositionV1 = {
    ...compositionBase,
    ...(background ? { background } : {}),
  };
  const ids = [composition.background?.id, ...composition.blocks.map(({ id }) => id)].filter(
    (id): id is string => Boolean(id),
  );
  if (new Set(ids).size !== ids.length) {
    throw new BookProjectError("DUPLICATE_ID", `${sourceName} contains duplicate composition ids`, {
      source: sourceName,
      details: ids.filter((id, index) => ids.indexOf(id) !== index),
    });
  }
  for (const block of composition.blocks) {
    if (!("frame" in block)) continue;
    if (block.frame.x + block.frame.width > 1 + Number.EPSILON) {
      throw new BookProjectError("SCHEMA_VALIDATION", `${sourceName} block ${block.id} exceeds the trim width`, {
        source: sourceName,
        details: [block.id],
      });
    }
    if (block.frame.y + block.frame.height > 1 + Number.EPSILON) {
      throw new BookProjectError("SCHEMA_VALIDATION", `${sourceName} block ${block.id} exceeds the trim height`, {
        source: sourceName,
        details: [block.id],
      });
    }
  }
  return composition;
}

function migrateLegacyBackground(background: LegacyPanelBackgroundV1): DeclarativePanelBackgroundV1 {
  const { bleed, ...common } = background;
  return {
    ...common,
    reference: bleed ? "bleedBox" : "trimBox",
    focalPoint: { x: 0.5, y: 0.5 },
  };
}

export function parseCoverDescriptor(source: string, sourceName = "cover/cover.yaml"): CoverDescriptorV1 {
  const cover = parseAndValidate(source, sourceName, validateCover);
  assertUniqueIds(cover.assets, "cover assets", sourceName);
  const knownAssets = new Set(cover.assets.map(({ id }) => id));
  for (const [panelId, panel] of Object.entries(cover.panels)) {
    for (const assetId of panel.assets ?? []) {
      if (!knownAssets.has(assetId)) {
        throw new BookProjectError(
          "UNKNOWN_REFERENCE",
          `${sourceName} panel ${panelId} references unknown asset ${assetId}`,
          { source: sourceName, details: [panelId, assetId] },
        );
      }
    }
  }
  return cover;
}

export function validateBookProjectContracts(input: Readonly<{
  book: BookDescriptorV1;
  publication: PublicationManifestV1;
  cover: CoverDescriptorV1;
}>): BookProjectContractsV1 {
  assertValidObject(input.book, "book.yaml", validateBook);
  assertUniqueIds(input.book.authors, "authors", "book.yaml");
  assertValidObject(input.publication, input.book.paths.publication, validatePublication);
  assertUniqueIds(input.publication.profiles, "publication profiles", input.book.paths.publication);
  if (!input.publication.profiles.some(({ id }) => id === input.publication.defaultProfile)) {
    throw new BookProjectError(
      "UNKNOWN_REFERENCE",
      `Publication defaultProfile references unknown profile ${input.publication.defaultProfile}`,
      { source: input.book.paths.publication, details: [input.publication.defaultProfile] },
    );
  }
  assertValidObject(input.cover, input.book.paths.cover, validateCover);
  assertUniqueIds(input.cover.assets, "cover assets", input.book.paths.cover);
  const knownAssets = new Set(input.cover.assets.map(({ id }) => id));
  for (const [panelId, panel] of Object.entries(input.cover.panels)) {
    for (const assetId of panel.assets ?? []) {
      if (!knownAssets.has(assetId)) {
        throw new BookProjectError(
          "UNKNOWN_REFERENCE",
          `Cover panel ${panelId} references unknown asset ${assetId}`,
          { source: input.book.paths.cover, details: [panelId, assetId] },
        );
      }
    }
  }
  return { book: input.book, publication: input.publication, cover: input.cover };
}

function parseAndValidate<T>(source: string, sourceName: string, validate: ValidateFunction<T>): T {
  let value: unknown;
  try {
    const document = parseDocument(source, {
      prettyErrors: true,
      strict: true,
      stringKeys: true,
      uniqueKeys: true,
      version: "1.2",
    });
    const diagnostics = [...document.errors, ...document.warnings];
    if (diagnostics.length > 0) {
      throw new BookProjectError(
        "INVALID_YAML",
        `${sourceName} is not strict YAML 1.2`,
        { source: sourceName, details: diagnostics.map(({ message }) => message).sort() },
      );
    }
    value = document.toJS({ maxAliasCount: 0 });
  } catch (cause) {
    if (cause instanceof BookProjectError) throw cause;
    throw new BookProjectError("INVALID_YAML", `${sourceName} is not valid YAML 1.2`, {
      source: sourceName,
      details: [cause instanceof Error ? cause.message : String(cause)],
      cause,
    });
  }
  assertValidObject(value, sourceName, validate);
  return value;
}

function assertValidObject<T>(value: unknown, sourceName: string, validate: ValidateFunction<T>): asserts value is T {
  if (validate(value)) return;
  const details = stableAjvErrors(validate.errors ?? []);
  throw new BookProjectError("SCHEMA_VALIDATION", `${sourceName} does not match its versioned schema`, {
    source: sourceName,
    details,
  });
}

function stableAjvErrors(errors: readonly ErrorObject[]): string[] {
  return errors
    .map((error) => `${error.instancePath || "/"} ${error.message ?? error.keyword}`)
    .sort((left, right) => left.localeCompare(right));
}

function assertUniqueIds(
  values: readonly Readonly<{ id: string }>[],
  label: string,
  sourceName: string,
): void {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { id } of values) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  if (duplicates.size > 0) {
    const ids = [...duplicates].sort();
    throw new BookProjectError("DUPLICATE_ID", `${sourceName} contains duplicate ${label}`, {
      source: sourceName,
      details: ids,
    });
  }
}
