import { getLayoutProfile, type LayoutProfileId } from "../domain/layoutProfile";
import type { InteriorPdfFingerprint, InteriorPdfInspection } from "../io/inspectInteriorPdf";

export const COVER_PROJECT_SCHEMA_VERSION = 1 as const;

export type CoverRegionId = "backCover" | "spine" | "frontCover";

/**
 * V1 establishes semantic content ownership without anticipating #164's
 * element/editor contract. Non-empty region arrays require a future schema
 * version and an explicit migration.
 */
export interface CoverProjectContentV1 {
  readonly backCover: readonly [];
  readonly spine: readonly [];
  readonly frontCover: readonly [];
}

export interface CoverProjectV1 {
  readonly schemaVersion: typeof COVER_PROJECT_SCHEMA_VERSION;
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
  readonly content: CoverProjectContentV1;
}

export type CoverProject = CoverProjectV1;

export type CoverProjectErrorCode =
  | "INVALID_JSON"
  | "INVALID_PROJECT"
  | "UNSUPPORTED_SCHEMA_VERSION";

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

export type CoverProjectStaleReason =
  | "sha256-changed"
  | "byte-size-changed"
  | "page-count-changed"
  | "profile-rule-version-changed";

export type CoverProjectFreshness =
  | Readonly<{ status: "current"; reasons: readonly [] }>
  | Readonly<{ status: "stale"; reasons: readonly CoverProjectStaleReason[] }>;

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
  const expected = new Set(keys);
  const unknown = Object.keys(value).filter((key) => !expected.has(key));
  const missing = keys.filter((key) => !(key in value));
  if (unknown.length > 0) fail(field, `unknown field(s): ${unknown.join(", ")}`);
  if (missing.length > 0) fail(field, `missing field(s): ${missing.join(", ")}`);
}

function nonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.includes("\0")) {
    fail(field, "must be a non-empty string without NUL characters");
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
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    fail("interior.fingerprint.sha256", "must be a lowercase SHA-256 digest");
  }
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
  if (profile.id !== "lulu-pocketbook-paperback") {
    fail("profile.id", `unsupported profile: ${String(profile.id)}`);
  }
  return {
    id: profile.id,
    ruleVersion: nonEmptyString(profile.ruleVersion, "profile.ruleVersion"),
  };
}

function emptyRegion(value: unknown, field: string): readonly [] {
  if (!Array.isArray(value)) fail(field, "must be an array");
  if (value.length > 0) fail(field, "must remain empty in schema v1; content elements require a migration");
  return [];
}

function parseContent(value: unknown): CoverProjectContentV1 {
  const content = record(value, "content");
  exactKeys(content, "content", ["backCover", "spine", "frontCover"]);
  return {
    backCover: emptyRegion(content.backCover, "content.backCover"),
    spine: emptyRegion(content.spine, "content.spine"),
    frontCover: emptyRegion(content.frontCover, "content.frontCover"),
  };
}

export function validateCoverProject(value: unknown): CoverProject {
  const project = record(value, "project");
  if (!("schemaVersion" in project)) fail("schemaVersion", "is required");
  if (project.schemaVersion !== COVER_PROJECT_SCHEMA_VERSION) {
    throw new CoverProjectError(
      "UNSUPPORTED_SCHEMA_VERSION",
      `Unsupported cover project schemaVersion: ${String(project.schemaVersion)}`,
      "schemaVersion",
    );
  }
  exactKeys(project, "project", ["schemaVersion", "projectId", "profile", "interior", "content"]);

  const profile = parseProfile(project.profile);
  const interior = record(project.interior, "interior");
  exactKeys(interior, "interior", ["sourcePath", "fingerprint"]);
  const fingerprint = parseFingerprint(interior.fingerprint);
  const minimumPageCount = getLayoutProfile(profile.id).minimumPageCount;
  if (fingerprint.pageCount < minimumPageCount) {
    fail("interior.fingerprint.pageCount", `must be at least ${minimumPageCount} for ${profile.id}`);
  }

  return {
    schemaVersion: COVER_PROJECT_SCHEMA_VERSION,
    projectId: parseProjectId(project.projectId),
    profile,
    interior: {
      sourcePath: nonEmptyString(interior.sourcePath, "interior.sourcePath"),
      fingerprint,
    },
    content: parseContent(project.content),
  };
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
  const canonical = validateCoverProject(project);
  return `${JSON.stringify(canonical, null, 2)}\n`;
}

export function createCoverProject(input: CreateCoverProjectInput): CoverProject {
  const profile = getLayoutProfile(input.profileId);
  return validateCoverProject({
    schemaVersion: COVER_PROJECT_SCHEMA_VERSION,
    projectId: input.projectId,
    profile: {
      id: profile.id,
      ruleVersion: profile.ruleVersion,
    },
    interior: {
      sourcePath: input.sourcePath,
      fingerprint: input.fingerprint,
    },
    content: {
      backCover: [],
      spine: [],
      frontCover: [],
    },
  });
}

export function assessCoverProjectFreshness(
  projectInput: CoverProject,
  currentInterior: InteriorPdfInspection | InteriorPdfFingerprint,
): CoverProjectFreshness {
  const project = validateCoverProject(projectInput);
  const currentFingerprint = "fingerprint" in currentInterior ? currentInterior.fingerprint : currentInterior;
  const currentProfile = getLayoutProfile(project.profile.id);
  const reasons: CoverProjectStaleReason[] = [];

  if (project.interior.fingerprint.sha256 !== currentFingerprint.sha256) reasons.push("sha256-changed");
  if (project.interior.fingerprint.byteSize !== currentFingerprint.byteSize) reasons.push("byte-size-changed");
  if (project.interior.fingerprint.pageCount !== currentFingerprint.pageCount) reasons.push("page-count-changed");
  if (project.profile.ruleVersion !== currentProfile.ruleVersion) reasons.push("profile-rule-version-changed");

  return reasons.length === 0
    ? { status: "current", reasons: [] }
    : { status: "stale", reasons };
}
