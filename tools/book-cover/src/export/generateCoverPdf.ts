import * as fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  clip,
  closePath,
  degrees,
  endPath,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from "pdf-lib";

import { layoutCoverContent, type PhysicalElementFrame } from "../domain/contentLayout";
import { computeCoverGeometry } from "../domain/coverGeometry";
import type {
  CoverImageElement,
  CoverRegionId,
  CoverTextElement,
  EmbeddedCoverAsset,
} from "../project/coverElements";
import {
  migrateCoverProjectToLatest,
  validateCoverProject,
  type CoverProject,
  type LatestCoverProject,
} from "../project/coverProject";

const FIXED_PDF_DATE = new Date("2000-01-01T00:00:00.000Z");
const PDF_PRODUCER = "@book-generator/book-cover";

export type CoverPdfGenerationErrorCode =
  | "EMPTY_FONT"
  | "FONT_EMBED_FAILED"
  | "ASSET_FINGERPRINT_MISMATCH"
  | "IMAGE_EMBED_FAILED"
  | "UNSUPPORTED_IMAGE_FORMAT";

export class CoverPdfGenerationError extends Error {
  readonly code: CoverPdfGenerationErrorCode;

  constructor(code: CoverPdfGenerationErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CoverPdfGenerationError";
    this.code = code;
  }
}

export interface CoverPdfFontResources {
  readonly serif: Uint8Array;
  readonly sans: Uint8Array;
}

export interface GenerateCoverPdfOptions {
  /** Raw font programs. They are embedded with pdf-lib's subset option enabled. */
  readonly fonts: CoverPdfFontResources;
}

export interface GeneratedCoverPdfResource {
  readonly id: string;
  readonly sha256: string;
}

export interface GeneratedCoverPdfElement {
  readonly id: string;
  readonly region: CoverRegionId;
  readonly type: "text" | "image";
  readonly frame: PhysicalElementFrame;
  readonly rotationDegrees: number;
}

export interface GeneratedCoverPdf {
  readonly schemaVersion: 1;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly projectId: string;
  readonly profileId: string;
  readonly profileRuleVersion: string;
  readonly interiorSha256: string;
  readonly pageCount: 1;
  readonly mediaBox: Readonly<{ widthPoints: number; heightPoints: number }>;
  /** Draw order and final PDF-coordinate frames, for release diagnostics. */
  readonly elements: readonly GeneratedCoverPdfElement[];
  readonly resources: Readonly<{
    fonts: readonly GeneratedCoverPdfResource[];
    images: readonly GeneratedCoverPdfResource[];
  }>;
}

type Point = Readonly<{ x: number; y: number }>;
type EmbeddedFonts = Readonly<Record<keyof CoverPdfFontResources, PDFFont>>;

/**
 * Generate one integrated back/spine/front print-cover page.
 *
 * Geometry and content placement are delegated to the same pure functions as
 * the editor. The generated PDF contains no diagnostic guides. Font bytes are
 * explicit inputs so callers can make release resources reproducible.
 */
