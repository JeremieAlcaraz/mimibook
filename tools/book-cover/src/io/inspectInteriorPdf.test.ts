import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { EncryptedPDFError, PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InteriorPdfInspectionError, inspectInteriorPdf } from "./inspectInteriorPdf";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "book-cover-inspection-"));
  temporaryDirectories.push(directory);
  return directory;
}

interface FixtureOptions {
  sizes?: Array<[number, number]>;
  title?: string;
  author?: string;
  rotateFirstPage?: number;
  metadataDate?: string;
  pageText?: string;
}

async function pdfFixture({
  sizes = [[306, 495]],
  title,
  author,
  rotateFirstPage,
  metadataDate = "2026-08-17T00:00:00.000Z",
  pageText,
}: FixtureOptions = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const pages = sizes.map(([width, height]) => pdf.addPage([width, height]));
  if (pageText !== undefined) {
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    pages[0]!.drawText(pageText, { x: 24, y: 24, size: 12, font });
  }
  if (rotateFirstPage !== undefined) pdf.getPage(0).setRotation(degrees(rotateFirstPage));
  if (title !== undefined) pdf.setTitle(title, { showInWindowTitleBar: false });
  if (author !== undefined) pdf.setAuthor(author);
  pdf.setCreationDate(new Date(metadataDate));
  pdf.setModificationDate(new Date(metadataDate));
  return pdf.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

async function writeFixture(directory: string, name: string, bytes: Uint8Array): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, bytes);
  return path;
}

