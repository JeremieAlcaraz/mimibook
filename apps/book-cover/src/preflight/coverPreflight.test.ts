import { describe, expect, it } from "vitest";

import { generateCoverPdf } from "../export/generateCoverPdf";
import type { InteriorPdfFingerprint, InteriorPdfInspection } from "../io/inspectInteriorPdf";
import { createCoverProject, type CoverProject } from "../project/coverProject";
import { preflightCoverPdf } from "./coverPreflight";

const SHA_A = "a".repeat(64);

function inspection(overrides: Partial<InteriorPdfFingerprint> = {}): InteriorPdfInspection {
  const fingerprint: InteriorPdfFingerprint = {
    algorithm: "sha256",
    sha256: SHA_A,
    byteSize: 1234,
    pageCount: 204,
    ...overrides,
  };
  const pages = Array.from({ length: fingerprint.pageCount }, (_, index) => ({
    pageNumber: index + 1,
    widthPoints: 306,
    heightPoints: 495,
    widthInches: 4.25,
    heightInches: 6.875,
    widthMillimeters: 107.95,
    heightMillimeters: 174.625,
    rotationDegrees: 0,
  }));
  return {
    schemaVersion: 1,
    sourcePath: "/tmp/interior.pdf",
    fingerprint,
    pages,
    uniformPageSize: true,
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

function project(): CoverProject {
  return createCoverProject({
    projectId: "test-cover",
    profileId: "lulu-pocketbook-paperback",
    sourcePath: "interior.pdf",
    fingerprint: inspection().fingerprint,
  });
}

async function generatedCover(source: CoverProject) {
  return generateCoverPdf(source, { fonts: { serif: new Uint8Array(), sans: new Uint8Array() } });
}

describe("preflightCoverPdf", () => {
  it("accepts a fresh, readable cover with matching geometry", async () => {
    const source = project();
    const report = await preflightCoverPdf(source, inspection(), await generatedCover(source));

    expect(report.valid).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.checks.map(({ id }) => id)).toEqual(expect.arrayContaining([
      "freshness.cover",
      "document.mediaBox",
      "security.pdf-readable",
      "security.not-encrypted",
    ]));
  });

  it("blocks a project whose interior pagination changed", async () => {
    const source = project();
    const report = await preflightCoverPdf(
      source,
      inspection({ pageCount: 205, sha256: "b".repeat(64) }),
      await generatedCover(source),
    );

    expect(report.valid).toBe(false);
    expect(report.freshness.cover.status).toBe("stale");
    expect(report.errors.map(({ id }) => id)).toEqual(expect.arrayContaining([
      "freshness.cover",
      "document.mediaBox",
    ]));
  });

  it("reports a compatible artifact replacement as a warning, not a geometry failure", async () => {
    const source = project();
    const report = await preflightCoverPdf(
      source,
      inspection({ sha256: "b".repeat(64), byteSize: 5678 }),
      await generatedCover(source),
    );

    expect(report.valid).toBe(false);
    expect(report.freshness.status).toBe("artifact-changed");
    expect(report.warnings.map(({ id }) => id)).toContain("freshness.artifact");
    expect(report.errors.map(({ id }) => id)).toContain("document.interiorFingerprint");
  });
});