export async function generateCoverPdf(
  projectInput: CoverProject,
  options: GenerateCoverPdfOptions,
): Promise<GeneratedCoverPdf> {
  const project = migrateCoverProjectToLatest(validateCoverProject(projectInput));
  const geometry = computeCoverGeometry(project.profile.id, project.interior.fingerprint.pageCount);
  const laidOutElements = layoutCoverContent(project.content, geometry);
  const usedFontFamilies = new Set(
    laidOutElements.flatMap(({ element }) => element.type === "text" ? [element.fontFamily] : []),
  );
  const usedImageIds = new Set(
    laidOutElements.flatMap(({ element }) => element.type === "image" ? [element.assetId] : []),
  );

  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(fontkit);
  setDeterministicMetadata(pdf, project);

  const fontEntries: GeneratedCoverPdfResource[] = [];
  const embeddedFonts = {} as Record<keyof CoverPdfFontResources, PDFFont>;
  for (const family of ["serif", "sans"] as const) {
    if (!usedFontFamilies.has(family)) continue;
    const bytes = options.fonts[family];
    if (bytes.byteLength === 0) {
      throw new CoverPdfGenerationError("EMPTY_FONT", `Font resource ${family} is empty`);
    }
    try {
      embeddedFonts[family] = await pdf.embedFont(bytes.slice(), { subset: true });
    } catch (cause) {
      throw new CoverPdfGenerationError("FONT_EMBED_FAILED", `Could not embed ${family} font`, { cause });
    }
    fontEntries.push({ id: family, sha256: await sha256Hex(bytes) });
  }

  const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));
  const embeddedImages = new Map<string, PDFImage>();
  const imageEntries: GeneratedCoverPdfResource[] = [];
  for (const assetId of [...usedImageIds].sort()) {
    const asset = assetById.get(assetId)!;
    const bytes = decodeAsset(asset);
    const actualSha256 = await sha256Hex(bytes);
    if (actualSha256 !== asset.sha256) {
      throw new CoverPdfGenerationError(
        "ASSET_FINGERPRINT_MISMATCH",
        `Image asset ${asset.id} does not match its recorded SHA-256`,
      );
    }
    embeddedImages.set(asset.id, await embedImage(pdf, asset, bytes));
    imageEntries.push({ id: asset.id, sha256: actualSha256 });
  }

  const page = pdf.addPage([geometry.canvas.width.points, geometry.canvas.height.points]);
  for (const laidOut of laidOutElements) {
    if (laidOut.element.type === "text") {
      drawTextElement(page, geometry.canvas.height.points, laidOut.frame, laidOut.element, embeddedFonts);
    } else {
      drawImageElement(
        page,
        geometry.canvas.height.points,
        laidOut.frame,
        laidOut.element,
        embeddedImages.get(laidOut.element.assetId)!,
      );
    }
  }

  const bytes = await pdf.save({
    addDefaultPage: false,
    objectsPerTick: Number.POSITIVE_INFINITY,
    updateFieldAppearances: false,
    useObjectStreams: false,
  });
  return {
    schemaVersion: 1,
    bytes,
    sha256: await sha256Hex(bytes),
    projectId: project.projectId,
    profileId: project.profile.id,
    profileRuleVersion: project.profile.ruleVersion,
    interiorSha256: project.interior.fingerprint.sha256,
    pageCount: 1,
    mediaBox: {
      widthPoints: geometry.canvas.width.points,
      heightPoints: geometry.canvas.height.points,
    },
    elements: laidOutElements.map(({ region, element, frame }) => ({
      id: element.id,
      region,
      type: element.type,
      frame: pdfFrame(frame, geometry.canvas.height.points),
      rotationDegrees: element.rotationDegrees,
    })),
    resources: { fonts: fontEntries, images: imageEntries },
  };
}

function setDeterministicMetadata(pdf: PDFDocument, project: LatestCoverProject): void {
  pdf.setTitle(`${project.projectId} print cover`);
  pdf.setSubject(`Interior SHA-256: ${project.interior.fingerprint.sha256}`);
  pdf.setCreator(PDF_PRODUCER);
  pdf.setProducer(PDF_PRODUCER);
  pdf.setKeywords([
    `profile:${project.profile.id}`,
    `profile-rule:${project.profile.ruleVersion}`,
    `interior-sha256:${project.interior.fingerprint.sha256}`,
  ]);
  pdf.setCreationDate(FIXED_PDF_DATE);
  pdf.setModificationDate(FIXED_PDF_DATE);
}

