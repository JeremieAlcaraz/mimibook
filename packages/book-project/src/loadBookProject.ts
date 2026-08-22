import { readFile, realpath } from "node:fs/promises";

import type { BookProjectContractsV1, LoadedBookProjectV1 } from "./contracts.js";
import { BookProjectError } from "./errors.js";
import { resolveBookPath } from "./resolveBookPath.js";
import {
  parseBookDescriptor,
  parseCoverDescriptor,
  parsePublicationManifest,
  validateBookProjectContracts,
} from "./validateBookProject.js";

export async function loadBookProject(bookRoot: string): Promise<LoadedBookProjectV1> {
  let root: string;
  try {
    root = await realpath(bookRoot);
  } catch (cause) {
    throw missingSource("Book root is missing or unreadable", bookRoot, cause);
  }
  const bookFile = await resolveBookPath(root, "book.yaml");
  const book = parseBookDescriptor(await readUtf8(bookFile), bookFile);
  const [publicationFile, coverFile] = await Promise.all([
    resolveBookPath(root, book.paths.publication),
    resolveBookPath(root, book.paths.cover),
  ]);
  const [publication, cover] = await Promise.all([
    readUtf8(publicationFile).then((source) => parsePublicationManifest(source, publicationFile)),
    readUtf8(coverFile).then((source) => parseCoverDescriptor(source, coverFile)),
  ]);
  const contracts = validateBookProjectContracts({ book, publication, cover });
  await validateDeclaredPaths(root, contracts);
  return {
    root,
    ...contracts,
    files: { book: bookFile, publication: publicationFile, cover: coverFile },
  };
}

async function readUtf8(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (cause) {
    throw missingSource("Required descriptor is missing or unreadable", path, cause);
  }
}

function missingSource(message: string, source: string, cause: unknown): BookProjectError {
  return new BookProjectError("MISSING_SOURCE", `${message}: ${source}`, {
    source,
    details: [cause instanceof Error ? cause.message : String(cause)],
    cause,
  });
}

async function validateDeclaredPaths(root: string, contracts: BookProjectContractsV1): Promise<void> {
  const paths = new Set<string>([
    contracts.book.paths.manuscriptRoot,
    contracts.book.paths.publication,
    contracts.book.paths.cover,
    contracts.book.paths.editorialRoot,
    contracts.book.paths.researchRoot,
    contracts.book.paths.releasesRoot,
    contracts.publication.chapterManifest,
    ...contracts.publication.profiles.flatMap(({ template, output }) => [template, output]),
    ...contracts.cover.assets.map(({ path }) => path),
    ...Object.values(contracts.cover.panels).flatMap((panel) => [
      ...(panel.markdown ? [panel.markdown] : []),
      ...(panel.composition ? [panel.composition] : []),
    ]),
    ...(contracts.cover.editorState ? [contracts.cover.editorState] : []),
  ]);
  await Promise.all([...paths].sort().map((path) => resolveBookPath(root, path)));
}
