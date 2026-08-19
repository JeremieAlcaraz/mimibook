import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { computeCoverGeometry } from "../domain/coverGeometry";
import type { InteriorPdfFingerprint, InteriorPdfInspection } from "../io/inspectInteriorPdf";
import {
  COVER_PROJECT_SCHEMA_VERSION,
  CoverProjectError,
  assessCoverProjectFreshness,
  createCoverProject,
  migrateCoverProjectToLatest,
  migrateCoverProjectV1ToV2,
  parseCoverProject,
  serializeCoverProject,
  validateCoverProject,
  type CoverProject,
} from "./coverProject";

const FIXTURE_PATH = resolve(process.cwd(), "tests/fixtures/projects/cover-project-v1.json");
const V2_FIXTURE_PATH = resolve(process.cwd(), "tests/fixtures/projects/cover-project-v2.json");
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function fingerprint(overrides: Partial<InteriorPdfFingerprint> = {}): InteriorPdfFingerprint {
  return {
    algorithm: "sha256",
    sha256: SHA_A,
    byteSize: 1_234_567,
    pageCount: 204,
    ...overrides,
  };
}

function project(overrides: Partial<Parameters<typeof createCoverProject>[0]> = {}): CoverProject {
  return createCoverProject({
    projectId: "le-monde-va-vite-pas-nous-cover",
    profileId: "lulu-pocketbook-paperback",
    sourcePath: "releases/v1/interior.pdf",
    fingerprint: fingerprint(),
    ...overrides,
  });
}