async function embedImage(pdf: PDFDocument, asset: EmbeddedCoverAsset, bytes: Uint8Array): Promise<PDFImage> {
  if (asset.mediaType === "image/webp") {
    throw new CoverPdfGenerationError(
      "UNSUPPORTED_IMAGE_FORMAT",
      `Image asset ${asset.id} uses WebP; convert it to PNG or JPEG before print export`,
    );
  }
  try {
    return asset.mediaType === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch (cause) {
    throw new CoverPdfGenerationError("IMAGE_EMBED_FAILED", `Could not embed image asset ${asset.id}`, { cause });
  }
}

function decodeAsset(asset: EmbeddedCoverAsset): Uint8Array {
  const prefix = `data:${asset.mediaType};base64,`;
  const encoded = asset.dataUrl.slice(prefix.length);
  const binary = atob(encoded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function drawTextElement(
  page: PDFPage,
  canvasHeight: number,
  sourceFrame: PhysicalElementFrame,
  element: CoverTextElement,
  fonts: EmbeddedFonts,
): void {
  const frame = pdfFrame(sourceFrame, canvasHeight);
  const angle = -element.rotationDegrees;
  const font = fonts[element.fontFamily];
  const lines = element.text.split(/\r?\n/);
  const fontHeight = font.heightAtSize(element.fontSizePoints, { descender: true });
  const ascenderHeight = font.heightAtSize(element.fontSizePoints, { descender: false });
  const descenderDepth = fontHeight - ascenderHeight;
  const lineHeight = element.fontSizePoints * 1.2;
  const blockHeight = fontHeight + Math.max(0, lines.length - 1) * lineHeight;
  const blockBottom = (frame.heightPoints - blockHeight) / 2;

  beginFrameClip(page, frame, angle);
  for (const [index, line] of lines.entries()) {
    if (line.length === 0) continue;
    const lineWidth = font.widthOfTextAtSize(line, element.fontSizePoints);
    const localX = element.align === "left"
      ? 0
      : element.align === "center"
        ? (frame.widthPoints - lineWidth) / 2
        : frame.widthPoints - lineWidth;
    const localY = blockBottom + blockHeight - fontHeight + descenderDepth - index * lineHeight;
    const position = framePoint(frame, angle, localX, localY);
    page.drawText(line, {
      x: position.x,
      y: position.y,
      size: element.fontSizePoints,
      font,
      color: parseHexColor(element.color),
      opacity: element.opacity,
      rotate: degrees(angle),
    });
  }
  page.pushOperators(popGraphicsState());
}

function drawImageElement(
  page: PDFPage,
  canvasHeight: number,
  sourceFrame: PhysicalElementFrame,
  element: CoverImageElement,
  image: PDFImage,
): void {
  const frame = pdfFrame(sourceFrame, canvasHeight);
  const angle = -element.rotationDegrees;
  const scale = element.fit === "contain"
    ? Math.min(frame.widthPoints / image.width, frame.heightPoints / image.height)
    : Math.max(frame.widthPoints / image.width, frame.heightPoints / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const localX = (frame.widthPoints - width) / 2;
  const localY = (frame.heightPoints - height) / 2;
  const position = framePoint(frame, angle, localX, localY);

  beginFrameClip(page, frame, angle);
  page.drawImage(image, {
    x: position.x,
    y: position.y,
    width,
    height,
    opacity: element.opacity,
    rotate: degrees(angle),
  });
  page.pushOperators(popGraphicsState());
}

function pdfFrame(frame: PhysicalElementFrame, canvasHeight: number): PhysicalElementFrame {
  return {
    ...frame,
    yPoints: canvasHeight - frame.yPoints - frame.heightPoints,
  };
}

function beginFrameClip(page: PDFPage, frame: PhysicalElementFrame, angle: number): void {
  const corners = [
    framePoint(frame, angle, 0, 0),
    framePoint(frame, angle, frame.widthPoints, 0),
    framePoint(frame, angle, frame.widthPoints, frame.heightPoints),
    framePoint(frame, angle, 0, frame.heightPoints),
  ];
  page.pushOperators(
    pushGraphicsState(),
    moveTo(corners[0]!.x, corners[0]!.y),
    lineTo(corners[1]!.x, corners[1]!.y),
    lineTo(corners[2]!.x, corners[2]!.y),
    lineTo(corners[3]!.x, corners[3]!.y),
    closePath(),
    clip(),
    endPath(),
  );
}

function framePoint(frame: PhysicalElementFrame, angleDegrees: number, localX: number, localY: number): Point {
  const radians = angleDegrees * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const centerX = frame.xPoints + frame.widthPoints / 2;
  const centerY = frame.yPoints + frame.heightPoints / 2;
  const relativeX = localX - frame.widthPoints / 2;
  const relativeY = localY - frame.heightPoints / 2;
  return {
    x: centerX + relativeX * cosine - relativeY * sine,
    y: centerY + relativeX * sine + relativeY * cosine,
  };
}

function parseHexColor(value: string): ReturnType<typeof rgb> {
  return rgb(
    Number.parseInt(value.slice(1, 3), 16) / 255,
    Number.parseInt(value.slice(3, 5), 16) / 255,
    Number.parseInt(value.slice(5, 7), 16) / 255,
  );
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
