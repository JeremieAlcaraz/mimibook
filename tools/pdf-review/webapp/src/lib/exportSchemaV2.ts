/**
 * Assembles and exports the schema v2 annotation object — ported from the
 * legacy viewer's `buildAnnotationPackage()`/`exportPayload()`
 * (`public/index.html`), the format `scripts/prepare_ai_handoff.py` and the
 * Review Core session-export path both consume. Not from Plannotator:
 * Plannotator has its own annotation schema entirely, unrelated to PDF
 * Review's backend.
 *
 * `visual_context` (a bounded, opt-in WebP crop of the visible page) is
 * left `null` here — it's T13's "opt-in visual context" scope per
 * `tasks-plan.md`, not this issue's.
 */
import { findBestMatch, assessReliability, type AnnotationMatch, type Reliability } from "./annotationMatch";
import type { SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";

export interface SourceContextBlock {
  id: string;
  text: string;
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

export interface AnnotationRecord {
  id: string;
  created_at: string;
  schema_version: 2;
  quote: string;
  comment: string;
  selection: SelectionMeta;
  source: AnnotationMatch | null;
  source_context: SourceContext | null;
  pdf_context: PdfContext;
  visual_context: null;
  reliability: Reliability;
  agent_instructions: { verify_before_editing: boolean; warnings: string[] };
}

/** Reads a rendered page's selectable text — same DOM contract PdfViewer (T08) and
 * `useVisibleSourceFiles` (T18) already rely on (`.textLayer[data-page-number]`). */
function pageText(pageNumber: number): string {
  const layer = document.querySelector(`.textLayer[data-page-number="${pageNumber}"]`);
  if (!layer) return "";
  return [...layer.querySelectorAll("span")]
    .map((span) => span.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildPdfContext(quote: string, meta: SelectionMeta): PdfContext {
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
  const index = fileBlocks.findIndex((b) => b.id === match.block_id);
  const matchedBlock = fileBlocks[index];
  if (index === -1 || !matchedBlock) return null;

  const toContextBlock = (b: SourceBlock): SourceContextBlock => ({ id: b.id, text: b.text });
  return {
    file: match.file,
    before: fileBlocks.slice(Math.max(0, index - radius), index).map(toContextBlock),
    matched: [matchedBlock].map(toContextBlock),
    after: fileBlocks.slice(index + 1, index + 1 + radius).map(toContextBlock),
  };
}

export interface BuildAnnotationRecordInput {
  id: string;
  quote: string;
  comment: string;
  meta: SelectionMeta;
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

export interface ExportPayload {
  schema_version: 2;
  exported_at: string;
  annotation_count: number;
  annotations: AnnotationRecord[];
}

export function buildExportPayload(annotations: AnnotationRecord[]): ExportPayload {
  return {
    schema_version: 2,
    exported_at: new Date().toISOString(),
    annotation_count: annotations.length,
    annotations,
  };
}

/** Triggers a browser download of the export payload as `review-annotations.json`, same filename the legacy viewer uses. */
export function downloadExport(annotations: AnnotationRecord[]): void {
  const blob = new Blob([JSON.stringify(buildExportPayload(annotations), null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "review-annotations.json";
  a.click();
  URL.revokeObjectURL(url);
}
