import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";

import { inspectInteriorPdf } from "../io/inspectInteriorPdf";
import { createCoverProject, serializeCoverProject } from "../project/coverProject";
import { createCoverRelease } from "./coverRelease";

const temporaryDirectories: string[] = [];

async function fixture(): Promise<{ root: string; interior: string; project: string }> {
  const root = await mkdtemp(join(tmpdir(), "book-cover-release-"));
  temporaryDirectories.push(root);
  const interior = join(root, "interior.pdf");
  const pdf = await PDFDocument.create();
  for (let index = 0; index < 204; index += 1) pdf.addPage([306, 495]);
  await writeFile(interior, await pdf.save({ useObjectStreams: false }));
  const inspection = await inspectInteriorPdf(interior);
  const project = join(root, "cover-project.json");
  await writeFile(project, serializeCoverProject(createCoverProject({
    projectId: "release-test-cover",
    profileId: "lulu-pocketbook-paperback",
    sourcePath: "interior.pdf",
    fingerprint: inspection.fingerprint,
  })));
  return { root, interior, project };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("createCoverRelease", () => {
  it("writes a complete manifest, PDF and checksum package", async () => {
    const source = await fixture();
    const result = await createCoverRelease({
      bookRoot: source.root,
      interiorPath: source.interior,
      projectPath: source.project,
      version: "v1",
    });
    const coverDir = result.outputDir;
    expect(await stat(join(coverDir, "cover.pdf"))).toBeTruthy();
    const manifest = JSON.parse(await readFile(join(coverDir, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({
      schemaVersion: 1,
      version: "v1",
      artifact: { path: "cover.pdf" },
      preflight: { valid: true },
      files: ["cover.pdf", "manifest.json", "SHA256SUMS"],
    });
    expect(await readFile(join(coverDir, "SHA256SUMS"), "utf8")).toContain("cover.pdf");
  });

  it("embeds declared Lora faces for rich semantic copy", async () => {
    const source = await fixture();
    const project = JSON.parse(await readFile(source.project, "utf8"));
    project.content.backCover = [{
      id: "hook",
      type: "text",
      name: "Accroche",
      role: "hook",
      frame: { x: 0.2, y: 0.2, width: 0.6, height: 0.1 },
      rotationDegrees: 0,
      opacity: 1,
      text: "Le monde va vite, pas nous",
      runs: [
        { text: "Le monde va vite", fontStyle: "italic" },
        { text: ", pas nous", fontStyle: "normal" },
      ],
      fontFamily: "lora",
      fontWeight: 400,
      fontStyle: "normal",
      fontSizePoints: 9,
      lineHeight: 1.2,
      letterSpacingPoints: 0,
      color: "#263d5a",
      align: "center",
    }];
    await writeFile(source.project, JSON.stringify(project));

    const result = await createCoverRelease({
      bookRoot: source.root,
      interiorPath: source.interior,
      projectPath: source.project,
      version: "rich-copy",
    });
    const manifest = JSON.parse(await readFile(join(result.outputDir, "manifest.json"), "utf8"));
    expect(manifest.preflight.valid).toBe(true);
    expect(await stat(join(result.outputDir, "cover.pdf"))).toBeTruthy();
  });

  it("fails before creating a partial package when the project is stale", async () => {
    const source = await fixture();
    const stale = JSON.parse(await readFile(source.project, "utf8"));
    stale.interior.fingerprint.pageCount = 205;
    await writeFile(source.project, JSON.stringify(stale));

    await expect(createCoverRelease({
      bookRoot: source.root,
      interiorPath: source.interior,
      projectPath: source.project,
      version: "stale",
    })).rejects.toThrow(/Cover preflight failed/);
    await expect(stat(join(source.root, "releases", "stale"))).rejects.toThrow();
  });
});
