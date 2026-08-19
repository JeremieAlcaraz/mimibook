import { readFile, realpath } from "node:fs/promises";

import type { BookProjectContractsV1, LoadedBookProjectV1 } from "./contracts.js";
import { resolveBookPath } from "./resolveBookPath.js";
import {
  parseBookDescriptor,
  parseCoverDescriptor,
  parsePublicationManifest,
  validateBookProjectContracts,
} from "./validateBookProject.js";

export async function loadBookProject(bookRoot: string): Promise<LoadedBookProjectV1> {
  const root = await realpath(bookRoot);
  const bookFile = await resolveBookPath(root, "book.yaml");
  const book = parseBookDescriptor(await readFile(bookFile, "utf8"), bookFile);
  const [publicationFile, coverFile] = await Promise.all([
    resolveBookPath(root, book.paths.publication),
    resolveBookPath(root, book.paths.cover),
  ]);
  const [publication, cover] = await Promise.all([
    readFile(publicationFile, "utf8").then((source) => parsePublicationManifest(source, publicationFile)),
    readFile(coverFile, "utf8").then((source) => parseCoverDescriptor(source, coverFile)),
  ]);
  const contracts = validateBookProjectContracts({ book, publication, cover });
  await validateDeclaredPaths(root, contracts);
  return {
    root,
    ...contracts,
    files: { book: bookFile, publication: publicationFile, cover: coverFile },
  };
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
    ...Object.values(contracts.cover.panels).flatMap((panel) => panel.markdown ? [panel.markdown] : []),
    ...(contracts.cover.editorState ? [contracts.cover.editorState] : []),
  ]);
  await Promise.all([...paths].sort().map((path) => resolveBookPath(root, path)));
}
