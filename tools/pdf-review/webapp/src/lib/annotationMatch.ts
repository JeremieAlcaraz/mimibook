/**
 * Matches an annotation's quote back to its source markdown block, and
 * assesses how much to trust that match — a deliberately simplified stand-in
 * for the legacy viewer's `findMatch()`/`assessMatch()` (`_legacy/index.html`).
 *
 * The legacy engine (`prepareQuote`, `findBestSingleBlock`, `findBestRange`,
 * `scorePrepared`, ...) solves a harder problem than this first cut needs:
 * locating a short, possibly hand-edited quote anywhere in the whole book,
 * including across a *range* of several adjacent blocks. This reuses T18's
 * simpler word-overlap heuristic (`lib/sourceMap.ts`) against a single best
 * block instead — good enough to produce a real `source`/`reliability` in
 * the schema v2 export (T10), with the same warning conditions the legacy
 * `assessMatch` applies (low confidence, cross-page, very long selection).
 * Porting the full multi-block range engine is future work, not silently
 * dropped.
 */
import { normalize, type SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";

export interface AnnotationMatch {
  file: string;
  block_id: string;
  score: number;
}

export interface Reliability {
  status: "reliable" | "verify" | "unsupported";
  warnings: string[];
}

const MATCH_THRESHOLD = 0.5;

/** Fraction of the quote's significant (length > 2) words found in the block's normalized text. */
function scoreBlock(quoteWords: string[], block: SourceBlock): number {
  if (quoteWords.length === 0) return 0;
  const hits = quoteWords.filter((w) => block.normalized.includes(w)).length;
  return hits / quoteWords.length;
}

export function findBestMatch(quote: string, blocks: SourceBlock[]): AnnotationMatch | null {
  const words = normalize(quote)
    .split(" ")
    .filter((w) => w.length > 2);
  if (words.length === 0 || blocks.length === 0) return null;

  let best: { block: SourceBlock; score: number } | null = null;
  for (const block of blocks) {
    const score = scoreBlock(words, block);
    if (!best || score > best.score) best = { block, score };
  }
  if (!best || best.score < MATCH_THRESHOLD) return null;
  return { file: best.block.file, block_id: best.block.id, score: best.score };
}

const SEVERITY: Record<Reliability["status"], number> = {
  reliable: 0,
  verify: 1,
  unsupported: 2,
};

/** Ported from `assessMatch()`'s scoring conditions (_legacy/index.html:430), minus the
 * `generated_toc_heading`/multi-block-range checks — not applicable to `findBestMatch`'s
 * single-block matching. */
export function assessReliability(
  match: AnnotationMatch | null,
  quote: string,
  meta: SelectionMeta | null,
): Reliability {
  const warnings: string[] = [];
  let status: Reliability["status"] = "reliable";
  const raise = (next: Reliability["status"]) => {
    if (SEVERITY[next] > SEVERITY[status]) status = next;
  };

  if (!match) return { status: "unsupported", warnings: ["No source match found."] };

  if (match.score < 0.75) {
    raise("verify");
    warnings.push(`Confidence is ${match.score.toFixed(2)}; verify before editing.`);
  }
  if (meta && meta.page_count > 1) {
    raise("verify");
    warnings.push(`Cross-page selection (${meta.page_count} pages); verify the source range.`);
  }
  if (meta && meta.page_count > 2) {
    raise("unsupported");
    warnings.push("Selection spans more than 2 pages; split it into smaller annotations for V1.");
  }
  if (quote.length > 4000) {
    raise(meta && meta.page_count > 2 ? "unsupported" : "verify");
    warnings.push("Very long selection; source range may be incomplete.");
  }

  return { status, warnings };
}