async function expectInspectionError(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
    throw new Error("Expected inspection to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(InteriorPdfInspectionError);
    expect((error as InteriorPdfInspectionError).code).toBe(code);
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("inspectInteriorPdf", () => {
  const currentInteriorPath = resolve(process.cwd(), "../pdf-review/public/book.pdf");
  const currentInteriorTest = existsSync(currentInteriorPath) ? it : it.skip;

  currentInteriorTest("smoke-checks the current interior without freezing its page count", async () => {
    const result = await inspectInteriorPdf(currentInteriorPath);

    expect(result.fingerprint.pageCount).toBeGreaterThan(0);
    expect(result.fingerprint.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.uniformPageSize).toBe(true);
    expect(result.pages[0]!.widthMillimeters).toBeCloseTo(108, 3);
    expect(result.pages[0]!.heightMillimeters).toBeCloseTo(175, 3);
  });

  it("reads page count, exact Pocketbook dimensions, metadata, and SHA-256", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "interior.pdf", await pdfFixture({
      sizes: Array.from({ length: 3 }, () => [306, 495] as [number, number]),
      title: "Le monde va vite, pas nous",
      author: "Jeremie Alcaraz",
    }));

    const result = await inspectInteriorPdf(path);

    expect(result).toMatchObject({
      schemaVersion: 1,
      sourcePath: path,
      fingerprint: {
        algorithm: "sha256",
        pageCount: 3,
      },
      uniformPageSize: true,
      metadata: {
        title: "Le monde va vite, pas nous",
        author: "Jeremie Alcaraz",
        creationDate: "2026-08-17T00:00:00.000Z",
        modificationDate: "2026-08-17T00:00:00.000Z",
      },
    });
    expect(result.fingerprint.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.fingerprint.byteSize).toBeGreaterThan(0);
    expect(result.pages).toHaveLength(3);
    expect(result.pages[0]).toMatchObject({
      pageNumber: 1,
      widthPoints: 306,
      heightPoints: 495,
      widthInches: 4.25,
      heightInches: 6.875,
      heightMillimeters: 174.625,
      rotationDegrees: 0,
    });
    expect(result.pages[0]!.widthMillimeters).toBeCloseTo(107.95, 12);
  });

  it("inspects every page and detects mixed physical dimensions", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "mixed.pdf", await pdfFixture({
      sizes: [[306, 495], [612, 792], [306, 495]],
    }));

    const result = await inspectInteriorPdf(path);

    expect(result.uniformPageSize).toBe(false);
    expect(result.pages.map(({ widthPoints, heightPoints }) => [widthPoints, heightPoints])).toEqual([
      [306, 495],
      [612, 792],
      [306, 495],
    ]);
  });

  it("reports displayed physical dimensions after page rotation", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "rotated.pdf", await pdfFixture({ rotateFirstPage: 90 }));

    const result = await inspectInteriorPdf(path);

    expect(result.pages[0]).toMatchObject({
      widthPoints: 495,
      heightPoints: 306,
      rotationDegrees: 90,
    });
  });

  it("keeps the fingerprint independent from the source path", async () => {
    const directory = await temporaryDirectory();
    const bytes = await pdfFixture({ sizes: [[306, 495], [306, 495]] });
    const first = await writeFixture(directory, "first.pdf", bytes);
    const nested = join(directory, "nested");
    await mkdir(nested);
    const second = await writeFixture(nested, "renamed.pdf", bytes);

    const [firstResult, secondResult] = await Promise.all([
      inspectInteriorPdf(first),
      inspectInteriorPdf(second),
    ]);

    expect(firstResult.sourcePath).not.toBe(secondResult.sourcePath);
    expect(firstResult.fingerprint).toEqual(secondResult.fingerprint);
    expect(firstResult.pages).toEqual(secondResult.pages);
  });

  it("keeps cover-relevant page data stable when only volatile PDF dates change", async () => {
    const directory = await temporaryDirectory();
    const first = await writeFixture(directory, "first-build.pdf", await pdfFixture({
      sizes: [[306, 495], [306, 495]],
      metadataDate: "2026-08-17T00:00:00.000Z",
    }));
    const second = await writeFixture(directory, "second-build.pdf", await pdfFixture({
      sizes: [[306, 495], [306, 495]],
      metadataDate: "2026-08-19T00:00:00.000Z",
    }));

    const [firstResult, secondResult] = await Promise.all([
      inspectInteriorPdf(first),
      inspectInteriorPdf(second),
    ]);

    expect(firstResult.fingerprint.sha256).not.toBe(secondResult.fingerprint.sha256);
    expect(firstResult.fingerprint.pageCount).toBe(secondResult.fingerprint.pageCount);
    expect(firstResult.pages).toEqual(secondResult.pages);
    expect(firstResult.uniformPageSize).toBe(secondResult.uniformPageSize);
    expect(firstResult.metadata.creationDate).not.toBe(secondResult.metadata.creationDate);
  });

  it("keeps geometry stable but changes exact identity when page text changes", async () => {
    const directory = await temporaryDirectory();
    const first = await writeFixture(directory, "first-text.pdf", await pdfFixture({ pageText: "First text" }));
    const second = await writeFixture(directory, "second-text.pdf", await pdfFixture({ pageText: "Second text" }));

    const [firstResult, secondResult] = await Promise.all([
      inspectInteriorPdf(first),
      inspectInteriorPdf(second),
    ]);

    expect(firstResult.fingerprint.sha256).not.toBe(secondResult.fingerprint.sha256);
    expect(firstResult.fingerprint.pageCount).toBe(secondResult.fingerprint.pageCount);
    expect(firstResult.pages).toEqual(secondResult.pages);
  });

  it("changes the fingerprint when the PDF bytes or page count change", async () => {
    const directory = await temporaryDirectory();
    const first = await writeFixture(directory, "one-page.pdf", await pdfFixture());
    const second = await writeFixture(directory, "two-pages.pdf", await pdfFixture({ sizes: [[306, 495], [306, 495]] }));

    const [firstResult, secondResult] = await Promise.all([
      inspectInteriorPdf(first),
      inspectInteriorPdf(second),
    ]);

    expect(firstResult.fingerprint.pageCount).toBe(1);
    expect(secondResult.fingerprint.pageCount).toBe(2);
    expect(firstResult.fingerprint.sha256).not.toBe(secondResult.fingerprint.sha256);
  });

  it("uses nulls rather than unstable defaults for absent metadata", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "without-metadata.pdf", await pdfFixture());

    const result = await inspectInteriorPdf(path);

    expect(result.metadata.title).toBeNull();
    expect(result.metadata.author).toBeNull();
    expect(result.metadata.subject).toBeNull();
  });

  it("rejects a missing file", async () => {
    const directory = await temporaryDirectory();
    await expectInspectionError(inspectInteriorPdf(join(directory, "missing.pdf")), "NOT_FOUND");
  });

  it("rejects a directory path", async () => {
    const directory = await temporaryDirectory();
    await expectInspectionError(inspectInteriorPdf(directory), "NOT_FILE");
  });

  it("rejects an empty file", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "empty.pdf", new Uint8Array());
    await expectInspectionError(inspectInteriorPdf(path), "EMPTY_FILE");
  });

  it("rejects a corrupt or non-PDF file", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "corrupt.pdf", new TextEncoder().encode("not a PDF"));
    await expectInspectionError(inspectInteriorPdf(path), "INVALID_PDF");
  });

  it("maps encrypted PDF parser failures to a stable error code", async () => {
    const directory = await temporaryDirectory();
    const path = await writeFixture(directory, "encrypted.pdf", await pdfFixture());
    vi.spyOn(PDFDocument, "load").mockRejectedValueOnce(new EncryptedPDFError());

    await expectInspectionError(inspectInteriorPdf(path), "ENCRYPTED_PDF");
  });

  it("rejects a structurally valid PDF with no pages", async () => {
    const directory = await temporaryDirectory();
    const emptyPdf = await PDFDocument.create({ updateMetadata: false });
    const bytes = await emptyPdf.save({ useObjectStreams: false, addDefaultPage: false });
    const path = await writeFixture(directory, "zero-pages.pdf", bytes);

    await expectInspectionError(inspectInteriorPdf(path), "EMPTY_PDF");
  });
});
