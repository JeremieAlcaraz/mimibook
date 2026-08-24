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
  CoverFontStyle,
  CoverFontWeight,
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
const PDF_PRODUCER = "@book-factory/book-cover";

export type CoverPdfGenerationErrorCode =
  | "EMPTY_FONT"
  | "FONT_EMBED_FAILED"
  | "ASSET_FINGERPRINT_MISMATCH"
  | "IMAGE_EMBED_FAILED"
  | "TEXT_OVERFLOW"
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
  /** Backward-compatible generic fallbacks. */
  readonly serif: Uint8Array;
  readonly sans: Uint8Array;
  readonly lora400?: Uint8Array;
  readonly lora400Italic?: Uint8Array;
  readonly lora700?: Uint8Array;
  readonly montserrat400?: Uint8Array;
  readonly montserrat600?: Uint8Array;
  readonly montserrat700?: Uint8Array;
  readonly kalam400?: Uint8Array;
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
  readonly type: "text" | "image" | "reservedArea";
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
type FontFaceId = "serif" | "sans" | "lora400" | "lora400Italic" | "lora700" | "montserrat400" | "montserrat600" | "montserrat700" | "kalam400";
type EmbeddedFonts = Readonly<Map<FontFaceId, PDFFont>>;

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
  const usedFontFaces = new Set(
    laidOutElements.flatMap(({ element }) => element.type === "text" ? usedFaces(element) : []),
  );
  const usedImageIds = new Set(
    laidOutElements.flatMap(({ element }) => element.type === "image" ? [element.assetId] : []),
  );

  const pdf = await PDFDocument.create({ updateMetadata: false });
  const fontkitEngine = (fontkit as unknown as { default?: typeof fontkit }).default ?? fontkit;
  pdf.registerFontkit(fontkitEngine);
  setDeterministicMetadata(pdf, project);

  const fontEntries: GeneratedCoverPdfResource[] = [];
  const embeddedFonts = new Map<FontFaceId, PDFFont>();
  const fontFaceOrder: readonly FontFaceId[] = [
    "serif", "sans", "lora400", "lora400Italic", "lora700", "montserrat400", "montserrat600", "montserrat700", "kalam400",
  ];
  for (const face of fontFaceOrder.filter((candidate) => usedFontFaces.has(candidate))) {
    const bytes = fontBytesForFace(options.fonts, face);
    if (bytes.byteLength === 0) {
      throw new CoverPdfGenerationError("EMPTY_FONT", `Font resource ${face} is empty`);
    }
    try {
      embeddedFonts.set(face, await pdf.embedFont(bytes.slice(), { subset: true }));
    } catch (cause) {
      const detail = cause instanceof Error ? `: ${cause.message}` : "";
      throw new CoverPdfGenerationError("FONT_EMBED_FAILED", `Could not embed ${face} font${detail}`, { cause });
    }
    fontEntries.push({ id: face, sha256: await sha256Hex(bytes) });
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
    } else if (laidOut.element.type === "image") {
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

interface StyledSegment {
  readonly text: string;
  readonly fontWeight: CoverFontWeight;
  readonly fontStyle: CoverFontStyle;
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
  const lines = styledLines(element);
  const baseFont = fontFor(fonts, element.fontFamily, element.fontWeight ?? 400, element.fontStyle ?? "normal");
  const fontHeight = baseFont.heightAtSize(element.fontSizePoints, { descender: true });
  const ascenderHeight = baseFont.heightAtSize(element.fontSizePoints, { descender: false });
  const descenderDepth = fontHeight - ascenderHeight;
  const lineHeight = element.fontSizePoints * (element.lineHeight ?? 1.2);
  const blockHeight = fontHeight + Math.max(0, lines.length - 1) * lineHeight;
  if (blockHeight > frame.heightPoints + 0.01) {
    throw new CoverPdfGenerationError(
      "TEXT_OVERFLOW",
      `Text element ${element.id} needs ${blockHeight.toFixed(2)}pt vertically but its frame provides ${frame.heightPoints.toFixed(2)}pt`,
    );
  }
  const blockBottom = (frame.heightPoints - blockHeight) / 2;

  beginFrameClip(page, frame, angle);
  for (const [index, line] of lines.entries()) {
    if (line.length === 0) continue;
    const lastLine = index === lines.length - 1;
    drawStyledLine(page, frame, angle, element, fonts, line, index, lastLine, {
      localY: blockBottom + blockHeight - fontHeight + descenderDepth - index * lineHeight,
    });
  }
  page.pushOperators(popGraphicsState());
}

function drawStyledLine(
  page: PDFPage,
  frame: PhysicalElementFrame,
  angle: number,
  element: CoverTextElement,
  fonts: EmbeddedFonts,
  line: readonly StyledSegment[],
  lineIndex: number,
  lastLine: boolean,
  layout: Readonly<{ localY: number }>,
): void {
  const letterSpacing = element.letterSpacingPoints ?? 0;
  const characters = line.flatMap((segment) => [...segment.text].map((character) => ({ character, segment })));
  const naturalWidth = characters.reduce((total, { character, segment }, index) => {
    const font = fontFor(fonts, element.fontFamily, segment.fontWeight, segment.fontStyle);
    return total + font.widthOfTextAtSize(character, element.fontSizePoints) + (index < characters.length - 1 ? letterSpacing : 0);
  }, 0);
  if (naturalWidth > frame.widthPoints + 0.01) {
    throw new CoverPdfGenerationError(
      "TEXT_OVERFLOW",
      `Text element ${element.id} line ${lineIndex + 1} needs ${naturalWidth.toFixed(2)}pt but its frame provides ${frame.widthPoints.toFixed(2)}pt`,
    );
  }
  const spaces = characters.filter(({ character }) => character === " ").length;
  const extraSpace = element.align === "justify" && !lastLine && spaces > 0
    ? Math.max(0, frame.widthPoints - naturalWidth) / spaces
    : 0;
  let localX = element.align === "center"
    ? (frame.widthPoints - naturalWidth) / 2
    : element.align === "right"
      ? frame.widthPoints - naturalWidth
      : 0;
  for (const { character, segment } of characters) {
    const font = fontFor(fonts, element.fontFamily, segment.fontWeight, segment.fontStyle);
    if (character !== " ") {
      const position = framePoint(frame, angle, localX, layout.localY);
      page.drawText(character, {
        x: position.x,
        y: position.y,
        size: element.fontSizePoints,
        font,
        color: parseHexColor(element.color),
        opacity: element.opacity,
        rotate: degrees(angle),
      });
    }
    localX += font.widthOfTextAtSize(character, element.fontSizePoints) + letterSpacing;
    if (character === " ") localX += extraSpace;
  }
}

function styledLines(element: CoverTextElement): StyledSegment[][] {
  const runs = element.runs ?? [{ text: element.text }];
  const lines: StyledSegment[][] = [[]];
  for (const run of runs) {
    const parts = run.text.split(/\r?\n/);
    for (const [index, part] of parts.entries()) {
      if (part.length > 0) {
        lines.at(-1)!.push({
          text: part,
          fontWeight: run.fontWeight ?? element.fontWeight ?? 400,
          fontStyle: run.fontStyle ?? element.fontStyle ?? "normal",
        });
      }
      if (index < parts.length - 1) lines.push([]);
    }
  }
  return lines;
}

function usedFaces(element: CoverTextElement): FontFaceId[] {
  const runs = element.runs ?? [{ text: element.text }];
  return [...new Set(runs.map((run) => faceId(
    element.fontFamily,
    run.fontWeight ?? element.fontWeight ?? 400,
    run.fontStyle ?? element.fontStyle ?? "normal",
  )))];
}

function faceId(
  family: CoverTextElement["fontFamily"],
  weight: CoverFontWeight,
  style: CoverFontStyle,
): FontFaceId {
  if (family === "serif") return "serif";
  if (family === "sans") return "sans";
  if (family === "lora") return style === "italic" ? "lora400Italic" : weight >= 700 ? "lora700" : "lora400";
  if (family === "kalam") return "kalam400";
  return weight >= 700 ? "montserrat700" : weight >= 600 ? "montserrat600" : "montserrat400";
}

function fontBytesForFace(resources: CoverPdfFontResources, face: FontFaceId): Uint8Array {
  if (face === "serif" || face === "sans") return resources[face];
  if (face.startsWith("lora")) return resources[face] ?? resources.serif;
  if (face === "kalam400") return resources.kalam400 ?? resources.sans;
  return resources[face] ?? resources.sans;
}

function fontFor(
  fonts: EmbeddedFonts,
  family: CoverTextElement["fontFamily"],
  weight: CoverFontWeight,
  style: CoverFontStyle,
): PDFFont {
  const id = faceId(family, weight, style);
  const font = fonts.get(id);
  if (!font) throw new CoverPdfGenerationError("FONT_EMBED_FAILED", `Font face ${id} was not embedded`);
  return font;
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
  const focalPoint = element.focalPoint ?? { x: 0.5, y: 0.5 };
  const localX = (frame.widthPoints - width) * focalPoint.x;
  const localY = (frame.heightPoints - height) * (1 - focalPoint.y);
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
