import { PDFDocument } from "pdf-lib";

import { computeCoverGeometry } from "../domain/coverGeometry";
import { layoutCoverContent } from "../domain/contentLayout";
import type { GeneratedCoverPdf } from "../export/generateCoverPdf";
import type { InteriorPdfInspection } from "../io/inspectInteriorPdf";
import {
  assessCoverProjectFreshness,
  migrateCoverProjectToLatest,
  validateCoverProject,
  type CoverProject,
  type CoverProjectFreshness,
} from "../project/coverProject";

const POINTS_EPSILON = 0.01;
const DEFAULT_MINIMUM_IMAGE_DPI = 300;

type PreflightSeverity = "error" | "warning";
export type CoverPreflightCategory = "freshness" | "profile" | "document" | "geometry" | "resources" | "security";

export interface CoverPreflightCheck {
  readonly id: string;
  readonly category: CoverPreflightCategory;
  readonly severity: PreflightSeverity;
  readonly passed: boolean;
  readonly message: string;
  readonly expected?: string | number;
  readonly actual?: string | number;
}

export interface CoverPreflightReport {
  readonly schemaVersion: 1;
  readonly valid: boolean;
  readonly projectId: string;
  readonly profileId: string;
  readonly checks: readonly CoverPreflightCheck[];
  readonly errors: readonly CoverPreflightCheck[];
  readonly warnings: readonly CoverPreflightCheck[];
  readonly freshness: CoverProjectFreshness;
}

export interface CoverPreflightOptions {
  /** Minimum effective image resolution for print resources. */
  readonly minimumImageDpi?: number;
}

function check(
  id: string,
  category: CoverPreflightCategory,
  passed: boolean,
  message: string,
  options: Omit<Partial<CoverPreflightCheck>, "id" | "category" | "passed" | "message"> = {},
): CoverPreflightCheck {
  return { id, category, passed, message, ...options, severity: options.severity ?? "error" };
}

function warning(
  id: string,
  category: CoverPreflightCategory,
  passed: boolean,
  message: string,
  options: Omit<Partial<CoverPreflightCheck>, "id" | "category" | "passed" | "message" | "severity"> = {},
): CoverPreflightCheck {
  return check(id, category, passed, message, { ...options, severity: "warning" });
}

function within(actual: number, expected: number, epsilon = POINTS_EPSILON): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

function usedFamilies(project: CoverProject): Set<"serif" | "sans" | "lora" | "montserrat" | "kalam"> {
  const latest = migrateCoverProjectToLatest(validateCoverProject(project));
  return new Set(
    Object.values(latest.content)
      .flat()
      .flatMap((element) => element.type === "text" ? [element.fontFamily] : []),
  );
}

function usedImages(project: CoverProject): Set<string> {
  const latest = migrateCoverProjectToLatest(validateCoverProject(project));
  return new Set(
    Object.values(latest.content)
      .flat()
      .flatMap((element) => element.type === "image" ? [element.assetId] : []),
  );
}

function decodeDataUrl(dataUrl: string, mediaType: string): Uint8Array {
  const prefix = `data:${mediaType};base64,`;
  if (!dataUrl.startsWith(prefix)) throw new Error(`Invalid data URL for ${mediaType}`);
  return Uint8Array.from(Buffer.from(dataUrl.slice(prefix.length), "base64"));
}

async function imageDimensions(mediaType: string, dataUrl: string): Promise<{ width: number; height: number }> {
  const bytes = decodeDataUrl(dataUrl, mediaType);
  const pdf = await PDFDocument.create();
  const image = mediaType === "image/png"
    ? await pdf.embedPng(bytes)
    : mediaType === "image/jpeg"
      ? await pdf.embedJpg(bytes)
      : null;
  if (!image) throw new Error(`Unsupported print image format: ${mediaType}`);
  return { width: image.width, height: image.height };
}

/**
 * Validate the complete generated cover before a printer-facing release.
 * This function is deliberately pure at the project boundary: it consumes the
 * already generated artifact and returns a structured report for both UI and
 * CLI callers. It never writes a file or modifies the project.
 */
