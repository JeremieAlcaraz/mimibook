import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { layoutCoverContent } from "../domain/contentLayout";
import { computeCoverGeometry } from "../domain/coverGeometry";
import { generateCoverPdf } from "../export/generateCoverPdf";
import {
  loadCoverWorkspace,
  type DeclarativeCoverRegistry,
} from "../project/coverRegistry";
import { loadCoverPdfFontResources } from "../release/coverRelease";

const OUTPUT_WIDTH_PX = 1313;
const OUTPUT_HEIGHT_PX = 2136;
const OUTPUT_DPI = 300;
const SYNTHETIC_PAGE_COUNT = 32;

interface RenderRegistry extends DeclarativeCoverRegistry {
  readonly sourceFingerprint: Readonly<{ algorithm: "sha256"; sha256: string }>;
}

export interface RenderBackCompositeInput {
  readonly bookRoot: string;
  readonly registryPath: string;
  readonly outputDir: string;
  readonly pdftocairoPath?: string;
  readonly magickPath?: string;
}

export interface BackCompositeManifest {
  readonly schemaVersion: 1;
  readonly bookId: string;
  readonly panel: "back";
  readonly profile: string;
  readonly ruleVersion: string;
  readonly geometry: Readonly<{
    reference: "bleedBox";
    widthPoints: number;
    heightPoints: number;
    widthPixels: number;
    heightPixels: number;
    dpi: number;
  }>;
  readonly sources: Readonly<{
    registrySha256: string;
    sourceFingerprintSha256: string;
    composition: Readonly<{ path: string; sha256: string }>;
    background: Readonly<{ path: string; sha256: string; widthPixels: number; heightPixels: number }>;
    fonts: readonly Readonly<{ id: string; sha256: string }>[];
  }>;
  readonly preflight: Readonly<{ valid: true; warnings: readonly [] }>;
  readonly artifact: Readonly<{ path: "back-composite.png"; sha256: string; byteSize: number }>;
}

export interface RenderBackCompositeResult {
  readonly outputPath: string;
  readonly manifestPath: string;
  readonly checksumsPath: string;
  readonly manifest: BackCompositeManifest;
}

