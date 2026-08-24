import { getLayoutProfile, type LayoutProfileId } from "../domain/layoutProfile";
import type { InteriorPdfFingerprint, InteriorPdfInspection } from "../io/inspectInteriorPdf";
import type {
  CoverContent,
  CoverElement,
  CoverImageElement,
  CoverRegionId,
  CoverReservedAreaElement,
  CoverTextElement,
  EmbeddedCoverAsset,
  NormalizedFrame,
} from "./coverElements";

export const COVER_PROJECT_SCHEMA_VERSION = 2 as const;

export interface CoverProjectContentV1 {
  readonly backCover: readonly [];
  readonly spine: readonly [];
  readonly frontCover: readonly [];
}

interface CoverProjectBase {
  readonly projectId: string;
  readonly profile: {
    readonly id: LayoutProfileId;
    readonly ruleVersion: string;
  };
  readonly interior: {
    /** Locator only; freshness deliberately depends on the fingerprint, not this path. */
    readonly sourcePath: string;
    readonly fingerprint: InteriorPdfFingerprint;
  };
}

export interface CoverProjectV1 extends CoverProjectBase {
  readonly schemaVersion: 1;
  readonly content: CoverProjectContentV1;
}

export interface CoverProjectV2 extends CoverProjectBase {
  readonly schemaVersion: 2;
  readonly assets: readonly EmbeddedCoverAsset[];
  readonly content: CoverContent;
}

export type CoverProject = CoverProjectV1 | CoverProjectV2;
export type LatestCoverProject = CoverProjectV2;
export type { CoverRegionId } from "./coverElements";

export type CoverProjectErrorCode = "INVALID_JSON" | "INVALID_PROJECT" | "UNSUPPORTED_SCHEMA_VERSION";

export class CoverProjectError extends TypeError {
  readonly code: CoverProjectErrorCode;
  readonly field: string | null;

  constructor(code: CoverProjectErrorCode, message: string, field: string | null = null, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "CoverProjectError";
    this.code = code;
    this.field = field;
  }
}

export interface CreateCoverProjectInput {
  readonly projectId: string;
  readonly profileId: LayoutProfileId;
  readonly sourcePath: string;
  readonly fingerprint: InteriorPdfFingerprint;
}

export type CoverProjectArtifactChangeReason = "sha256-changed" | "byte-size-changed";

export type CoverProjectStaleReason =
  | "page-count-changed"
  | "mixed-page-sizes"
  | "page-size-incompatible"
  | "profile-rule-version-changed";

export type CoverProjectCoverVerificationReason = "page-sizes-unavailable";

export interface CoverProjectFreshness {
  /** `artifact-changed` is reviewable but does not by itself invalidate cover geometry. */
  readonly status: "current" | "artifact-changed" | "stale";
  readonly artifact: Readonly<{
    status: "exact" | "changed";
    reasons: readonly CoverProjectArtifactChangeReason[];
  }>;
  readonly cover: Readonly<{
    status: "compatible" | "unverified" | "stale";
    reasons: readonly (CoverProjectStaleReason | CoverProjectCoverVerificationReason)[];
  }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(field: string, message: string): never {
  throw new CoverProjectError("INVALID_PROJECT", `${field}: ${message}`, field);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) fail(field, "must be an object");
  return value;
}

function exactKeys(value: Record<string, unknown>, field: string, keys: readonly string[]): void {
  exactAndOptionalKeys(value, field, keys, []);
}

function exactAndOptionalKeys(
  value: Record<string, unknown>,
  field: string,
  required: readonly string[],
  optional: readonly string[],
): void {
  const expected = new Set([...required, ...optional]);
  const unknown = Object.keys(value).filter((key) => !expected.has(key));
  const missing = required.filter((key) => !(key in value));
  if (unknown.length > 0) fail(field, `unknown field(s): ${unknown.join(", ")}`);
  if (missing.length > 0) fail(field, `missing field(s): ${missing.join(", ")}`);
}

function nonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.includes("\0")) {
    fail(field, "must be a non-empty string without NUL characters");
  }
  return value;
}

function finiteNumber(value: unknown, field: string, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(field, `must be a finite number between ${minimum} and ${maximum}`);
  }
  return value;
}

function safeNonNegativeInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) fail(field, "must be a non-negative safe integer");
  return value as number;
}

function safePositiveInteger(value: unknown, field: string): number {
  const number = safeNonNegativeInteger(value, field);
  if (number === 0) fail(field, "must be greater than zero");
  return number;
}