export async function preflightCoverPdf(
  projectInput: CoverProject,
  currentInterior: InteriorPdfInspection,
  generated: GeneratedCoverPdf,
  options: CoverPreflightOptions = {},
): Promise<CoverPreflightReport> {
  const project = migrateCoverProjectToLatest(validateCoverProject(projectInput));
  const geometry = computeCoverGeometry(project.profile.id, currentInterior.fingerprint.pageCount);
  const freshness = assessCoverProjectFreshness(project, currentInterior);
  const minimumImageDpi = options.minimumImageDpi ?? DEFAULT_MINIMUM_IMAGE_DPI;
  const checks: CoverPreflightCheck[] = [];

  checks.push(
    check(
      "freshness.cover",
      "freshness",
      freshness.cover.status !== "stale",
      freshness.cover.status === "stale" ? "Le projet de couverture est périmé pour la géométrie actuelle." : "La géométrie de couverture est compatible avec l’intérieur.",
      { expected: "compatible", actual: freshness.cover.status },
    ),
    warning(
      "freshness.artifact",
      "freshness",
      freshness.artifact.status === "exact",
      freshness.artifact.status === "exact" ? "Le PDF intérieur exact est celui enregistré dans le projet." : "Le PDF intérieur a changé, mais sa géométrie reste compatible ; régénérer la release pour enregistrer le nouvel artefact.",
      { expected: "exact", actual: freshness.artifact.status },
    ),
    check(
      "profile.id",
      "profile",
      generated.profileId === project.profile.id,
      "Le profil de l’artefact correspond au projet.",
      { expected: project.profile.id, actual: generated.profileId },
    ),
    check(
      "profile.ruleVersion",
      "profile",
      generated.profileRuleVersion === project.profile.ruleVersion,
      "La version des règles Lulu correspond au projet.",
      { expected: project.profile.ruleVersion, actual: generated.profileRuleVersion },
    ),
    check(
      "document.pageCount",
      "document",
      generated.pageCount === 1,
      "La couverture print doit être une page PDF intégrée unique.",
      { expected: 1, actual: generated.pageCount },
    ),
    check(
      "document.mediaBox",
      "document",
      within(generated.mediaBox.widthPoints, geometry.canvas.width.points) && within(generated.mediaBox.heightPoints, geometry.canvas.height.points),
      "Le MediaBox correspond à la géométrie Lulu calculée.",
      { expected: `${geometry.canvas.width.points}×${geometry.canvas.height.points} pt`, actual: `${generated.mediaBox.widthPoints}×${generated.mediaBox.heightPoints} pt` },
    ),
    check(
      "document.interiorFingerprint",
      "document",
      generated.interiorSha256 === currentInterior.fingerprint.sha256,
      "L’artefact est lié au fingerprint du PDF intérieur inspecté.",
      { expected: currentInterior.fingerprint.sha256, actual: generated.interiorSha256 },
    ),
  );

  const laidOut = layoutCoverContent(project.content, geometry);
  for (const item of laidOut) {
    for (const issue of item.warnings) {
      checks.push(check(
        `geometry.element.${item.element.id}.${issue}`,
        "geometry",
        false,
        issue === "outside-safe-area"
          ? `L’élément ${item.element.id} sort de la zone sûre.`
          : issue === "reserved-area-overlap"
            ? `L’élément ${item.element.id} chevauche une zone réservée.`
            : `Le texte de dos ${item.element.id} n’est pas autorisé pour cette pagination.`,
      ));
    }
  }
  checks.push(check(
    "geometry.elements",
    "geometry",
    laidOut.every(({ warnings }) => warnings.length === 0),
    "Tous les éléments restent dans les zones imprimables autorisées.",
  ));

  const families = usedFamilies(project);
  for (const family of families) {
    const present = generated.resources.fonts.some((resource) => (
      (resource.id === family || resource.id.startsWith(family)) && resource.sha256.length === 64
    ));
    checks.push(check(
      `resources.font.${family}`,
      "resources",
      present,
      `La police ${family} utilisée est incorporée et fingerprintée.`,
    ));
  }

  const images = usedImages(project);
  for (const assetId of images) {
    const asset = project.assets.find((candidate) => candidate.id === assetId);
    const embedded = generated.resources.images.find((resource) => resource.id === assetId);
    if (!asset || !embedded) {
      checks.push(check(`resources.image.${assetId}.embedded`, "resources", false, `L’image ${assetId} requise n’est pas incorporée.`));
      continue;
    }
    let dimensions: { width: number; height: number } | null = null;
    try {
      dimensions = await imageDimensions(asset.mediaType, asset.dataUrl);
    } catch {
      checks.push(check(`resources.image.${assetId}.readable`, "resources", false, `L’image ${assetId} ne peut pas être lue comme ressource print.`));
      continue;
    }
    const element = laidOut.find(({ element: candidate }) => candidate.type === "image" && candidate.assetId === assetId);
    const widthInches = element ? element.frame.widthPoints / 72 : 0;
    const heightInches = element ? element.frame.heightPoints / 72 : 0;
    const dpi = Math.min(dimensions.width / widthInches, dimensions.height / heightInches);
    checks.push(check(
      `resources.image.${assetId}.dpi`,
      "resources",
      dpi >= minimumImageDpi,
      `L’image ${assetId} atteint la résolution minimale d’impression.`,
      { expected: minimumImageDpi, actual: Math.round(dpi) },
    ));
  }

  try {
    const pdf = await PDFDocument.load(generated.bytes, {
      ignoreEncryption: false,
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    checks.push(check("security.pdf-readable", "security", pdf.getPages().length === 1, "Le PDF final est lisible et contient une seule page."));
    checks.push(check("security.not-encrypted", "security", true, "Le PDF final n’est pas chiffré."));
  } catch {
    checks.push(check("security.pdf-readable", "security", false, "Le PDF final est invalide ou chiffré."));
  }

  const errors = checks.filter((item) => item.severity === "error" && !item.passed);
  const warnings = checks.filter((item) => item.severity === "warning" && !item.passed);
  return {
    schemaVersion: 1,
    valid: errors.length === 0,
    projectId: project.projectId,
    profileId: project.profile.id,
    checks,
    errors,
    warnings,
    freshness,
  };
}
