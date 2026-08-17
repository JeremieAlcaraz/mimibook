import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

import { PDFDocument } from "pdf-lib";

const POINTS_PER_INCH = 72;
const MILLIMETERS_PER_INCH = 25.4;
const PAGE_SIZE_EPSILON_POINTS = 1e-6;

export type InteriorPdfInspectionErrorCode =
  | "NOT_FOUND"
  | "NOT_FILE"
  | "UNREADABLE"
  | "EMPTY_FILE"
  | "INVALID_PDF"
  | "ENCRYPTED_PDF"
  | "EMPTY_PDF";

export class InteriorPdfInspectionError extends Error {
  readonly code: InteriorPdfInspectionErrorCode;
  readonly sourcePath: string;

  constructor(code: InteriorPdfInspectionErrorCode, sourcePath: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "InteriorPdfInspectionError";
    this.code = code;
    this.sourcePath = sourcePath;
  }
}

export interface InteriorPdfFingerprint {
  readonly algorithm: "sha256";
  readonly sha256: string;
  readonly byteSize: number;
  readonly pageCount: number;
}

export interface InteriorPdfPageSize {
  readonly pageNumber: number;
  readonly widthPoints: number;
  readonly heightPoints: number;
  readonly widthInches: number;
  readonly heightInches: number;
  readonly widthMillimeters: number;
  readonly heightMillimeters: number;
  readonly rotationDegrees: number;
}

export interface InteriorPdfMetadata {
  readonly title: string | null;
  readonly author: string | null;
  readonly subject: string | null;
  readonly creator: string | null;
  readonly producer: string | null;
  readonly keywords: string | null;
  readonly creationDate: string | null;
  readonly modificationDate: string | null;
}

export interface InteriorPdfInspection {
  readonly schemaVersion: 1;
  /** Resolved for diagnostics only; deliberately excluded from `fingerprint`. */
  readonly sourcePath: string;
  readonly fingerprint: InteriorPdfFingerprint;
  readonly pages: readonly InteriorPdfPageSize[];
  readonly uniformPageSize: boolean;
  readonly metadata: InteriorPdfMetadata;
}

function filesystemCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error
    ? String((error as Error & { code?: unknown }).code)
    : undefined;
}

function isEncryptedPdfError(error: unknown): boolean {
  // pdf-lib 1.17.1's transpiled EncryptedPDFError does not preserve an
  // instanceof relationship under Node ESM, so its documented message is the
  // only stable discriminator available at this boundary.
  return error instanceof Error && /input document.*encrypted|encrypted pdf/i.test(error.message);
}

function normalizeRotation(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

function inspectPageSize(pageNumber: number, width: number, height: number, angle: number): InteriorPdfPageSize {
  const rotationDegrees = normalizeRotation(angle);
  const swapsAxes = rotationDegrees === 90 || rotationDegrees === 270;
  const widthPoints = swapsAxes ? height : width;
  const heightPoints = swapsAxes ? width : height;

  return {
    pageNumber,
    widthPoints,
    heightPoints,
    widthInches: widthPoints / POINTS_PER_INCH,
    heightInches: heightPoints / POINTS_PER_INCH,
    widthMillimeters: (widthPoints / POINTS_PER_INCH) * MILLIMETERS_PER_INCH,
    heightMillimeters: (heightPoints / POINTS_PER_INCH) * MILLIMETERS_PER_INCH,
    rotationDegrees,
  };
}

function samePhysicalPageSize(left: InteriorPdfPageSize, right: InteriorPdfPageSize): boolean {
  return (
    Math.abs(left.widthPoints - right.widthPoints) <= PAGE_SIZE_EPSILON_POINTS
    && Math.abs(left.heightPoints - right.heightPoints) <= PAGE_SIZE_EPSILON_POINTS
  );
}

function optionalString(read: () => string | undefined): string | null {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

function optionalDate(read: () => Date | undefined): string | null {
  try {
    const date = read();
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  } catch {
    return null;
  }
}

function inspectMetadata(pdf: PDFDocument): InteriorPdfMetadata {
  return {
    title: optionalString(() => pdf.getTitle()),
    author: optionalString(() => pdf.getAuthor()),
    subject: optionalString(() => pdf.getSubject()),
    creator: optionalString(() => pdf.getCreator()),
    producer: optionalString(() => pdf.getProducer()),
    keywords: optionalString(() => pdf.getKeywords()),
    creationDate: optionalDate(() => pdf.getCreationDate()),
    modificationDate: optionalDate(() => pdf.getModificationDate()),
  };
}

export async function inspectInteriorPdf(inputPath: string): Promise<InteriorPdfInspection> {
  const sourcePath = resolve(inputPath);

  let fileStats;
  try {
    fileStats = await stat(sourcePath);
  } catch (error) {
    const code = filesystemCode(error);
    if (code === "ENOENT") {
      throw new InteriorPdfInspectionError("NOT_FOUND", sourcePath, `Interior PDF not found: ${sourcePath}`, error);
    }
    throw new InteriorPdfInspectionError("UNREADABLE", sourcePath, `Cannot inspect interior PDF: ${sourcePath}`, error);
  }

  if (!fileStats.isFile()) {
    throw new InteriorPdfInspectionError("NOT_FILE", sourcePath, `Interior PDF path is not a file: ${sourcePath}`);
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(sourcePath);
  } catch (error) {
    throw new InteriorPdfInspectionError("UNREADABLE", sourcePath, `Cannot read interior PDF: ${sourcePath}`, error);
  }

  if (bytes.byteLength === 0) {
    throw new InteriorPdfInspectionError("EMPTY_FILE", sourcePath, `Interior PDF is empty: ${sourcePath}`);
  }

  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
  } catch (error) {
    if (isEncryptedPdfError(error)) {
      throw new InteriorPdfInspectionError(
        "ENCRYPTED_PDF",
        sourcePath,
        `Encrypted interior PDFs are not supported: ${sourcePath}`,
        error,
      );
    }
    throw new InteriorPdfInspectionError("INVALID_PDF", sourcePath, `Invalid interior PDF: ${sourcePath}`, error);
  }

  const pages = pdf.getPages().map((page, index) => {
    const { width, height } = page.getSize();
    return inspectPageSize(index + 1, width, height, page.getRotation().angle);
  });
  if (pages.length === 0) {
    throw new InteriorPdfInspectionError("EMPTY_PDF", sourcePath, `Interior PDF has no pages: ${sourcePath}`);
  }

  const firstPage = pages[0]!;
  return {
    schemaVersion: 1,
    sourcePath,
    fingerprint: {
      algorithm: "sha256",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byteSize: bytes.byteLength,
      pageCount: pages.length,
    },
    pages,
    uniformPageSize: pages.every((page) => samePhysicalPageSize(firstPage, page)),
    metadata: inspectMetadata(pdf),
  };
}
