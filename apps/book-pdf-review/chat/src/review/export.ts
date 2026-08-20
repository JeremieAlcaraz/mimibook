import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { z } from "zod";

import type { ReviewStore, StoredReviewAsset, StoredReviewTransition } from "./sqlite-store.js";
import type {
  ReviewAnnotation,
  ReviewEvent,
  ReviewSession,
  ReviewThreadMessage,
  ReviewVisualAsset,
} from "./schema.js";

const exportedAtSchema = z.iso.datetime({ offset: true });

export interface ReviewAnnotationSnapshot {
  annotation: ReviewAnnotation;
  messages: ReviewThreadMessage[];
  transitions: StoredReviewTransition[];
  visualAssets: ReviewVisualAsset[];
}

export interface ReviewSessionSnapshot {
  schemaVersion: 1;
  exportedAt: string;
  session: ReviewSession;
  annotations: ReviewAnnotationSnapshot[];
  events: ReviewEvent[];
}

export class ReviewExportError extends Error {
  override readonly name: string = "ReviewExportError";
}

export function buildReviewSessionSnapshot(
  store: ReviewStore,
  sessionId: string,
  exportedAtInput = new Date().toISOString(),
): ReviewSessionSnapshot {
  const exportedAt = exportedAtSchema.parse(exportedAtInput);
  const session = store.getSession(sessionId);
  if (!session) throw new ReviewExportError(`Review session ${sessionId} was not found.`);
  const assets = store.listVisualAssets(session.id);
  return {
    schemaVersion: 1,
    exportedAt,
    session,
    annotations: store.listAnnotations(session.id).map((annotation) => ({
      annotation,
      messages: store.listMessages(annotation.id),
      transitions: store.listTransitions(annotation.id),
      visualAssets: assets
        .filter((asset) => asset.metadata.annotationId === annotation.id)
        .map((asset) => asset.metadata),
    })),
    events: store.listEvents(session.id),
  };
}

export function assertCompletedReviewSession(snapshot: ReviewSessionSnapshot): void {
  if (snapshot.annotations.length === 0) {
    throw new ReviewExportError("A completed review archive requires at least one annotation.");
  }
  const incomplete = snapshot.annotations.filter(({ annotation }) =>
    !["human_verified", "dismissed"].includes(annotation.workflow.status));
  if (incomplete.length > 0) {
    throw new ReviewExportError(
      `Review session ${snapshot.session.id} contains ${incomplete.length} non-terminal annotation(s).`,
    );
  }
}

async function sourceContext(repoRoot: string, annotation: ReviewAnnotation, bookRoot = resolve(repoRoot, "book")): Promise<string> {
  const candidate = annotation.target.type === "text"
    ? annotation.target.source
    : annotation.target.sourceCandidates[0] ?? null;
  if (!candidate) return "";
  try {
    let sourcePath = resolve(repoRoot, candidate.file);
    try {
      await readFile(sourcePath, "utf8");
    } catch {
      if (candidate.file.startsWith("book/") && bookRoot) {
        sourcePath = resolve(bookRoot, candidate.file.slice("book/".length));
        try {
          await readFile(sourcePath, "utf8");
        } catch {
          sourcePath = resolve(repoRoot, "books/le-monde-va-vite-pas-nous", candidate.file.slice("book/".length));
        }
      }
    }
    const manuscript = await readFile(sourcePath, "utf8");
    return manuscript.split(/\r?\n/).slice(candidate.lineStart - 1, candidate.lineEnd).join("\n").trim();
  } catch (error) {
    throw new ReviewExportError(`Canonical source context is unavailable for annotation ${annotation.id}.`, {
      cause: error,
    });
  }
}

function visualContext(annotation: ReviewAnnotation, assets: StoredReviewAsset[]): object {
  const annotationAssets = assets.filter((asset) => asset.metadata.annotationId === annotation.id);
  const pages = annotation.target.type === "text" ? annotation.target.pages : [annotation.target.page];
  return {
    pages,
    rects: annotation.target.type === "text"
      ? annotation.target.selectionRects.map(({ page, region }) => ({ page, rects: [region], coordinate_space: "page-normalized" }))
      : [{ page: annotation.target.page, rects: [annotation.target.region], coordinate_space: "page-normalized" }],
    crop_status: annotationAssets.length > 0 ? "available" : "unavailable",
    crops: annotationAssets.map(({ metadata, content }) => ({
      page: metadata.pageNumber,
      status: "available",
      mime_type: metadata.mediaType,
      data_url: `data:${metadata.mediaType};base64,${content.toString("base64")}`,
      output_size: { width: metadata.width, height: metadata.height },
      bytes: metadata.byteSize,
      sha256: metadata.sha256,
    })),
    warnings: annotationAssets.length > 0 ? [] : ["No bounded visual crop is stored for this annotation."],
    note: "Bounded Review Core assets are evidence only, not stable source anchors.",
  };
}

export async function buildLegacyAnnotationBatch(options: {
  snapshot: ReviewSessionSnapshot;
  assets: StoredReviewAsset[];
  repoRoot: string;
  bookRoot?: string;
  workflowStatuses?: readonly ReviewAnnotation["workflow"]["status"][];
}): Promise<Record<string, unknown>> {
  const statuses = options.workflowStatuses ?? ["ready"];
  const selected = options.snapshot.annotations.filter(({ annotation }) => statuses.includes(annotation.workflow.status));
  if (selected.length === 0) {
    throw new ReviewExportError(`Review session ${options.snapshot.session.id} has no annotations in ${statuses.join(", ")}.`);
  }
  const annotations = await Promise.all(selected.map(async ({ annotation }) => {
    const candidate = annotation.target.type === "text"
      ? annotation.target.source
      : annotation.target.sourceCandidates[0] ?? null;
    const quote = annotation.target.type === "text" ? annotation.target.quote : annotation.target.nearbyText;
    const pages = annotation.target.type === "text" ? annotation.target.pages : [annotation.target.page];
    return {
      id: annotation.id,
      created_at: annotation.createdAt,
      schema_version: 2,
      quote,
      comment: annotation.comment,
      selection: {
        pages,
        page_start: pages[0] ?? null,
        page_end: pages.at(-1) ?? null,
        page_count: pages.length,
        rects: annotation.target.type === "text"
          ? annotation.target.selectionRects
          : [{ page: annotation.target.page, region: annotation.target.region }],
      },
      reliability: annotation.reliability,
      source: candidate === null ? null : {
        file: candidate.file,
        line_start: candidate.lineStart,
        line_end: candidate.lineEnd,
        score: candidate.score,
        match_type: candidate.matchType,
      },
      source_context: candidate === null ? null : { text_matched: await sourceContext(options.repoRoot, annotation, options.bookRoot ? resolve(options.bookRoot) : undefined) },
      pdf_context: {
        selected_text: quote,
        page_start: pages[0] ?? null,
        page_end: pages.at(-1) ?? null,
        page_count: pages.length,
        pages: pages.map((page) => ({ page, text_excerpt: "" })),
      },
      visual_context: visualContext(annotation, options.assets),
      agent_instructions: {
        verify_before_editing: annotation.reliability.status !== "reliable",
        warnings: annotation.reliability.warnings,
      },
      review_core: {
        session_id: annotation.sessionId,
        workflow_status: annotation.workflow.status,
      },
    };
  }));
  return {
    schema_version: 2,
    exported_at: options.snapshot.exportedAt,
    source_pdf: options.snapshot.session.pdf.path.replace(/^apps\/book-pdf-review\//, ""),
    source_map: "public/source-map.json",
    annotation_count: annotations.length,
    annotations,
  };
}
