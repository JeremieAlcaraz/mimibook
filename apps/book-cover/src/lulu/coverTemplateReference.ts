import { readFile } from "node:fs/promises";

import type { LayoutProfileId } from "../domain/layoutProfile";

export interface LuluCoverTemplateProduct {
  readonly calculatorUrl: string;
  readonly downloadedOn: string;
  readonly productType: string;
  readonly bookSize: string;
  readonly bindingType: string;
  readonly interiorColor: string;
  readonly paperType: string;
  readonly coverFinish: string;
}

export interface LuluCoverTemplateReference {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly profile: LayoutProfileId;
  readonly source: LuluCoverTemplateProduct;
  readonly interiorPageCount: number;
  readonly file: {
    readonly sha256: string;
    readonly byteSize: number;
    readonly pageCount: 1;
    readonly encrypted: false;
  };
  readonly observed: {
    readonly mediaBoxPoints: Readonly<{ width: number; height: number }>;
    readonly displayedInches: Readonly<{
      trimWidth: number;
      trimHeight: number;
      canvasWidth: number;
      canvasHeight: number;
      spineWidth: number;
      bleed: number;
      safetyMargin: number;
    }>;
    readonly barcode: Readonly<{
      readonly symbolInches: Readonly<{ width: number; height: number; minimumTrimEdgeInset: number }>;
      readonly clearanceInches: Readonly<{ width: number; height: number }>;
      readonly clearanceMillimeters: Readonly<{ width: number; height: number }>;
      readonly bottomInsetFromBleedEdgeInches: number;
      readonly spineInsetFromTrimInches: number;
    }>;
    readonly nominalGuidesPoints: Readonly<{
      pdfLeft: number;
      backTrimLeft: number;
      backSpineBoundary: number;
      spineFrontBoundary: number;
      frontTrimRight: number;
      pdfRight: number;
      pdfTop: number;
      trimTop: number;
      trimBottom: number;
      pdfBottom: number;
    }>;
  };
  readonly tolerances: Readonly<{
    mediaBoxPoints: number;
    guidePoints: number;
    displayedInches: number;
  }>;
}

export class LuluCoverTemplateReferenceError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = "LuluCoverTemplateReferenceError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(parent: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = parent[key];
  if (!isRecord(value)) throw new LuluCoverTemplateReferenceError(`Reference field ${key} must be an object`);
  return value;
}

function requireString(parent: Record<string, unknown>, key: string): string {
  const value = parent[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new LuluCoverTemplateReferenceError(`Reference field ${key} must be a non-empty string`);
  }
  return value;
}

function requireFiniteNumber(parent: Record<string, unknown>, key: string, minimum = 0): number {
  const value = parent[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) {
    throw new LuluCoverTemplateReferenceError(`Reference field ${key} must be a finite number >= ${minimum}`);
  }
  return value;
}

function validateReference(value: unknown): LuluCoverTemplateReference {
  if (!isRecord(value)) throw new LuluCoverTemplateReferenceError("Template reference must be an object");
  if (value.schemaVersion !== 1) throw new LuluCoverTemplateReferenceError("Unsupported template reference schemaVersion");
  requireString(value, "id");
  if (value.profile !== "lulu-pocketbook-paperback") {
    throw new LuluCoverTemplateReferenceError(`Unsupported template reference profile: ${String(value.profile)}`);
  }

  const source = requireRecord(value, "source");
  for (const key of [
    "calculatorUrl",
    "downloadedOn",
    "productType",
    "bookSize",
    "bindingType",
    "interiorColor",
    "paperType",
    "coverFinish",
  ]) requireString(source, key);

  const pageCount = requireFiniteNumber(value, "interiorPageCount", 1);
  if (!Number.isSafeInteger(pageCount)) {
    throw new LuluCoverTemplateReferenceError("Reference field interiorPageCount must be a safe integer");
  }

  const file = requireRecord(value, "file");
  if (!/^[a-f0-9]{64}$/.test(requireString(file, "sha256"))) {
    throw new LuluCoverTemplateReferenceError("Reference field sha256 must be a lowercase SHA-256 digest");
  }
  requireFiniteNumber(file, "byteSize", 1);
  if (file.pageCount !== 1) throw new LuluCoverTemplateReferenceError("A Lulu print-cover template must have one page");
  if (file.encrypted !== false) throw new LuluCoverTemplateReferenceError("A Lulu print-cover template must not be encrypted");

  const observed = requireRecord(value, "observed");
  const mediaBox = requireRecord(observed, "mediaBoxPoints");
  requireFiniteNumber(mediaBox, "width", Number.MIN_VALUE);
  requireFiniteNumber(mediaBox, "height", Number.MIN_VALUE);
  const displayed = requireRecord(observed, "displayedInches");
  for (const key of ["trimWidth", "trimHeight", "canvasWidth", "canvasHeight", "spineWidth", "bleed", "safetyMargin"])
    requireFiniteNumber(displayed, key, Number.MIN_VALUE);
  const barcode = requireRecord(observed, "barcode");
  for (const groupName of ["symbolInches", "clearanceInches", "clearanceMillimeters"] as const) {
    const group = requireRecord(barcode, groupName);
    requireFiniteNumber(group, "width", Number.MIN_VALUE);
    requireFiniteNumber(group, "height", Number.MIN_VALUE);
  }
  requireFiniteNumber(requireRecord(barcode, "symbolInches"), "minimumTrimEdgeInset", Number.MIN_VALUE);
  requireFiniteNumber(barcode, "bottomInsetFromBleedEdgeInches", Number.MIN_VALUE);
  requireFiniteNumber(barcode, "spineInsetFromTrimInches", Number.MIN_VALUE);
  const guides = requireRecord(observed, "nominalGuidesPoints");
  for (const key of [
    "pdfLeft",
    "backTrimLeft",
    "backSpineBoundary",
    "spineFrontBoundary",
    "frontTrimRight",
    "pdfRight",
    "pdfTop",
    "trimTop",
    "trimBottom",
    "pdfBottom",
  ]) requireFiniteNumber(guides, key);

  const tolerances = requireRecord(value, "tolerances");
  for (const key of ["mediaBoxPoints", "guidePoints", "displayedInches"])
    requireFiniteNumber(tolerances, key);

  return value as unknown as LuluCoverTemplateReference;
}

export function parseLuluCoverTemplateReference(value: unknown): LuluCoverTemplateReference {
  return validateReference(value);
}

export async function loadLuluCoverTemplateReference(path: string): Promise<LuluCoverTemplateReference> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new LuluCoverTemplateReferenceError(
      `Cannot read Lulu cover template reference: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return validateReference(parsed);
}