function stableId(value: unknown, field: string): string {
  const id = nonEmptyString(value, field);
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9_-]{0,126}[a-zA-Z0-9])?$/.test(id)) {
    fail(field, "must be a stable alphanumeric id using optional hyphens or underscores");
  }
  return id;
}

function parseProjectId(value: unknown): string {
  const projectId = nonEmptyString(value, "projectId");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(projectId)) {
    fail("projectId", "must be a lowercase slug of at most 64 characters");
  }
  return projectId;
}

function parseFingerprint(value: unknown): InteriorPdfFingerprint {
  const fingerprint = record(value, "interior.fingerprint");
  exactKeys(fingerprint, "interior.fingerprint", ["algorithm", "sha256", "byteSize", "pageCount"]);
  if (fingerprint.algorithm !== "sha256") fail("interior.fingerprint.algorithm", "must equal sha256");
  const sha256 = nonEmptyString(fingerprint.sha256, "interior.fingerprint.sha256");
  if (!/^[a-f0-9]{64}$/.test(sha256)) fail("interior.fingerprint.sha256", "must be a lowercase SHA-256 digest");
  return {
    algorithm: "sha256",
    sha256,
    byteSize: safePositiveInteger(fingerprint.byteSize, "interior.fingerprint.byteSize"),
    pageCount: safePositiveInteger(fingerprint.pageCount, "interior.fingerprint.pageCount"),
  };
}

function parseProfile(value: unknown): CoverProjectV1["profile"] {
  const profile = record(value, "profile");
  exactKeys(profile, "profile", ["id", "ruleVersion"]);
  if (profile.id !== "lulu-pocketbook-paperback") fail("profile.id", `unsupported profile: ${String(profile.id)}`);
  return { id: profile.id, ruleVersion: nonEmptyString(profile.ruleVersion, "profile.ruleVersion") };
}

function parseBase(project: Record<string, unknown>): CoverProjectBase {
  const profile = parseProfile(project.profile);
  const interior = record(project.interior, "interior");
  exactKeys(interior, "interior", ["sourcePath", "fingerprint"]);
  const fingerprint = parseFingerprint(interior.fingerprint);
  const minimumPageCount = getLayoutProfile(profile.id).minimumPageCount;
  if (fingerprint.pageCount < minimumPageCount) {
    fail("interior.fingerprint.pageCount", `must be at least ${minimumPageCount} for ${profile.id}`);
  }
  return {
    projectId: parseProjectId(project.projectId),
    profile,
    interior: {
      sourcePath: nonEmptyString(interior.sourcePath, "interior.sourcePath"),
      fingerprint,
    },
  };
}

function emptyRegion(value: unknown, field: string): readonly [] {
  if (!Array.isArray(value)) fail(field, "must be an array");
  if (value.length > 0) fail(field, "must remain empty in schema v1; content elements require migration to v2");
  return [];
}

function parseContentV1(value: unknown): CoverProjectContentV1 {
  const content = record(value, "content");
  exactKeys(content, "content", ["backCover", "spine", "frontCover"]);
  return {
    backCover: emptyRegion(content.backCover, "content.backCover"),
    spine: emptyRegion(content.spine, "content.spine"),
    frontCover: emptyRegion(content.frontCover, "content.frontCover"),
  };
}

function parseFrame(value: unknown, field: string): NormalizedFrame {
  const frame = record(value, field);
  exactKeys(frame, field, ["x", "y", "width", "height"]);
  const width = finiteNumber(frame.width, `${field}.width`, 0.01, 1);
  const height = finiteNumber(frame.height, `${field}.height`, 0.01, 1);
  const x = finiteNumber(frame.x, `${field}.x`, 0, 1);
  const y = finiteNumber(frame.y, `${field}.y`, 0, 1);
  if (x + width > 1 + Number.EPSILON) fail(field, "x + width must stay inside its semantic region");
  if (y + height > 1 + Number.EPSILON) fail(field, "y + height must stay inside its semantic region");
  return { x, y, width, height };
}

function parseElementBase(element: Record<string, unknown>, field: string) {
  return {
    id: stableId(element.id, `${field}.id`),
    name: nonEmptyString(element.name, `${field}.name`),
    ...(element.role === undefined ? {} : { role: stableId(element.role, `${field}.role`) }),
    frame: parseFrame(element.frame, `${field}.frame`),
    rotationDegrees: finiteNumber(element.rotationDegrees, `${field}.rotationDegrees`, -180, 180),
    opacity: finiteNumber(element.opacity, `${field}.opacity`, 0, 1),
  };
}