function expectProjectError(action: () => unknown, code: string, field?: string): void {
  try {
    action();
    throw new Error("Expected cover project validation to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(CoverProjectError);
    expect((error as CoverProjectError).code).toBe(code);
    if (field !== undefined) expect((error as CoverProjectError).field).toBe(field);
  }
}

describe("versioned cover project schemas", () => {
  it("creates a canonical project from the printer profile and interior fingerprint", () => {
    expect(project()).toEqual({
      schemaVersion: COVER_PROJECT_SCHEMA_VERSION,
      projectId: "le-monde-va-vite-pas-nous-cover",
      profile: {
        id: "lulu-pocketbook-paperback",
        ruleVersion: "lulu-personalized-template-2026-08",
      },
      interior: {
        sourcePath: "releases/v1/interior.pdf",
        fingerprint: fingerprint(),
      },
      assets: [],
      content: {
        backCover: [],
        spine: [],
        frontCover: [],
      },
    });
  });

  it("loads the checked-in v1 fixture and round-trips to stable canonical JSON", async () => {
    const source = await readFile(FIXTURE_PATH, "utf8");
    const first = parseCoverProject(source);
    const serialized = serializeCoverProject(first);
    const second = parseCoverProject(serialized);

    expect(second).toEqual(first);
    expect(serialized).toBe(source);
    expect(serializeCoverProject(second)).toBe(serialized);
    expect(serialized.endsWith("\n")).toBe(true);
  });

  it("loads and round-trips text, image assets, and layer order in schema v2", async () => {
    const source = await readFile(V2_FIXTURE_PATH, "utf8");
    const parsed = parseCoverProject(source);

    expect(parsed.schemaVersion).toBe(2);
    if (parsed.schemaVersion !== 2) throw new Error("Expected v2 fixture");
    expect(parsed.assets).toHaveLength(1);
    expect(parsed.content.frontCover.map((element) => element.id)).toEqual(["cover-art", "cover-title"]);
    expect(serializeCoverProject(parsed)).toBe(source);
  });

  it("migrates v1 to v2 without mutating the source project", async () => {
    const v1 = parseCoverProject(await readFile(FIXTURE_PATH, "utf8"));
    if (v1.schemaVersion !== 1) throw new Error("Expected v1 fixture");
    const before = serializeCoverProject(v1);
    const migrated = migrateCoverProjectV1ToV2(v1);

    expect(migrated).toMatchObject({ schemaVersion: 2, assets: [], content: { backCover: [], spine: [], frontCover: [] } });
    expect(migrateCoverProjectToLatest(v1)).toEqual(migrated);
    expect(serializeCoverProject(v1)).toBe(before);
  });

  it("rejects duplicate element ids and unknown image asset references", async () => {
    const parsed = parseCoverProject(await readFile(V2_FIXTURE_PATH, "utf8"));
    if (parsed.schemaVersion !== 2) throw new Error("Expected v2 fixture");
    const duplicate = {
      ...parsed,
      content: { ...parsed.content, backCover: [{ ...parsed.content.frontCover[1] }] },
    };
    expectProjectError(() => validateCoverProject(duplicate), "INVALID_PROJECT", "content");

    const unknownAsset = {
      ...parsed,
      content: {
        ...parsed.content,
        frontCover: parsed.content.frontCover.map((element) => element.type === "image" ? { ...element, assetId: "missing" } : element),
      },
    };
    expectProjectError(() => validateCoverProject(unknownAsset), "INVALID_PROJECT", "content");
  });

  it("rejects invalid JSON with a stable code", () => {
    expectProjectError(() => parseCoverProject("{not-json"), "INVALID_JSON");
  });

  it("rejects a missing schema version as an invalid project", () => {
    const { schemaVersion: _, ...value } = project();
    expectProjectError(() => validateCoverProject(value), "INVALID_PROJECT", "schemaVersion");
  });

  it.each([0, 3, 99])("rejects unsupported schema version %s explicitly", (schemaVersion) => {
    const value = { ...project(), schemaVersion };
    expectProjectError(() => validateCoverProject(value), "UNSUPPORTED_SCHEMA_VERSION", "schemaVersion");
  });

  it.each([
    ["project", { ...project(), unexpected: true }],
    ["profile", { ...project(), profile: { ...project().profile, trimWidth: 4.25 } }],
    ["interior", { ...project(), interior: { ...project().interior, pageCount: 204 } }],
    ["interior.fingerprint", {
      ...project(),
      interior: {
        ...project().interior,
        fingerprint: { ...project().interior.fingerprint, title: "not canonical" },
      },
    }],
  ])("rejects unknown fields under %s", (field, value) => {
    expectProjectError(() => validateCoverProject(value), "INVALID_PROJECT", field);
  });

  it.each([
    ["projectId", { ...project(), projectId: "Invalid Project ID" }],
    ["profile.id", { ...project(), profile: { ...project().profile, id: "other-printer" } }],
    ["interior.sourcePath", { ...project(), interior: { ...project().interior, sourcePath: "" } }],
    ["interior.fingerprint.sha256", {
      ...project(),
      interior: { ...project().interior, fingerprint: fingerprint({ sha256: "ABC" }) },
    }],
    ["interior.fingerprint.byteSize", {
      ...project(),
      interior: { ...project().interior, fingerprint: fingerprint({ byteSize: 0 }) },
    }],
    ["interior.fingerprint.pageCount", {
      ...project(),
      interior: { ...project().interior, fingerprint: fingerprint({ pageCount: 204.5 }) },
    }],
    ["interior.fingerprint.pageCount", {
      ...project(),
      interior: { ...project().interior, fingerprint: fingerprint({ pageCount: 31 }) },
    }],
  ])("rejects invalid canonical field %s", (field, value) => {
    expectProjectError(() => validateCoverProject(value), "INVALID_PROJECT", field);
  });

  it.each(["backCover", "spine", "frontCover"] as const)(
    "rejects an untyped %s element",
    (region) => {
      const value = {
        ...project(),
        content: { ...project().content, [region]: [{ x: 12, width: 300 }] },
      };
      expectProjectError(() => validateCoverProject(value), "INVALID_PROJECT", `content.${region}[0].type`);
    },
  );

  it("persists no derived physical geometry as canonical project state", () => {
    const serialized = serializeCoverProject(project());
    for (const forbidden of [
      "spineWidth",
      "canvasWidth",
      "canvasHeight",
      "guides",
      "safeAreas",
      "coverCoordinates",
    ]) expect(serialized).not.toContain(forbidden);

    const parsed = parseCoverProject(serialized);
    const geometry = computeCoverGeometry(parsed.profile.id, parsed.interior.fingerprint.pageCount);
    expect(geometry.canvas.width.points).toBeGreaterThan(0);
    expect(geometry.canvas.height.points).toBe(512.64);
  });
});

function inspection(
  fingerprintOverrides: Partial<InteriorPdfFingerprint> = {},
  sizes?: Array<[number, number]>,
): InteriorPdfInspection {
  const currentFingerprint = fingerprint(fingerprintOverrides);
  const pageSizes = sizes ?? Array.from(
    { length: currentFingerprint.pageCount },
    () => [306, 495] as [number, number],
  );
  const pages = pageSizes.map(([widthPoints, heightPoints], index) => ({
    pageNumber: index + 1,
    widthPoints,
    heightPoints,
    widthInches: widthPoints / 72,
    heightInches: heightPoints / 72,
    widthMillimeters: (widthPoints / 72) * 25.4,
    heightMillimeters: (heightPoints / 72) * 25.4,
    rotationDegrees: 0,
  }));
  const first = pages[0]!;
  return {
    schemaVersion: 1,
    sourcePath: "/tmp/interior.pdf",
    fingerprint: currentFingerprint,
    pages,
    uniformPageSize: pages.every((page) => (
      page.widthPoints === first.widthPoints && page.heightPoints === first.heightPoints
    )),
    metadata: {
      title: null,
      author: null,
      subject: null,
      creator: null,
      producer: null,
      keywords: null,
      creationDate: null,
      modificationDate: null,
    },
  };
}

describe("assessCoverProjectFreshness", () => {
  const exactArtifact = { status: "exact", reasons: [] } as const;

  it("is current for an exact artifact even when the source locator changes", () => {
    const relocated = {
      ...project(),
      interior: { ...project().interior, sourcePath: "/another/machine/interior.pdf" },
    };
    expect(assessCoverProjectFreshness(relocated, fingerprint())).toEqual({
      status: "current",
      artifact: exactArtifact,
      cover: { status: "compatible", reasons: [] },
    });
  });

  it("separates an exact artifact change from compatible cover geometry", () => {
    expect(assessCoverProjectFreshness(project(), inspection({ sha256: SHA_B }))).toEqual({
      status: "artifact-changed",
      artifact: { status: "changed", reasons: ["sha256-changed"] },
      cover: { status: "compatible", reasons: [] },
    });
  });

  it("accepts the documented metric Pocket interior within the profile tolerance", () => {
    const metricPocket = Array.from({ length: 204 }, () => [
      (108 / 25.4) * 72,
      (175 / 25.4) * 72,
    ] as [number, number]);
    expect(assessCoverProjectFreshness(project(), inspection({ sha256: SHA_B }, metricPocket))).toEqual({
      status: "artifact-changed",
      artifact: { status: "changed", reasons: ["sha256-changed"] },
      cover: { status: "compatible", reasons: [] },
    });
  });

  it("keeps compatibility unverified when only a changed fingerprint is available", () => {
    expect(assessCoverProjectFreshness(project(), fingerprint({ sha256: SHA_B }))).toEqual({
      status: "artifact-changed",
      artifact: { status: "changed", reasons: ["sha256-changed"] },
      cover: { status: "unverified", reasons: ["page-sizes-unavailable"] },
    });
  });

  it("reports artifact and cover changes independently and deterministically", () => {
    const result = assessCoverProjectFreshness(project(), inspection({
      sha256: SHA_B,
      byteSize: 2_000_000,
      pageCount: 205,
    }));

    expect(result).toEqual({
      status: "stale",
      artifact: { status: "changed", reasons: ["sha256-changed", "byte-size-changed"] },
      cover: { status: "stale", reasons: ["page-count-changed"] },
    });
  });

  it("marks incompatible or mixed physical page sizes as cover-stale", () => {
    const incompatibleSizes = Array.from({ length: 204 }, () => [306, 500] as [number, number]);
    expect(assessCoverProjectFreshness(project(), inspection({ sha256: SHA_B }, incompatibleSizes))).toEqual({
      status: "stale",
      artifact: { status: "changed", reasons: ["sha256-changed"] },
      cover: { status: "stale", reasons: ["page-size-incompatible"] },
    });

    const mixedSizes = Array.from({ length: 204 }, (_, index) => (
      index === 203 ? [306, 500] : [306, 495]
    ) as [number, number]);
    expect(assessCoverProjectFreshness(project(), inspection({ sha256: SHA_B }, mixedSizes))).toEqual({
      status: "stale",
      artifact: { status: "changed", reasons: ["sha256-changed"] },
      cover: { status: "stale", reasons: ["mixed-page-sizes", "page-size-incompatible"] },
    });
  });

  it("reports a printer rule change independently from the artifact", () => {
    const staleRuleProject: CoverProject = {
      ...project(),
      profile: { ...project().profile, ruleVersion: "older-rule" },
    };

    expect(assessCoverProjectFreshness(staleRuleProject, fingerprint())).toEqual({
      status: "stale",
      artifact: exactArtifact,
      cover: { status: "stale", reasons: ["profile-rule-version-changed"] },
    });
  });

  it("accepts the complete interior inspection shape produced by #160", () => {
    expect(assessCoverProjectFreshness(project(), inspection())).toEqual({
      status: "current",
      artifact: exactArtifact,
      cover: { status: "compatible", reasons: [] },
    });
  });
});
