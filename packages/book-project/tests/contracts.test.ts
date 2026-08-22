import { mkdtemp, mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  BOOK_PROJECT_SCHEMA_VERSION,
  BookProjectError,
  COVER_PANEL_IDS,
  isBookProjectRelativePath,
  loadBookProject,
  parseBookDescriptor,
  parseCoverComposition,
  parseCoverDescriptor,
  parsePublicationManifest,
  resolveBookPath,
  validateBookProjectContracts,
} from "../src/index.js";

const fixtures = fileURLToPath(new URL("fixtures/", import.meta.url));

async function fixture(relativePath: string): Promise<string> {
  return readFile(join(fixtures, relativePath), "utf8");
}

describe("versioned declarative contracts", () => {
  it("loads the minimal project while allowing both inside panels to be absent", async () => {
    const loaded = await loadBookProject(join(fixtures, "valid/minimal"));

    expect(loaded.book.schemaVersion).toBe(BOOK_PROJECT_SCHEMA_VERSION);
    expect(loaded.book.id).toBe("minimal-book");
    expect(loaded.cover.panels.insideFront).toBeUndefined();
    expect(loaded.cover.panels.insideBack).toBeUndefined();
    expect(loaded.publication.profiles.map(({ id }) => id)).toEqual(["reader-pocket"]);
  });

  it("loads all five semantic cover panels and multiple publication profiles", async () => {
    const loaded = await loadBookProject(join(fixtures, "valid/five-faces"));

    expect(COVER_PANEL_IDS).toEqual(["front", "spine", "back", "insideFront", "insideBack"]);
    expect(Object.keys(loaded.cover.panels)).toEqual(COVER_PANEL_IDS);
    expect(loaded.cover.panels.front.assets).toEqual(["portrait"]);
    expect(loaded.publication.profiles.map(({ format }) => format)).toEqual(["pocket", "a4"]);
  });

  it("validates semantic compositions with a bleed background and bounded blocks", () => {
    const source = `
schemaVersion: 1
coordinateSpace: { reference: trimBox, origin: top-left, units: normalized }
background:
  id: back-background
  type: image
  role: background
  assetId: back-background
  reference: bleedBox
  focalPoint: { x: 0.5, y: 0.5 }
  fit: cover
  alt: Fond
  opacity: 1
blocks:
  - id: hook
    type: text
    name: Accroche
    role: hook
    frame: { x: 0.2, y: 0.1, width: 0.6, height: 0.1 }
    typography:
      fontFamily: lora
      fontWeight: 400
      fontStyle: italic
      sizePoints: 10
      lineHeight: 1.2
      letterSpacingPoints: 0
      color: "#263d5a"
      align: center
    text: Accroche
  - id: barcode
    type: reservedArea
    name: Code-barres
    role: printer-barcode
    preset: isbn-barcode
    placement: bottom-center
`;
    const composition = parseCoverComposition(source, "cover/back.yaml");
    expect(composition.background).toMatchObject({
      assetId: "back-background",
      reference: "bleedBox",
      focalPoint: { x: 0.5, y: 0.5 },
    });
    expect(composition.blocks.map(({ role }) => role)).toEqual(["hook", "printer-barcode"]);
    expect(composition.blocks[1]).toMatchObject({ preset: "isbn-barcode", placement: "bottom-center" });
    const legacy = source
      .replace("  reference: bleedBox\n  focalPoint: { x: 0.5, y: 0.5 }\n", "  bleed: true\n");
    expect(parseCoverComposition(legacy, "cover/legacy-back.yaml").background).toEqual(composition.background);
    expect(() => parseCoverComposition(source.replace("x: 0.5, y: 0.5", "x: 1.2, y: 0.5"), "cover/back.yaml"))
      .toThrowError(expect.objectContaining({ code: "SCHEMA_VALIDATION" }));
    expect(() => parseCoverComposition(source.replace("width: 0.6", "width: 0.9"), "cover/back.yaml"))
      .toThrowError(expect.objectContaining({ code: "SCHEMA_VALIDATION" }));
    expect(() => parseCoverComposition(source.replace("role: printer-barcode", "role: decorative-reserve"), "cover/back.yaml"))
      .toThrowError(expect.objectContaining({ code: "SCHEMA_VALIDATION" }));
    expect(() => parseCoverComposition(source.replace("    preset: isbn-barcode", "    frame: { x: 0.3, y: 0.8, width: 0.4, height: 0.1 }\n    preset: isbn-barcode"), "cover/back.yaml"))
      .toThrowError(expect.objectContaining({ code: "SCHEMA_VALIDATION" }));
  });

  it("rejects unknown fields at root and nested levels", async () => {
    const unknownRoot = await fixture("invalid/book-unknown-field.yaml");
    await expectBookError(
      () => parseBookDescriptor(unknownRoot),
      "SCHEMA_VALIDATION",
    );
    const nested = await fixture("valid/minimal/cover/cover.yaml");
    await expectBookError(
      () => parseCoverDescriptor(nested.replace("front: {}", "front: { unexpected: true }")),
      "SCHEMA_VALIDATION",
    );
  });

  it("rejects unsupported schema versions and duplicate YAML keys", async () => {
    const valid = await fixture("valid/minimal/book.yaml");
    await expectBookError(
      () => parseBookDescriptor(valid.replace("schemaVersion: 1", "schemaVersion: 2")),
      "SCHEMA_VALIDATION",
    );
    const duplicateKey = await fixture("invalid/book-duplicate-key.yaml");
    await expectBookError(
      () => parseBookDescriptor(duplicateKey),
      "INVALID_YAML",
    );
  });

  it("rejects aliases so contracts remain explicit and bounded", async () => {
    const aliased = `
schemaVersion: 1
id: alias-book
title: Alias Book
language: en
authors:
  - &author
    id: author
    name: Author
  - *author
paths:
  manuscriptRoot: manuscript
  publication: publication/publication.yaml
  cover: cover/cover.yaml
  editorialRoot: editorial
  researchRoot: research
  releasesRoot: releases
`;
    await expectBookError(() => parseBookDescriptor(aliased), "INVALID_YAML");
  });

  it("rejects duplicate semantic ids and unknown references", async () => {
    const duplicateProfile = await fixture("invalid/publication-duplicate-id.yaml");
    const unknownAsset = await fixture("invalid/cover-unknown-asset.yaml");
    await expectBookError(
      () => parsePublicationManifest(duplicateProfile),
      "DUPLICATE_ID",
    );
    await expectBookError(
      () => parseCoverDescriptor(unknownAsset),
      "UNKNOWN_REFERENCE",
    );
    const unknownProfile = duplicateProfile.replace("defaultProfile: reader", "defaultProfile: missing").replace(
      /  - id: reader[\s\S]*$/,
      "  - id: reader\n    format: pocket\n    template: publication/reader.typ\n    output: releases/reader.pdf\n",
    );
    await expectBookError(() => parsePublicationManifest(unknownProfile), "UNKNOWN_REFERENCE");
    const duplicateAssets = `
schemaVersion: 1
profile: lulu-pocketbook-paperback
assets:
  - id: portrait
    path: cover/portrait.png
    mediaType: image/png
  - id: portrait
    path: cover/portrait-alt.jpg
    mediaType: image/jpeg
panels:
  front: {}
  spine: {}
  back: {}
`;
    await expectBookError(() => parseCoverDescriptor(duplicateAssets), "DUPLICATE_ID");
    const duplicateAuthor = (await fixture("valid/minimal/book.yaml")).replace(
      "paths:",
      "  - id: example-author\n    name: Duplicate Author\npaths:",
    );
    await expectBookError(() => parseBookDescriptor(duplicateAuthor), "DUPLICATE_ID");
  });

  it("validates cross-contract references without mutating caller data", async () => {
    const loaded = await loadBookProject(join(fixtures, "valid/five-faces"));
    const input = {
      book: structuredClone(loaded.book),
      publication: structuredClone(loaded.publication),
      cover: structuredClone(loaded.cover),
    };
    const before = JSON.stringify(input);
    const validated = validateBookProjectContracts(input);

    expect(validated.book).toBe(input.book);
    expect(validated.publication).toBe(input.publication);
    expect(validated.cover).toBe(input.cover);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe("book-root path isolation", () => {
  it.each([
    ["manuscript/chapters/01.md", true],
    ["cover/inside-front.md", true],
    ["/private/book.md", false],
    ["C:/books/book.md", false],
    ["C:\\books\\book.md", false],
    ["../another-book/book.yaml", false],
    ["cover/../../another-book", false],
    ["cover\\front.md", false],
    ["cover//front.md", false],
    ["./cover/front.md", false],
    ["file:cover/front.md", false],
  ])("validates project path %s", (path, expected) => {
    expect(isBookProjectRelativePath(path)).toBe(expected);
  });

  it("rejects absolute and escaping paths through the schemas", async () => {
    const absolutePath = await fixture("invalid/book-absolute-path.yaml");
    const escapePath = await fixture("invalid/book-escape-path.yaml");
    await expectBookError(
      () => parseBookDescriptor(absolutePath),
      "SCHEMA_VALIDATION",
    );
    await expectBookError(
      () => parseBookDescriptor(escapePath),
      "SCHEMA_VALIDATION",
    );
  });

  it("resolves paths below an explicit book root", async () => {
    const root = await mkdtemp(join(tmpdir(), "book-project-root-"));
    await mkdir(join(root, "cover"));
    const resolved = await resolveBookPath(root, "cover/future/output.pdf");

    expect(resolved).toBe(join(await realpath(resolve(root)), "cover/future/output.pdf"));
  });

  it("rejects an existing symlink and a future output below it when it escapes", async () => {
    const parent = await mkdtemp(join(tmpdir(), "book-project-symlink-"));
    const root = join(parent, "book");
    const outside = join(parent, "outside");
    await Promise.all([mkdir(root), mkdir(outside)]);
    await writeFile(join(outside, "secret.md"), "outside");
    await symlink(outside, join(root, "escaped"), "dir");

    await expectBookError(() => resolveBookPath(root, "escaped/secret.md"), "PATH_ESCAPE");
    await expectBookError(() => resolveBookPath(root, "escaped/future/output.pdf"), "PATH_ESCAPE");
  });

  it("keeps two book roots independent even for identical relative paths", async () => {
    const parent = await mkdtemp(join(tmpdir(), "book-project-isolation-"));
    const first = join(parent, "first-book");
    const second = join(parent, "second-book");
    await Promise.all([mkdir(first), mkdir(second)]);

    const [firstPath, secondPath] = await Promise.all([
      resolveBookPath(first, "build/reader.pdf"),
      resolveBookPath(second, "build/reader.pdf"),
    ]);
    expect(firstPath).not.toBe(secondPath);
    expect(dirname(firstPath)).not.toBe(dirname(secondPath));
  });
});

async function expectBookError(
  action: () => unknown | Promise<unknown>,
  code: BookProjectError["code"],
): Promise<void> {
  try {
    await action();
    throw new Error(`Expected BookProjectError ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(BookProjectError);
    expect(error).toMatchObject({ code });
  }
}
