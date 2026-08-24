import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { generateCoverPdf, type CoverPdfFontResources, type GeneratedCoverPdf } from "../export/generateCoverPdf";
import { inspectInteriorPdf } from "../io/inspectInteriorPdf";
import { preflightCoverPdf, type CoverPreflightReport } from "../preflight/coverPreflight";
import { parseCoverProject, type LatestCoverProject } from "../project/coverProject";

const DEFAULT_FONT_FILES = {
  serif: "@fontsource/lora/files/lora-latin-400-normal.woff",
  sans: "@fontsource/montserrat/files/montserrat-latin-400-normal.woff",
  lora400: "@fontsource/lora/files/lora-latin-400-normal.woff",
  lora400Italic: "@fontsource/lora/files/lora-latin-400-italic.woff",
  lora700: "@fontsource/lora/files/lora-latin-700-normal.woff",
  montserrat400: "@fontsource/montserrat/files/montserrat-latin-400-normal.woff",
  montserrat600: "@fontsource/montserrat/files/montserrat-latin-600-normal.woff",
  montserrat700: "@fontsource/montserrat/files/montserrat-latin-700-normal.woff",
  kalam400: "@fontsource/kalam/files/kalam-latin-400-normal.woff",
} as const;

export interface CoverReleaseInput {
  readonly bookRoot: string;
  readonly interiorPath: string;
  readonly projectPath: string;
  readonly version: string;
  readonly outputRoot?: string;
  readonly serifFontPath?: string;
  readonly sansFontPath?: string;
}

export interface CoverReleaseManifest {
  readonly schemaVersion: 1;
  readonly bookRoot: string;
  readonly version: string;
  readonly projectPath: string;
  readonly interiorPath: string;
  readonly projectSha256: string;
  readonly interior: LatestCoverProject["interior"] & { readonly inspection: CoverReleaseManifestInspection };
  readonly artifact: {
    readonly path: string;
    readonly sha256: string;
    readonly mediaBox: GeneratedCoverPdf["mediaBox"];
  };
  readonly preflight: Pick<CoverPreflightReport, "valid" | "errors" | "warnings" | "freshness">;
  readonly files: readonly string[];
}

interface CoverReleaseManifestInspection {
  readonly pageCount: number;
  readonly uniformPageSize: boolean;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function safeVersion(version: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(version)) {
    throw new Error("version must be a simple release slug");
  }
  return version;
}

function inside(root: string, candidate: string, label: string): string {
  const resolvedRoot = resolve(root);
  const resolved = resolve(candidate);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}/`)) {
    throw new Error(`${label} must remain inside the selected book root`);
  }
  return resolved;
}

async function fontBytes(path: string | undefined, packageFile: string): Promise<Uint8Array> {
  if (path) return readFile(resolve(path));
  let lastError: unknown;
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  for (const fallback of [
    resolve(moduleDirectory, "../../node_modules", packageFile),
    resolve(moduleDirectory, "../node_modules", packageFile),
  ]) {
    try {
      return await readFile(fallback);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function loadCoverPdfFontResources(options: Readonly<{
  serifFontPath?: string;
  sansFontPath?: string;
}> = {}): Promise<CoverPdfFontResources> {
  const [serif, sans, lora400, lora400Italic, lora700, montserrat400, montserrat600, montserrat700, kalam400] = await Promise.all([
    fontBytes(options.serifFontPath, DEFAULT_FONT_FILES.serif),
    fontBytes(options.sansFontPath, DEFAULT_FONT_FILES.sans),
    fontBytes(undefined, DEFAULT_FONT_FILES.lora400),
    fontBytes(undefined, DEFAULT_FONT_FILES.lora400Italic),
    fontBytes(undefined, DEFAULT_FONT_FILES.lora700),
    fontBytes(undefined, DEFAULT_FONT_FILES.montserrat400),
    fontBytes(undefined, DEFAULT_FONT_FILES.montserrat600),
    fontBytes(undefined, DEFAULT_FONT_FILES.montserrat700),
    fontBytes(undefined, DEFAULT_FONT_FILES.kalam400),
  ]);
  return { serif, sans, lora400, lora400Italic, lora700, montserrat400, montserrat600, montserrat700, kalam400 };
}

function manifestInspection(inspection: Awaited<ReturnType<typeof inspectInteriorPdf>>): CoverReleaseManifestInspection {
  return { pageCount: inspection.fingerprint.pageCount, uniformPageSize: inspection.uniformPageSize };
}

export async function createCoverRelease(input: CoverReleaseInput): Promise<{ manifest: CoverReleaseManifest; outputDir: string }> {
  const bookRoot = resolve(input.bookRoot);
  const version = safeVersion(input.version);
  const projectPath = inside(bookRoot, input.projectPath, "project path");
  // The root recipe may build the declared interior into a temporary path;
  // the project and final release remain confined to the selected book.
  const interiorPath = resolve(input.interiorPath);
  const outputRoot = resolve(input.outputRoot ?? join(bookRoot, "releases"));
  const outputDir = join(outputRoot, version, "cover");
  const projectBytes = await readFile(projectPath);
  const project = parseCoverProject(projectBytes.toString("utf8"));
  const inspection = await inspectInteriorPdf(interiorPath);
  const fonts = await loadCoverPdfFontResources({
    ...(input.serifFontPath ? { serifFontPath: input.serifFontPath } : {}),
    ...(input.sansFontPath ? { sansFontPath: input.sansFontPath } : {}),
  });
  const generated = await generateCoverPdf(project, { fonts });
  const preflight = await preflightCoverPdf(project, inspection, generated);
  if (!preflight.valid) {
    const ids = preflight.errors.map(({ id }) => id).join(", ");
    throw new Error(`Cover preflight failed: ${ids}`);
  }

  const manifest: CoverReleaseManifest = {
    schemaVersion: 1,
    bookRoot,
    version,
    projectPath,
    interiorPath,
    projectSha256: sha256(projectBytes),
    interior: {
      ...project.interior,
      inspection: manifestInspection(inspection),
    },
    artifact: {
      path: "cover.pdf",
      sha256: generated.sha256,
      mediaBox: generated.mediaBox,
    },
    preflight: {
      valid: preflight.valid,
      errors: preflight.errors,
      warnings: preflight.warnings,
      freshness: preflight.freshness,
    },
    files: ["cover.pdf", "manifest.json", "SHA256SUMS"],
  };

  const parent = dirname(outputDir);
  await mkdir(parent, { recursive: true });
  const tempDir = await mkdtemp(join(parent, `.cover-${version}-`));
  try {
    await writeFile(join(tempDir, "cover.pdf"), generated.bytes);
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await writeFile(join(tempDir, "manifest.json"), manifestBytes);
    const sums = [
      `${generated.sha256}  cover.pdf`,
      `${sha256(manifestBytes)}  manifest.json`,
    ].join("\n") + "\n";
    await writeFile(join(tempDir, "SHA256SUMS"), sums, "utf8");
    await rename(tempDir, outputDir);
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true });
    throw error;
  }
  return { manifest, outputDir };
}
