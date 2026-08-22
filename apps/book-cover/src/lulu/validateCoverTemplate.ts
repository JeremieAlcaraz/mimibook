import { computeCoverGeometry } from "../domain/coverGeometry";
import { getLayoutProfile, isbnBarcodeClearanceFrame } from "../domain/layoutProfile";
import { inspectInteriorPdf } from "../io/inspectInteriorPdf";
import type { LuluCoverTemplateReference } from "./coverTemplateReference";

export type LuluCoverTemplateCheckCategory = "identity" | "document" | "geometry" | "guide";

export interface LuluCoverTemplateCheck {
  readonly id: string;
  readonly category: LuluCoverTemplateCheckCategory;
  readonly passed: boolean;
  readonly expected: string | number;
  readonly actual: string | number;
  readonly tolerance: number | null;
  readonly unit: "count" | "bytes" | "sha256" | "points" | "inches";
}

export interface LuluCoverTemplateValidationReport {
  readonly schemaVersion: 1;
  readonly referenceId: string;
  readonly templatePath: string;
  readonly profile: LuluCoverTemplateReference["profile"];
  readonly interiorPageCount: number;
  readonly valid: boolean;
  readonly checks: readonly LuluCoverTemplateCheck[];
}

interface NumericCheckInput {
  readonly id: string;
  readonly category: LuluCoverTemplateCheckCategory;
  readonly expected: number;
  readonly actual: number;
  readonly tolerance: number;
  readonly unit: "count" | "bytes" | "points" | "inches";
}

function numericCheck(input: NumericCheckInput): LuluCoverTemplateCheck {
  return {
    ...input,
    passed: Math.abs(input.actual - input.expected) <= input.tolerance,
  };
}

function exactCheck(
  id: string,
  category: LuluCoverTemplateCheckCategory,
  expected: string | number,
  actual: string | number,
  unit: "count" | "bytes" | "sha256",
): LuluCoverTemplateCheck {
  return { id, category, expected, actual, unit, tolerance: null, passed: actual === expected };
}

/**
 * Compare one downloaded personalized Lulu cover template with its audited
 * reference and with the same pure geometry consumed by preview and export.
 *
 * The reference hash binds manually audited labels/guides to exact third-party
 * bytes without committing Lulu's PDF. A hash mismatch is therefore a hard
 * failure even when the MediaBox happens to match.
 */
