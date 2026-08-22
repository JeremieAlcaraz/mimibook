import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";

import {
  LuluCoverTemplateReferenceError,
  loadLuluCoverTemplateReference,
  parseLuluCoverTemplateReference,
  type LuluCoverTemplateReference,
} from "./coverTemplateReference";
import { validateLuluCoverTemplate } from "./validateCoverTemplate";

const REFERENCE_PATH = resolve(
  process.cwd(),
  "tests/fixtures/lulu/pocketbook-paperback-204-cream-glossy.json",
);
const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "lulu-cover-template-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function coverFixture(sizes: Array<[number, number]> = [[667.4, 512.64]]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const size of sizes) pdf.addPage(size);
  return pdf.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

function withFixtureIdentity(
  reference: LuluCoverTemplateReference,
  bytes: Uint8Array,
): LuluCoverTemplateReference {
  return {
    ...reference,
    file: {
      ...reference.file,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byteSize: bytes.byteLength,
    },
  };
}

async function writePdf(bytes: Uint8Array): Promise<string> {
  const path = join(await temporaryDirectory(), "cover-template.pdf");
  await writeFile(path, bytes);
  return path;
}

function failedIds(report: Awaited<ReturnType<typeof validateLuluCoverTemplate>>): string[] {
  return report.checks.filter((check) => !check.passed).map((check) => check.id);
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("Lulu personalized cover template reference", () => {
  it("loads the audited 204-page product provenance without a local path or personal data", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);

    expect(reference).toMatchObject({
      schemaVersion: 1,
      profile: "lulu-pocketbook-paperback",
      interiorPageCount: 204,
      source: {
        productType: "Print Book",
        bookSize: "Pocket Book",
        bindingType: "Paperback Perfect Bound",
        interiorColor: "Standard Black & White",
        paperType: "60# Cream — Uncoated",
        coverFinish: "Glossy",
      },
      file: {
        sha256: "bd699870408e9d966d036552629ff938ee8bd662cfe00a9110298a0ebd4949a2",
        pageCount: 1,
        encrypted: false,
      },
    });
    expect(reference.observed.barcode).toEqual({
      symbolInches: { width: 2, height: 1.2, minimumTrimEdgeInset: 0.25 },
      clearanceInches: { width: 3.622, height: 1.26 },
      clearanceMillimeters: { width: 92, height: 32 },
      bottomInsetFromBleedEdgeInches: 0.5,
      spineInsetFromTrimInches: 0.5,
    });
    expect(JSON.stringify(reference)).not.toContain("/Users/");
  });

  it.each([
    [{ schemaVersion: 2 }, "schemaVersion"],
    [{ schemaVersion: 1, id: "incomplete" }, "profile"],
  ])("rejects an invalid reference %#", (value, message) => {
    expect(() => parseLuluCoverTemplateReference(value)).toThrow(LuluCoverTemplateReferenceError);
    expect(() => parseLuluCoverTemplateReference(value)).toThrow(message);
  });
});

describe("validateLuluCoverTemplate", () => {
  it("passes a one-page template matching the audited MediaBox and geometry", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);
    const bytes = await coverFixture();
    const report = await validateLuluCoverTemplate(await writePdf(bytes), withFixtureIdentity(reference, bytes));

    expect(report.valid).toBe(true);
    expect(report.interiorPageCount).toBe(204);
    expect(report.checks).toHaveLength(31);
    expect(failedIds(report)).toEqual([]);
  });

  it("fails identity explicitly when the bytes do not match the audited template", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);
    const bytes = await coverFixture();
    const report = await validateLuluCoverTemplate(await writePdf(bytes), reference);

    expect(report.valid).toBe(false);
    expect(failedIds(report)).toEqual(expect.arrayContaining(["identity.sha256", "identity.byteSize"]));
    expect(failedIds(report)).not.toContain("geometry.canvas.mediaBoxHeight");
  });

  it("fails the document and geometry checks clearly for the wrong MediaBox", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);
    const bytes = await coverFixture([[667.4, 513]]);
    const report = await validateLuluCoverTemplate(await writePdf(bytes), withFixtureIdentity(reference, bytes));

    expect(report.valid).toBe(false);
    expect(failedIds(report)).toContain("document.mediaBox.height");
    expect(failedIds(report)).not.toContain("document.mediaBox.width");
  });

  it("rejects a two-page file as a print-cover template", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);
    const bytes = await coverFixture([[667.4, 512.64], [667.4, 512.64]]);
    const report = await validateLuluCoverTemplate(await writePdf(bytes), withFixtureIdentity(reference, bytes));

    expect(report.valid).toBe(false);
    expect(failedIds(report)).toContain("document.pageCount");
  });

  it("detects stale 204-page observations when a different interior page count is claimed", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);
    const bytes = await coverFixture();
    const mismatchedReference: LuluCoverTemplateReference = {
      ...withFixtureIdentity(reference, bytes),
      interiorPageCount: 205,
    };
    const report = await validateLuluCoverTemplate(await writePdf(bytes), mismatchedReference);

    expect(report.valid).toBe(false);
    expect(failedIds(report)).toEqual(expect.arrayContaining([
      "geometry.spine.width",
      "geometry.canvas.displayedWidth",
      "geometry.canvas.mediaBoxWidth",
      "guide.spineFrontBoundary",
      "guide.frontTrimRight",
      "guide.pdfRight",
    ]));
  });

  const realTemplatePath = process.env.LULU_COVER_TEMPLATE_204;
  const realTemplateTest = realTemplatePath ? it : it.skip;

  realTemplateTest("validates the exact downloaded Lulu template when explicitly provided", async () => {
    const reference = await loadLuluCoverTemplateReference(REFERENCE_PATH);
    const report = await validateLuluCoverTemplate(realTemplatePath!, reference);

    expect(report.valid, JSON.stringify(failedIds(report))).toBe(true);
  });
});