function parseTextElement(element: Record<string, unknown>, field: string): CoverTextElement {
  exactAndOptionalKeys(element, field, [
    "id", "type", "name", "frame", "rotationDegrees", "opacity",
    "text", "fontFamily", "fontSizePoints", "color", "align",
  ], ["role", "runs", "fontWeight", "fontStyle", "lineHeight", "letterSpacingPoints"]);
  if (element.type !== "text") fail(`${field}.type`, "must equal text");
  const families = ["serif", "sans", "lora", "montserrat", "kalam"];
  if (!families.includes(String(element.fontFamily))) fail(`${field}.fontFamily`, "must be serif, sans, lora, montserrat, or kalam");
  const aligns = ["left", "center", "right", "justify"];
  if (!aligns.includes(String(element.align))) fail(`${field}.align`, "must be left, center, right, or justify");
  const color = nonEmptyString(element.color, `${field}.color`);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail(`${field}.color`, "must be a six-digit hex color");
  const fontWeight = element.fontWeight === undefined ? undefined : parseFontWeight(element.fontWeight, `${field}.fontWeight`);
  const fontStyle = element.fontStyle === undefined ? undefined : parseFontStyle(element.fontStyle, `${field}.fontStyle`);
  const runs = element.runs === undefined ? undefined : parseTextRuns(element.runs, `${field}.runs`);
  return {
    ...parseElementBase(element, field),
    type: "text",
    text: typeof element.text === "string" ? element.text : fail(`${field}.text`, "must be a string"),
    ...(runs ? { runs } : {}),
    fontFamily: element.fontFamily as CoverTextElement["fontFamily"],
    ...(fontWeight ? { fontWeight } : {}),
    ...(fontStyle ? { fontStyle } : {}),
    fontSizePoints: finiteNumber(element.fontSizePoints, `${field}.fontSizePoints`, 4, 200),
    ...(element.lineHeight === undefined ? {} : { lineHeight: finiteNumber(element.lineHeight, `${field}.lineHeight`, 0.8, 3) }),
    ...(element.letterSpacingPoints === undefined ? {} : { letterSpacingPoints: finiteNumber(element.letterSpacingPoints, `${field}.letterSpacingPoints`, -2, 10) }),
    color: color.toLowerCase(),
    align: element.align as CoverTextElement["align"],
  };
}

function parseFontWeight(value: unknown, field: string): 400 | 600 | 700 {
  if (value !== 400 && value !== 600 && value !== 700) fail(field, "must be 400, 600, or 700");
  return value;
}

function parseFontStyle(value: unknown, field: string): "normal" | "italic" {
  if (value !== "normal" && value !== "italic") fail(field, "must be normal or italic");
  return value;
}

function parseTextRuns(value: unknown, field: string): CoverTextElement["runs"] {
  if (!Array.isArray(value) || value.length === 0) fail(field, "must be a non-empty array");
  return value.map((candidate, index) => {
    const run = record(candidate, `${field}[${index}]`);
    exactAndOptionalKeys(run, `${field}[${index}]`, ["text"], ["fontWeight", "fontStyle"]);
    if (typeof run.text !== "string" || run.text.length === 0) fail(`${field}[${index}].text`, "must be non-empty");
    return {
      text: run.text,
      ...(run.fontWeight === undefined ? {} : { fontWeight: parseFontWeight(run.fontWeight, `${field}[${index}].fontWeight`) }),
      ...(run.fontStyle === undefined ? {} : { fontStyle: parseFontStyle(run.fontStyle, `${field}[${index}].fontStyle`) }),
    };
  });
}

function parseImageElement(element: Record<string, unknown>, field: string): CoverImageElement {
  exactAndOptionalKeys(element, field, [
    "id", "type", "name", "frame", "rotationDegrees", "opacity", "assetId", "fit", "alt",
  ], ["role", "bleed", "focalPoint"]);
  if (element.type !== "image") fail(`${field}.type`, "must equal image");
  if (element.fit !== "contain" && element.fit !== "cover") fail(`${field}.fit`, "must be contain or cover");
  return {
    ...parseElementBase(element, field),
    type: "image",
    assetId: stableId(element.assetId, `${field}.assetId`),
    fit: element.fit,
    alt: typeof element.alt === "string" ? element.alt : fail(`${field}.alt`, "must be a string"),
    ...(element.focalPoint === undefined ? {} : { focalPoint: parseFocalPoint(element.focalPoint, `${field}.focalPoint`) }),
    ...(element.bleed === undefined ? {} : { bleed: element.bleed === true ? true : element.bleed === false ? false : fail(`${field}.bleed`, "must be boolean") }),
  };
}