export async function validateLuluCoverTemplate(
  templatePath: string,
  reference: LuluCoverTemplateReference,
): Promise<LuluCoverTemplateValidationReport> {
  const inspection = await inspectInteriorPdf(templatePath);
  const geometry = computeCoverGeometry(reference.profile, reference.interiorPageCount);
  const profile = getLayoutProfile(reference.profile);
  const barcodeFrame = isbnBarcodeClearanceFrame(reference.profile);
  const firstPage = inspection.pages[0]!;
  const mediaTolerance = reference.tolerances.mediaBoxPoints;
  const guideTolerance = reference.tolerances.guidePoints;
  const displayTolerance = reference.tolerances.displayedInches;
  const observed = reference.observed;

  const checks: LuluCoverTemplateCheck[] = [
    exactCheck("identity.sha256", "identity", reference.file.sha256, inspection.fingerprint.sha256, "sha256"),
    exactCheck("identity.byteSize", "identity", reference.file.byteSize, inspection.fingerprint.byteSize, "bytes"),
    exactCheck("document.pageCount", "document", reference.file.pageCount, inspection.fingerprint.pageCount, "count"),
    numericCheck({
      id: "document.mediaBox.width",
      category: "document",
      expected: observed.mediaBoxPoints.width,
      actual: firstPage.widthPoints,
      tolerance: mediaTolerance,
      unit: "points",
    }),
    numericCheck({
      id: "document.mediaBox.height",
      category: "document",
      expected: observed.mediaBoxPoints.height,
      actual: firstPage.heightPoints,
      tolerance: mediaTolerance,
      unit: "points",
    }),
    numericCheck({
      id: "geometry.trim.width",
      category: "geometry",
      expected: observed.displayedInches.trimWidth,
      actual: geometry.trim.width.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.trim.height",
      category: "geometry",
      expected: observed.displayedInches.trimHeight,
      actual: geometry.trim.height.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.spine.width",
      category: "geometry",
      expected: observed.displayedInches.spineWidth,
      actual: geometry.spineWidth.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.canvas.displayedWidth",
      category: "geometry",
      expected: observed.displayedInches.canvasWidth,
      actual: geometry.canvas.width.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.canvas.displayedHeight",
      category: "geometry",
      expected: observed.displayedInches.canvasHeight,
      actual: geometry.canvas.height.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.canvas.mediaBoxWidth",
      category: "geometry",
      expected: observed.mediaBoxPoints.width,
      actual: geometry.canvas.width.points,
      tolerance: mediaTolerance,
      unit: "points",
    }),
    numericCheck({
      id: "geometry.canvas.mediaBoxHeight",
      category: "geometry",
      expected: observed.mediaBoxPoints.height,
      actual: geometry.canvas.height.points,
      tolerance: mediaTolerance,
      unit: "points",
    }),
    numericCheck({
      id: "geometry.bleed",
      category: "geometry",
      expected: observed.displayedInches.bleed,
      actual: geometry.bleed.top.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.safetyMargin",
      category: "geometry",
      expected: observed.displayedInches.safetyMargin,
      actual: geometry.safeAreas.backCover.x.inches - geometry.regions.backCover.x.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.symbolWidth",
      category: "geometry",
      expected: observed.barcode.symbolInches.width,
      actual: profile.isbnBarcode.symbol.widthIn,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.symbolHeight",
      category: "geometry",
      expected: observed.barcode.symbolInches.height,
      actual: profile.isbnBarcode.symbol.heightIn,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.minimumTrimEdgeInset",
      category: "geometry",
      expected: observed.barcode.symbolInches.minimumTrimEdgeInset,
      actual: profile.isbnBarcode.symbol.minimumTrimEdgeInsetIn,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.clearanceWidth",
      category: "geometry",
      expected: observed.barcode.clearanceInches.width,
      actual: barcodeFrame.width * geometry.regions.backCover.width.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.clearanceHeight",
      category: "geometry",
      expected: observed.barcode.clearanceInches.height,
      actual: barcodeFrame.height * geometry.regions.backCover.height.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.bottomInsetFromBleedEdge",
      category: "geometry",
      expected: observed.barcode.bottomInsetFromBleedEdgeInches,
      actual: (1 - barcodeFrame.y - barcodeFrame.height) * geometry.regions.backCover.height.inches
        + geometry.bleed.bottom.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
    numericCheck({
      id: "geometry.barcode.spineInsetFromTrim",
      category: "geometry",
      expected: observed.barcode.spineInsetFromTrimInches,
      actual: (1 - barcodeFrame.x - barcodeFrame.width) * geometry.regions.backCover.width.inches,
      tolerance: displayTolerance,
      unit: "inches",
    }),
  ];

  const geometryGuides = {
    pdfLeft: geometry.guides.x.pdfLeft.points,
    backTrimLeft: geometry.guides.x.backTrimLeft.points,
    backSpineBoundary: geometry.guides.x.backSpineBoundary.points,
    spineFrontBoundary: geometry.guides.x.spineFrontBoundary.points,
    frontTrimRight: geometry.guides.x.frontTrimRight.points,
    pdfRight: geometry.guides.x.pdfRight.points,
    pdfTop: geometry.guides.y.pdfTop.points,
    trimTop: geometry.guides.y.trimTop.points,
    trimBottom: geometry.guides.y.trimBottom.points,
    pdfBottom: geometry.guides.y.pdfBottom.points,
  } as const;

  for (const key of Object.keys(geometryGuides) as Array<keyof typeof geometryGuides>) {
    checks.push(numericCheck({
      id: `guide.${key}`,
      category: "guide",
      expected: observed.nominalGuidesPoints[key],
      actual: geometryGuides[key],
      tolerance: guideTolerance,
      unit: "points",
    }));
  }

  return {
    schemaVersion: 1,
    referenceId: reference.id,
    templatePath: inspection.sourcePath,
    profile: reference.profile,
    interiorPageCount: reference.interiorPageCount,
    valid: checks.every((check) => check.passed),
    checks,
  };
}
