import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import { renderBackComposite } from "./renderBackComposite";

const temporaryDirectories: string[] = [];

async function fixture(text = "Texte final"): Promise<{ bookRoot: string; registryPath: string; outputDir: string }> {
  const root = await mkdtemp(join(tmpdir(), "book-cover-render-back-"));
  temporaryDirectories.push(root);
  const bookRoot = join(root, "books", "test-book");
  const assetPath = join(bookRoot, "cover", "assets", "back", "background.png");
  const registryPath = join(root, "build", "test-book", "book.registry.json");
  const outputDir = join(root, "build", "test-book", "cover");
  await Promise.all([mkdir(join(assetPath, ".."), { recursive: true }), mkdir(join(registryPath, ".."), { recursive: true })]);
  const generated = spawnSync("magick", [
    "-size", "1313x2136", "xc:#f7efdd", "-units", "PixelsPerInch", "-density", "300", assetPath,
  ], { encoding: "utf8" });
  if (generated.status !== 0) throw new Error(generated.stderr);
  const asset = await readFile(assetPath);
  const assetSha = sha256(asset);
  const composition = {
    schemaVersion: 1,
    coordinateSpace: { reference: "trimBox", origin: "top-left", units: "normalized" },
    background: {
      id: "back-background", type: "image", role: "background", assetId: "back-background",
      reference: "bleedBox", focalPoint: { x: 0.5, y: 0.5 }, fit: "cover", alt: "Fond", opacity: 1,
    },
    blocks: [{
      id: "back-copy", type: "text", name: "Texte", role: "hook",
      frame: { x: 0.2, y: 0.2, width: 0.6, height: 0.1 },
      typography: {
        fontFamily: "lora", fontWeight: 400, fontStyle: "normal", sizePoints: 8,
        lineHeight: 1.2, letterSpacingPoints: 0, color: "#263d5a", align: "center",
      },
      text,
    }],
  };
  const registry = {
    schemaVersion: 1,
    sourceFingerprint: { algorithm: "sha256", sha256: "a".repeat(64) },
    book: { id: "test-book", title: "Test book" },
    publication: {
      defaultProfile: "reader-pocket",
      profiles: [{ id: "reader-pocket", format: "pocket", output: "releases/v1/interior.pdf" }],
    },
    cover: {
      profile: "lulu-pocketbook-paperback",
      assets: [{
        id: "back-background", path: "cover/assets/back/background.png", mediaType: "image/png",
        algorithm: "sha256", sha256: assetSha, byteSize: asset.byteLength,
      }],
      panels: [{
        id: "back", assets: ["back-background"],
        composition: {
          path: "cover/back.yaml", algorithm: "sha256", sha256: "b".repeat(64), byteSize: 100, content: composition,
        },
      }],
    },
  };
  await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`);
  return { bookRoot, registryPath, outputDir };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("renderBackComposite", () => {
  it("renders a deterministic 300 DPI PNG without an interior PDF", async () => {
    const input = await fixture();
    const first = await renderBackComposite(input);
    const firstBytes = await readFile(first.outputPath);
    const second = await renderBackComposite(input);
    const secondBytes = await readFile(second.outputPath);

    expect(secondBytes).toEqual(firstBytes);
    expect(second.manifest).toEqual(first.manifest);
    expect(first.manifest.geometry).toMatchObject({ widthPixels: 1313, heightPixels: 2136, dpi: 300, reference: "bleedBox" });
    expect(first.manifest.preflight).toEqual({ valid: true, warnings: [] });
    expect(await readFile(first.checksumsPath, "utf8")).toContain("back-composite.png");
  }, 30_000);

  it("rejects a registry asset that escapes the selected book root", async () => {
    const input = await fixture();
    const registry = JSON.parse(await readFile(input.registryPath, "utf8"));
    registry.cover.assets[0].path = "../outside.png";
    await writeFile(input.registryPath, `${JSON.stringify(registry, null, 2)}\n`);

    await expect(renderBackComposite(input)).rejects.toThrow("must be a safe relative path");
  });

  it("changes the artifact identity when declarative copy changes", async () => {
    const firstInput = await fixture("Premier texte");
    const secondInput = await fixture("Second texte");
    const [first, second] = await Promise.all([
      renderBackComposite(firstInput),
      renderBackComposite(secondInput),
    ]);

    expect(first.manifest.artifact.sha256).not.toBe(second.manifest.artifact.sha256);
    expect(first.manifest.sources.registrySha256).not.toBe(second.manifest.sources.registrySha256);
  }, 30_000);
});

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