function parseFocalPoint(value: unknown, field: string): Readonly<{ x: number; y: number }> {
  const point = record(value, field);
  exactKeys(point, field, ["x", "y"]);
  return {
    x: finiteNumber(point.x, `${field}.x`, 0, 1),
    y: finiteNumber(point.y, `${field}.y`, 0, 1),
  };
}

function parseReservedAreaElement(element: Record<string, unknown>, field: string): CoverReservedAreaElement {
  exactAndOptionalKeys(
    element,
    field,
    ["id", "type", "name", "frame", "rotationDegrees", "opacity"],
    ["role"],
  );
  if (element.type !== "reservedArea") fail(`${field}.type`, "must equal reservedArea");
  return { ...parseElementBase(element, field), type: "reservedArea" };
}

function parseElement(value: unknown, field: string): CoverElement {
  const element = record(value, field);
  if (element.type === "text") return parseTextElement(element, field);
  if (element.type === "image") return parseImageElement(element, field);
  if (element.type === "reservedArea") return parseReservedAreaElement(element, field);
  return fail(`${field}.type`, `unsupported element type: ${String(element.type)}`);
}

function parseContentV2(value: unknown): CoverContent {
  const content = record(value, "content");
  exactKeys(content, "content", ["backCover", "spine", "frontCover"]);
  const parsed = {} as Record<CoverRegionId, readonly CoverElement[]>;
  for (const region of ["backCover", "spine", "frontCover"] as const) {
    const elements = content[region];
    if (!Array.isArray(elements)) fail(`content.${region}`, "must be an array");
    parsed[region] = elements.map((element, index) => parseElement(element, `content.${region}[${index}]`));
  }
  const ids = Object.values(parsed).flat().map((element) => element.id);
  if (new Set(ids).size !== ids.length) fail("content", "element ids must be unique across all regions");
  return parsed;
}

function parseAsset(value: unknown, index: number): EmbeddedCoverAsset {
  const field = `assets[${index}]`;
  const asset = record(value, field);
  exactKeys(asset, field, ["id", "fileName", "mediaType", "sha256", "dataUrl"]);
  if (asset.mediaType !== "image/png" && asset.mediaType !== "image/jpeg" && asset.mediaType !== "image/webp") {
    fail(`${field}.mediaType`, "must be image/png, image/jpeg, or image/webp");
  }
  const sha256 = nonEmptyString(asset.sha256, `${field}.sha256`);
  if (!/^[a-f0-9]{64}$/.test(sha256)) fail(`${field}.sha256`, "must be a lowercase SHA-256 digest");
  const dataUrl = nonEmptyString(asset.dataUrl, `${field}.dataUrl`);
  const prefix = `data:${asset.mediaType};base64,`;
  if (!dataUrl.startsWith(prefix) || !/^[A-Za-z0-9+/]*={0,2}$/.test(dataUrl.slice(prefix.length))) {
    fail(`${field}.dataUrl`, "must be a matching base64 data URL");
  }
  return {
    id: stableId(asset.id, `${field}.id`),
    fileName: nonEmptyString(asset.fileName, `${field}.fileName`),
    mediaType: asset.mediaType,
    sha256,
    dataUrl,
  };
}

function validateV1(project: Record<string, unknown>): CoverProjectV1 {
  exactKeys(project, "project", ["schemaVersion", "projectId", "profile", "interior", "content"]);
  return { schemaVersion: 1, ...parseBase(project), content: parseContentV1(project.content) };
}

function validateV2(project: Record<string, unknown>): CoverProjectV2 {
  exactKeys(project, "project", ["schemaVersion", "projectId", "profile", "interior", "assets", "content"]);
  if (!Array.isArray(project.assets)) fail("assets", "must be an array");
  const assets = project.assets.map(parseAsset);
  const assetIds = assets.map((asset) => asset.id);
  if (new Set(assetIds).size !== assetIds.length) fail("assets", "asset ids must be unique");
  const content = parseContentV2(project.content);
  const knownAssets = new Set(assetIds);
  for (const element of Object.values(content).flat()) {
    if (element.type === "image" && !knownAssets.has(element.assetId)) fail("content", `unknown assetId: ${element.assetId}`);
  }
  return { schemaVersion: 2, ...parseBase(project), assets, content };
}

export function validateCoverProject(value: unknown): CoverProject {
  const project = record(value, "project");
  if (!("schemaVersion" in project)) fail("schemaVersion", "is required");
  if (project.schemaVersion === 1) return validateV1(project);
  if (project.schemaVersion === 2) return validateV2(project);
  throw new CoverProjectError(
    "UNSUPPORTED_SCHEMA_VERSION",
    `Unsupported cover project schemaVersion: ${String(project.schemaVersion)}`,
    "schemaVersion",
  );
}