export async function renderBackComposite(input: RenderBackCompositeInput): Promise<RenderBackCompositeResult> {
  const bookRoot = resolve(input.bookRoot);
  const registryPath = resolve(input.registryPath);
  const outputDir = resolve(input.outputDir);
  const registryBytes = await readFile(registryPath);
  const registry = JSON.parse(registryBytes.toString("utf8")) as RenderRegistry;
  if (!registry.book?.id || registry.cover?.profile !== "lulu-pocketbook-paperback") {
    throw new TypeError("The compiled registry does not describe a supported Lulu cover book");
  }
  const backPanel = registry.cover.panels.find(({ id }) => id === "back");
  if (!backPanel?.composition) throw new TypeError("The selected book has no declarative back-cover composition");
  if (backPanel.composition.content.background?.reference !== "bleedBox") {
    throw new TypeError("The back-cover background must reference bleedBox");
  }

  const registrySha256 = sha256(registryBytes);
  const workspace = await loadCoverWorkspace(registry, {
    readBytes: async (path) => readFile(inside(bookRoot, join(bookRoot, path), `asset ${path}`)),
  }, {
    algorithm: "sha256",
    sha256: registrySha256,
    byteSize: registryBytes.byteLength,
    pageCount: SYNTHETIC_PAGE_COUNT,
  });
  const background = workspace.project.content.backCover.find((element) => element.role === "background");
  if (!background || background.type !== "image") throw new TypeError("The back-cover composition has no background image");
  const backgroundAsset = workspace.project.assets.find(({ id }) => id === background.assetId);
  if (!backgroundAsset || backgroundAsset.mediaType !== "image/png") {
    throw new TypeError("The back-cover background must be a fingerprinted PNG asset");
  }
  const backgroundBytes = decodeDataUrl(backgroundAsset.dataUrl, backgroundAsset.mediaType);
  const backgroundSize = pngDimensions(backgroundBytes);
  if (backgroundSize.width < OUTPUT_WIDTH_PX || backgroundSize.height < OUTPUT_HEIGHT_PX) {
    throw new TypeError(
      `The back-cover background is ${backgroundSize.width}×${backgroundSize.height}px; ${OUTPUT_WIDTH_PX}×${OUTPUT_HEIGHT_PX}px is required`,
    );
  }

  const geometry = computeCoverGeometry(workspace.project.profile.id, SYNTHETIC_PAGE_COUNT);
  const backLayout = layoutCoverContent(workspace.project.content, geometry)
    .filter(({ region }) => region === "backCover");
  const layoutWarnings = backLayout.flatMap(({ element, warnings }) => warnings.map((warning) => `${element.id}:${warning}`));
  if (layoutWarnings.length > 0) {
    throw new TypeError(`Back-cover preflight failed: ${layoutWarnings.join(", ")}`);
  }

  const fonts = await loadCoverPdfFontResources();
  const generated = await generateCoverPdf(workspace.project, { fonts });
  await mkdir(dirname(outputDir), { recursive: true });
  const temporaryRoot = await mkdtemp(join(dirname(outputDir), ".back-composite-"));
  try {
    const pdfPath = join(temporaryRoot, "cover.pdf");
    const rasterPrefix = join(temporaryRoot, "back-raster");
    const rasterPath = `${rasterPrefix}.png`;
    const cleanedPath = join(temporaryRoot, "back-clean.png");
    const normalizedPath = join(temporaryRoot, "back-composite.png");
    await writeFile(pdfPath, generated.bytes);
    await run(input.pdftocairoPath ?? "pdftocairo", [
      "-png", "-r", String(OUTPUT_DPI), "-singlefile",
      "-x", "0", "-y", "0", "-W", String(OUTPUT_WIDTH_PX), "-H", String(OUTPUT_HEIGHT_PX),
      pdfPath, rasterPrefix,
    ]);
    await run(input.magickPath ?? "magick", [
      rasterPath,
      "-strip",
      "-define", "png:exclude-chunks=date,time",
      cleanedPath,
    ]);
    await run(input.magickPath ?? "magick", [
      cleanedPath,
      "-units", "PixelsPerInch",
      "-density", String(OUTPUT_DPI),
      "-define", "png:exclude-chunks=date,time",
      normalizedPath,
    ]);
    const pngBytes = await readFile(normalizedPath);
    const renderedSize = pngDimensions(pngBytes);
    if (renderedSize.width !== OUTPUT_WIDTH_PX || renderedSize.height !== OUTPUT_HEIGHT_PX) {
      throw new TypeError(`Renderer produced ${renderedSize.width}×${renderedSize.height}px instead of ${OUTPUT_WIDTH_PX}×${OUTPUT_HEIGHT_PX}px`);
    }
    const renderedDpi = pngDpi(pngBytes);
    if (renderedDpi === null || Math.abs(renderedDpi - OUTPUT_DPI) > 0.1) {
      throw new TypeError(`Renderer produced ${renderedDpi ?? "no"} DPI metadata instead of ${OUTPUT_DPI} DPI`);
    }

    const backgroundRegistryAsset = registry.cover.assets.find(({ id }) => id === background.assetId)!;
    const manifest: BackCompositeManifest = {
      schemaVersion: 1,
      bookId: registry.book.id,
      panel: "back",
      profile: workspace.project.profile.id,
      ruleVersion: workspace.project.profile.ruleVersion,
      geometry: {
        reference: "bleedBox",
        widthPoints: geometry.regions.backCover.width.points + geometry.bleed.left.points,
        heightPoints: geometry.canvas.height.points,
        widthPixels: OUTPUT_WIDTH_PX,
        heightPixels: OUTPUT_HEIGHT_PX,
        dpi: OUTPUT_DPI,
      },
      sources: {
        registrySha256,
        sourceFingerprintSha256: registry.sourceFingerprint.sha256,
        composition: { path: backPanel.composition.path, sha256: backPanel.composition.sha256 },
        background: {
          path: backgroundRegistryAsset.path,
          sha256: backgroundRegistryAsset.sha256,
          widthPixels: backgroundSize.width,
          heightPixels: backgroundSize.height,
        },
        fonts: [...generated.resources.fonts].sort((left, right) => left.id.localeCompare(right.id)),
      },
      preflight: { valid: true, warnings: [] },
      artifact: {
        path: "back-composite.png",
        sha256: sha256(pngBytes),
        byteSize: pngBytes.byteLength,
      },
    };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    const checksums = Buffer.from(
      `${manifest.artifact.sha256}  back-composite.png\n${sha256(manifestBytes)}  back-composite.manifest.json\n`,
    );
    await mkdir(outputDir, { recursive: true });
    const outputPath = join(outputDir, "back-composite.png");
    const manifestPath = join(outputDir, "back-composite.manifest.json");
    const checksumsPath = join(outputDir, "SHA256SUMS");
    await atomicReplace(normalizedPath, outputPath);
    await atomicWrite(manifestPath, manifestBytes);
    await atomicWrite(checksumsPath, checksums);
    return { outputPath, manifestPath, checksumsPath, manifest };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

function inside(root: string, candidate: string, label: string): string {
  const resolvedRoot = resolve(root);
  const resolved = resolve(candidate);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}/`)) {
    throw new TypeError(`${label} must remain inside the selected book root`);
  }
  return resolved;
}

function decodeDataUrl(dataUrl: string, mediaType: string): Uint8Array {
  const prefix = `data:${mediaType};base64,`;
  if (!dataUrl.startsWith(prefix)) throw new TypeError(`Invalid data URL for ${mediaType}`);
  return Uint8Array.from(Buffer.from(dataUrl.slice(prefix.length), "base64"));
}

function pngDimensions(bytes: Uint8Array): Readonly<{ width: number; height: number }> {
  const signature = Buffer.from(bytes.subarray(0, 8)).toString("hex");
  if (signature !== "89504e470d0a1a0a" || bytes.byteLength < 24) throw new TypeError("Expected a readable PNG image");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function pngDpi(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset);
    const type = Buffer.from(bytes.subarray(offset + 4, offset + 8)).toString("ascii");
    if (type === "pHYs" && length === 9 && offset + 17 <= bytes.byteLength) {
      const pixelsPerMeter = view.getUint32(offset + 8);
      const unit = bytes[offset + 16];
      return unit === 1 ? pixelsPerMeter * 0.0254 : null;
    }
    offset += 12 + length;
  }
  return null;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function run(command: string, args: readonly string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${command} failed with exit code ${String(code)}: ${stderr.trim()}`));
    });
  });
}

async function atomicReplace(source: string, destination: string): Promise<void> {
  const temporary = `${destination}.tmp-${process.pid}`;
  await rm(temporary, { force: true });
  await rename(source, temporary);
  await rename(temporary, destination);
}

async function atomicWrite(destination: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${destination}.tmp-${process.pid}`;
  await writeFile(temporary, bytes);
  await rename(temporary, destination);
}
