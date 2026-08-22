import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
} from "pdf-lib";
import { describe, expect, it } from "vitest";

import { computeCoverGeometry } from "../domain/coverGeometry";
import type { EmbeddedCoverAsset } from "../project/coverElements";
import { createCoverProject, type CoverProjectV1, type LatestCoverProject } from "../project/coverProject";
import { CoverPdfGenerationError, generateCoverPdf, type CoverPdfFontResources } from "./generateCoverPdf";

const INTERIOR_SHA = "a".repeat(64);
const SECOND_INTERIOR_SHA = "b".repeat(64);
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const JPEG_BASE64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAIDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AIi2L3//Z";

async function fonts(): Promise<CoverPdfFontResources> {
  const bytes = await readFile(resolve("node_modules/@fontsource/ubuntu/files/ubuntu-latin-400-normal.woff"));
  return { serif: bytes, sans: bytes };
}

async function encodedAsset(
  mediaType: "image/png" | "image/jpeg",
  base64: string,
  overrides: Partial<EmbeddedCoverAsset> = {},
): Promise<EmbeddedCoverAsset> {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return {
    id: "portrait",
    fileName: mediaType === "image/png" ? "portrait.png" : "portrait.jpg",
    mediaType,
    sha256,
    dataUrl: `data:${mediaType};base64,${base64}`,
    ...overrides,
  };
}

function pngAsset(overrides: Partial<EmbeddedCoverAsset> = {}): Promise<EmbeddedCoverAsset> {
  return encodedAsset("image/png", PNG_BASE64, overrides);
}

async function project(pageCount = 204): Promise<LatestCoverProject> {
  const base = createCoverProject({
    projectId: "print-cover",
    profileId: "lulu-pocketbook-paperback",
    sourcePath: "build/interior.pdf",
    fingerprint: { algorithm: "sha256", sha256: INTERIOR_SHA, byteSize: 1_000_000, pageCount },
  });
  const asset = await pngAsset();
  return {
    ...base,
    assets: [asset],
    content: {
      backCover: [{
        id: "back-copy",
        type: "text",
        name: "Back copy",
        frame: { x: 0.1, y: 0.1, width: 0.8, height: 0.35 },
        rotationDegrees: 0,
        opacity: 1,
        text: "Une quatrième\nsur deux lignes",
        fontFamily: "serif",
        fontSizePoints: 12,
        color: "#1a2b3c",
        align: "center",
      }],
      spine: [{
        id: "spine-copy",
        type: "text",
        name: "Spine copy",
        frame: { x: 0.1, y: 0.15, width: 0.8, height: 0.7 },
        rotationDegrees: -90,
        opacity: 0.9,
        text: "Titre",
        fontFamily: "sans",
        fontSizePoints: 8,
        color: "#000000",
        align: "center",
      }],
      frontCover: [{
        id: "front-image",
        type: "image",
        name: "Front image",
        frame: { x: 0.15, y: 0.2, width: 0.7, height: 0.6 },
        rotationDegrees: 5,
        opacity: 0.8,
        assetId: asset.id,
        fit: "cover",
        alt: "Portrait",
      }],
    },
  };
}