export function parseCoverProject(json: string): CoverProject {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw new CoverProjectError("INVALID_JSON", "Cover project is not valid JSON", null, error);
  }
  return validateCoverProject(value);
}

export function serializeCoverProject(project: CoverProject): string {
  return `${JSON.stringify(validateCoverProject(project), null, 2)}\n`;
}

export function migrateCoverProjectV1ToV2(projectInput: CoverProjectV1): CoverProjectV2 {
  const project = validateCoverProject(projectInput);
  if (project.schemaVersion !== 1) fail("schemaVersion", "migration requires a v1 project");
  return validateV2({
    ...project,
    schemaVersion: 2,
    assets: [],
    content: { backCover: [], spine: [], frontCover: [] },
  });
}

export function migrateCoverProjectToLatest(projectInput: CoverProject): LatestCoverProject {
  const project = validateCoverProject(projectInput);
  return project.schemaVersion === 1 ? migrateCoverProjectV1ToV2(project) : project;
}

export function createCoverProject(input: CreateCoverProjectInput): LatestCoverProject {
  const profile = getLayoutProfile(input.profileId);
  return validateV2({
    schemaVersion: 2,
    projectId: input.projectId,
    profile: { id: profile.id, ruleVersion: profile.ruleVersion },
    interior: { sourcePath: input.sourcePath, fingerprint: input.fingerprint },
    assets: [],
    content: { backCover: [], spine: [], frontCover: [] },
  });
}

const POINTS_PER_INCH = 72;
const MILLIMETERS_PER_INCH = 25.4;
/** Accept the documented 108 × 175 mm interior alongside Lulu's rounded inch labels. */
const PROFILE_PAGE_SIZE_TOLERANCE_POINTS = (0.5 / MILLIMETERS_PER_INCH) * POINTS_PER_INCH;

function isCompleteInspection(
  currentInterior: InteriorPdfInspection | InteriorPdfFingerprint,
): currentInterior is InteriorPdfInspection {
  return "fingerprint" in currentInterior;
}

export function assessCoverProjectFreshness(
  projectInput: CoverProject,
  currentInterior: InteriorPdfInspection | InteriorPdfFingerprint,
): CoverProjectFreshness {
  const project = validateCoverProject(projectInput);
  const hasInspection = isCompleteInspection(currentInterior);
  const inspection = hasInspection ? currentInterior : null;
  const currentFingerprint: InteriorPdfFingerprint = hasInspection ? currentInterior.fingerprint : currentInterior;
  const currentProfile = getLayoutProfile(project.profile.id);

  const artifactReasons: CoverProjectArtifactChangeReason[] = [];
  if (project.interior.fingerprint.sha256 !== currentFingerprint.sha256) artifactReasons.push("sha256-changed");
  if (project.interior.fingerprint.byteSize !== currentFingerprint.byteSize) artifactReasons.push("byte-size-changed");

  const coverReasons: CoverProjectStaleReason[] = [];
  if (project.interior.fingerprint.pageCount !== currentFingerprint.pageCount) coverReasons.push("page-count-changed");
  if (inspection) {
    if (!inspection.uniformPageSize) coverReasons.push("mixed-page-sizes");
    const expectedWidthPoints = currentProfile.trimWidthIn * POINTS_PER_INCH;
    const expectedHeightPoints = currentProfile.interiorTrimHeightIn * POINTS_PER_INCH;
    if (inspection.pages.some((page) => (
      Math.abs(page.widthPoints - expectedWidthPoints) > PROFILE_PAGE_SIZE_TOLERANCE_POINTS
      || Math.abs(page.heightPoints - expectedHeightPoints) > PROFILE_PAGE_SIZE_TOLERANCE_POINTS
    ))) coverReasons.push("page-size-incompatible");
  }
  if (project.profile.ruleVersion !== currentProfile.ruleVersion) coverReasons.push("profile-rule-version-changed");

  const artifact = artifactReasons.length === 0
    ? { status: "exact" as const, reasons: [] }
    : { status: "changed" as const, reasons: artifactReasons };
  if (coverReasons.length > 0) {
    return { status: "stale", artifact, cover: { status: "stale", reasons: coverReasons } };
  }
  if (artifact.status === "changed") {
    return inspection
      ? { status: "artifact-changed", artifact, cover: { status: "compatible", reasons: [] } }
      : {
          status: "artifact-changed",
          artifact,
          cover: { status: "unverified", reasons: ["page-sizes-unavailable"] },
        };
  }
  return { status: "current", artifact, cover: { status: "compatible", reasons: [] } };
}
