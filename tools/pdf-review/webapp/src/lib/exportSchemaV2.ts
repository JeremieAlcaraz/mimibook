/**
 * Assembles and exports the schema v2 annotation object — ported from the
 * legacy viewer's `buildAnnotationPackage()`/`exportPayload()`
 * (`_legacy/index.html`), the format `scripts/prepare_ai_handoff.py` and the
 * Review Core session-export path both consume. Not from Plannotator:
 * Plannotator has its own annotation schema entirely, unrelated to PDF
 * Review's backend.
 *
 * `visual_context` (a bounded, opt-in WebP crop of the visible page) is
 * left `null` here — it's T13's "opt-in visual context" scope per
 * `tasks-plan.md`, not this issue's.
 */
import { findBestMatch, assessReliability, type AnnotationMatch, type Reliability } from "./annotationMatch";
import { pageText } from "./pageText";
import type { SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";
import type { VisualCapture, VisualRegion } from "./visualCapture";

export interface SourceContextBlock {
  id: string;
  text: string;
  line_start?: number;
  line_end?: number;
}

export interface SourceContext {
  file: string;
  before: SourceContextBlock[];
  matched: SourceContextBlock[];
  after: SourceContextBlock[];
}

export interface PdfContextPage {
  page: number;
  text_excerpt: string;
}

export interface PdfContext {
  selected_text: string;
  page_start: number | null;
  page_end: number | null;
  page_count: number;
  pages: PdfContextPage[];
}

export interface VisualContextCrop {
  page: number;
  status: "available" | "unavailable";
  mime_type: "image/webp";
  data_url?: string;
  source_rect: { x: number; y: number; width: number; height: number };
  output_size?: { width: number; height: number };
}

export interface AnnotationVisualContext {
  pages: number[];
  rects: Array<{ page: number; rects: Array<{ x: number; y: number; width: number; height: number }> }>;
  crop_status: "available" | "unavailable";
  crops: VisualContextCrop[];
  warnings: string[];
  note: string;
}

export interface AnnotationRecord {
  id: string;
  created_at: string;
  schema_version: 2;
  quote: string;
  comment: string;
  selection: SelectionMeta;
  visual_region?: VisualRegion;
  source: AnnotationMatch | null;
  source_context: SourceContext | null;
  pdf_context: PdfContext;
  visual_context: AnnotationVisualContext | null;
  reliability: Reliability;
  agent_instructions: { verify_before_editing: boolean; warnings: string[] };
}

export function buildPdfContext(quote: string, meta: SelectionMeta): PdfContext {
  return {
    selected_text: quote,
    page_start: meta.page_start,
    page_end: meta.page_end,
    page_count: meta.page_count,
    pages: meta.pages.map((page) => ({ page, text_excerpt: pageText(page).slice(0, 3000) })),
  };
}

function buildSourceContext(
  match: AnnotationMatch | null,
  blocks: SourceBlock[],
  radius = 2,
): SourceContext | null {
  if (!match) return null;
  const fileBlocks = blocks
    .filter((b) => b.file === match.file)
    .sort((a, b) => a.block_index - b.block_index);
  const matchedIds = match.block_ids ?? [match.block_id];
  const index = fileBlocks.findIndex((b) => b.id === matchedIds[0]);
  const endIndex = index + matchedIds.length;
  const matchedBlocks = fileBlocks.slice(index, endIndex);
  if (index === -1 || matchedBlocks.length !== matchedIds.length) return null;

  const toContextBlock = (b: SourceBlock): SourceContextBlock => ({
    id: b.id,
    text: b.text,
    ...(b.line_start !== undefined ? { line_start: b.line_start } : {}),
    ...(b.line_end !== undefined ? { line_end: b.line_end } : {}),
  });
  return {
    file: match.file,
    before: fileBlocks.slice(Math.max(0, index - radius), index).map(toContextBlock),
    matched: matchedBlocks.map(toContextBlock),
    after: fileBlocks.slice(endIndex, endIndex + radius).map(toContextBlock),
  };
}

export interface BuildAnnotationRecordInput {
  id: string;
  quote: string;
  comment: string;
  meta: SelectionMeta;
  blocks: SourceBlock[];
}

function emptySelection(): SelectionMeta {
  return { pages: [], page_start: null, page_end: null, page_count: 0, char_count: 0, rects: [] };
}

function buildVisualContext(capture: VisualCapture): AnnotationVisualContext {
  return {
    pages: [capture.region.page],
    rects: [{ page: capture.region.page, rects: [{ x: capture.region.x, y: capture.region.y, width: capture.region.width, height: capture.region.height }] }],
    crop_status: "available",
    crops: [{
      page: capture.region.page,
      status: "available",
      mime_type: capture.mediaType,
      data_url: capture.dataUrl,
      source_rect: capture.region,
      output_size: { width: capture.width, height: capture.height },
    }],
    warnings: [],
    note: "Crop generated from a rendered PDF canvas; coordinates are normalized page-relative evidence, not stable source anchors.",
  };
}

export interface BuildVisualAnnotationRecordInput {
  id: string;
  comment: string;
  capture: VisualCapture;
  blocks: SourceBlock[];
}

export function buildAnnotationRecord({
  id,
  quote,
  comment,
  meta,
  blocks,
}: BuildAnnotationRecordInput): AnnotationRecord {
  const source = findBestMatch(quote, blocks);
  const reliability = assessReliability(source, quote, meta);
  return {
    id,
    created_at: new Date().toISOString(),
    schema_version: 2,
    quote,
    comment,
    selection: meta,
    source,
    source_context: buildSourceContext(source, blocks),
    pdf_context: buildPdfContext(quote, meta),
    visual_context: null,
    reliability,
    agent_instructions: {
      verify_before_editing: reliability.status !== "reliable",
      warnings: reliability.warnings,
    },
  };
}

export function buildVisualAnnotationRecord({
  id,
  comment,
  capture,
  blocks,
}: BuildVisualAnnotationRecordInput): AnnotationRecord {
  const quote = capture.pageText;
  const source = findBestMatch(quote, blocks);
  const meta = emptySelection();
  const reliability: Reliability = {
    status: "unsupported",
    warnings: ["Visual region has no guaranteed text-to-source mapping; verify before editing."],
  };
  return {
    id,
    created_at: new Date().toISOString(),
    schema_version: 2,
    quote,
    comment,
    selection: meta,
    visual_region: capture.region,
    source,
    source_context: buildSourceContext(source, blocks),
    pdf_context: { selected_text: "", page_start: capture.region.page, page_end: capture.region.page, page_count: 1, pages: [{ page: capture.region.page, text_excerpt: quote.slice(0, 3000) }] },
    visual_context: buildVisualContext(capture),
    reliability,
    agent_instructions: { verify_before_editing: true, warnings: reliability.warnings },
  };
}

export interface ExportPayload {
  schema_version: 2;
  exported_at: string;
  layout_profile?: "book" | "work";
  source_pdf?: string;
  annotation_count: number;
  annotations: AnnotationRecord[];
}

export function buildExportPayload(
  annotations: AnnotationRecord[],
  layoutProfile?: "book" | "work",
): ExportPayload {
  return {
    schema_version: 2,
    exported_at: new Date().toISOString(),
    ...(layoutProfile ? {
      layout_profile: layoutProfile,
      source_pdf: layoutProfile === "book" ? "public/book.pdf" : "public/work.pdf",
    } : {}),
    annotation_count: annotations.length,
    annotations,
  };
}

export function exportJsonText(annotations: AnnotationRecord[], layoutProfile?: "book" | "work"): string {
  return JSON.stringify(buildExportPayload(annotations, layoutProfile), null, 2);
}

/** Copies the export payload to the clipboard for quick review handoff. */
export async function copyExport(annotations: AnnotationRecord[], layoutProfile?: "book" | "work"): Promise<void> {
  await navigator.clipboard.writeText(exportJsonText(annotations, layoutProfile));
}

/** Triggers a browser download of the export payload as `review-annotations.json`, same filename the legacy viewer uses. */
export function downloadExport(annotations: AnnotationRecord[], layoutProfile?: "book" | "work"): void {
  const blob = new Blob([exportJsonText(annotations, layoutProfile)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "review-annotations.json";
  a.click();
  URL.revokeObjectURL(url);
}