describe("generateCoverPdf", () => {
  it("generates one integrated page with the exact computed MediaBox", async () => {
    const source = await project();
    const result = await generateCoverPdf(source, { fonts: await fonts() });
    const geometry = computeCoverGeometry(source.profile.id, source.interior.fingerprint.pageCount);
    const parsed = await PDFDocument.load(result.bytes, { updateMetadata: false });
    const page = parsed.getPage(0);

    expect(result.pageCount).toBe(1);
    expect(result.mediaBox).toEqual({
      widthPoints: geometry.canvas.width.points,
      heightPoints: geometry.canvas.height.points,
    });
    expect(parsed.getPageCount()).toBe(1);
    expect(page.getWidth()).toBeCloseTo(geometry.canvas.width.points, 10);
    expect(page.getHeight()).toBeCloseTo(geometry.canvas.height.points, 10);
    expect(result.elements.map(({ id, region }) => [id, region])).toEqual([
      ["back-copy", "backCover"],
      ["spine-copy", "spine"],
      ["front-image", "frontCover"],
    ]);
    expect(result.elements[0]!.frame.xPoints).toBeLessThan(result.elements[1]!.frame.xPoints);
    expect(result.elements[1]!.frame.xPoints).toBeLessThan(result.elements[2]!.frame.xPoints);
    expect(result.resources.fonts.map(({ id }) => id)).toEqual(["serif", "sans"]);
    expect(result.resources.images).toEqual([{ id: "portrait", sha256: source.assets[0]!.sha256 }]);
  });

  it("embeds font programs and images without drawing diagnostic guides", async () => {
    const result = await generateCoverPdf(await project(), { fonts: await fonts() });
    const ascii = new TextDecoder("latin1").decode(result.bytes);
    const parsed = await PDFDocument.load(result.bytes, { updateMetadata: false });
    const page = parsed.getPage(0);
    const resources = page.node.Resources()!;
    const fontResources = resources.lookup(PDFName.of("Font"), PDFDict);
    const imageResources = resources.lookup(PDFName.of("XObject"), PDFDict);
    const operators = pageContentOperators(parsed);

    expect(new Set(fontResources.values().map(String)).size).toBe(2);
    expect(imageResources.keys()).toHaveLength(1);
    expect(ascii).toMatch(/\/FontFile[23]?\b/);
    expect(ascii).toContain("/Subtype /Image");
    expect(operators).toContain("BT");
    expect(operators).toContain("Do");
    expect(operators).not.toMatch(/(?:^|\n)S(?:\n|$)/);
  });

  it("embeds JPEG assets through the same verified resource contract", async () => {
    const source = await project();
    const jpeg = await encodedAsset("image/jpeg", JPEG_BASE64);
    const result = await generateCoverPdf({ ...source, assets: [jpeg] }, { fonts: await fonts() });

    expect(result.resources.images).toEqual([{ id: "portrait", sha256: jpeg.sha256 }]);
    expect(new TextDecoder("latin1").decode(result.bytes)).toContain("/Subtype /Image");
  });

  it("links the exact interior fingerprint in metadata and the result", async () => {
    const source = await project();
    const result = await generateCoverPdf(source, { fonts: await fonts() });
    const parsed = await PDFDocument.load(result.bytes, { updateMetadata: false });

    expect(result.interiorSha256).toBe(INTERIOR_SHA);
    expect(parsed.getSubject()).toBe(`Interior SHA-256: ${INTERIOR_SHA}`);
    expect(parsed.getKeywords()).toContain(`interior-sha256:${INTERIOR_SHA}`);
    expect(parsed.getCreationDate()?.toISOString()).toBe("2000-01-01T00:00:00.000Z");
    expect(parsed.getModificationDate()?.toISOString()).toBe("2000-01-01T00:00:00.000Z");
  });

  it("blocks text that would be clipped by its authored frame", async () => {
    const source = await project();
    const copy = source.content.backCover[0]!;
    const overflowing = {
      ...source,
      content: {
        ...source.content,
        backCover: [{ ...copy, frame: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 }, text: "Cette ligne ne peut pas tenir" }],
      },
    };

    await expect(generateCoverPdf(overflowing, { fonts: await fonts() })).rejects.toMatchObject({
      code: "TEXT_OVERFLOW",
    });
  });

  it("is byte-for-byte deterministic for the same project and resources", async () => {
    const source = await project();
    const fontResources = await fonts();
    const before = JSON.stringify(source);
    const first = await generateCoverPdf(source, { fonts: fontResources });
    const second = await generateCoverPdf(source, { fonts: fontResources });

    expect(second.sha256).toBe(first.sha256);
    expect(second.bytes).toEqual(first.bytes);
    expect(JSON.stringify(source)).toBe(before);
  });

  it("changes output identity and width when release inputs change", async () => {
    const firstProject = await project(204);
    const secondProject = {
      ...await project(220),
      interior: {
        ...firstProject.interior,
        fingerprint: {
          ...firstProject.interior.fingerprint,
          sha256: SECOND_INTERIOR_SHA,
          pageCount: 220,
        },
      },
    };
    const fontResources = await fonts();
    const first = await generateCoverPdf(firstProject, { fonts: fontResources });
    const second = await generateCoverPdf(secondProject, { fonts: fontResources });

    expect(second.sha256).not.toBe(first.sha256);
    expect(second.mediaBox.widthPoints).toBeGreaterThan(first.mediaBox.widthPoints);
    expect(second.interiorSha256).toBe(SECOND_INTERIOR_SHA);
  });

  it("migrates schema v1 before export without rewriting the source", async () => {
    const source: CoverProjectV1 = {
      schemaVersion: 1,
      projectId: "legacy-cover",
      profile: { id: "lulu-pocketbook-paperback", ruleVersion: "lulu-personalized-template-2026-08" },
      interior: {
        sourcePath: "legacy.pdf",
        fingerprint: { algorithm: "sha256", sha256: INTERIOR_SHA, byteSize: 10, pageCount: 204 },
      },
      content: { backCover: [], spine: [], frontCover: [] },
    };
    const before = JSON.stringify(source);
    const result = await generateCoverPdf(source, {
      fonts: { serif: new Uint8Array(), sans: new Uint8Array() },
    });

    expect(result.pageCount).toBe(1);
    expect(result.resources).toEqual({ fonts: [], images: [] });
    expect(JSON.stringify(source)).toBe(before);
  });

  it("rejects changed asset bytes and unsupported WebP explicitly", async () => {
    const source = await project();
    const changedHash = {
      ...source,
      assets: [{ ...source.assets[0]!, sha256: "f".repeat(64) }],
    };
    await expect(generateCoverPdf(changedHash, { fonts: await fonts() })).rejects.toMatchObject({
      name: "CoverPdfGenerationError",
      code: "ASSET_FINGERPRINT_MISMATCH",
    } satisfies Partial<CoverPdfGenerationError>);

    const webpAsset = await pngAsset({
      mediaType: "image/webp",
      dataUrl: `data:image/webp;base64,${PNG_BASE64}`,
    });
    const webp = { ...source, assets: [webpAsset] };
    await expect(generateCoverPdf(webp, { fonts: await fonts() })).rejects.toMatchObject({
      name: "CoverPdfGenerationError",
      code: "UNSUPPORTED_IMAGE_FORMAT",
    } satisfies Partial<CoverPdfGenerationError>);
  });

  it("fails clearly when a used font resource is empty", async () => {
    await expect(generateCoverPdf(await project(), {
      fonts: { serif: new Uint8Array(), sans: new Uint8Array() },
    })).rejects.toMatchObject({
      name: "CoverPdfGenerationError",
      code: "EMPTY_FONT",
    } satisfies Partial<CoverPdfGenerationError>);
  });
});

function pageContentOperators(pdf: PDFDocument): string {
  const contents = pdf.getPage(0).node.Contents();
  if (!contents) throw new Error("Expected generated page content streams");
  const streams = contents instanceof PDFArray
    ? contents.asArray().map((entry) => pdf.context.lookup(entry) as PDFRawStream)
    : [pdf.context.lookup(contents) as PDFRawStream];
  return streams
    .map((stream) => new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode()))
    .join("\n");
}
