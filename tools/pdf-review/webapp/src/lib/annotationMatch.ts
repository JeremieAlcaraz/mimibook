/**
 * Matches an annotation's quote back to its source markdown block, and
 * assesses how much to trust that match — a deliberately simplified stand-in
 * for the legacy viewer's `findMatch()`/`assessMatch()` (`_legacy/index.html`).
 *
 * The legacy engine (`prepareQuote`, `findBestSingleBlock`, `findBestRange`,
 * `scorePrepared`, ...) solves a harder problem than this first cut needs:
 * locating a short, possibly hand-edited quote anywhere in the whole book,
 * including across a *range* of several adjacent blocks. This reuses T18's
 * simpler word-overlap heuristic (`lib/sourceMap.ts`) against contiguous
 * same-file ranges. Multi-block ranges are preserved in the export and
 * deliberately marked for verification rather than treated as automatically
 * editable.
 */
import { normalize, type SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";

export interface AnnotationMatchBlock {
  id: string;
  line_start?: number;
  line_end?: number;
}

export interface AnnotationMatch {
  file: string;
  block_id: string;
  line_start?: number;
  line_end?: number;
  score: number;
  /** Present for a contiguous source range; omitted for legacy single-block matches. */
  block_ids?: string[];
  blocks?: AnnotationMatchBlock[];
  match_type?: "single_block" | "multi_block";
}

export interface Reliability {
  status: "reliable" | "verify" | "unsupported";
  warnings: string[];
}

const MATCH_THRESHOLD = 0.5;

/** Match PDF line-break hyphenation without treating the split as a source mismatch. */
function normalizeForMatch(value: string): string {
  return normalize(value)
    .replace(/([a-zà-ÿ])-\s*([a-zà-ÿ])/gi, "$1$2")
    .replace(/[.,!?;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Fraction of the quote's significant (length > 2) words found in the block's normalized text. */
function scoreText(quoteWords: string[], text: string): number {
  if (quoteWords.length === 0) return 0;
  const hits = quoteWords.filter((word) => text.includes(word)).length;
  return hits / quoteWords.length;
}

function scoreBlock(quoteWords: string[], block: SourceBlock): number {
  return scoreText(quoteWords, normalizeForMatch(block.normalized));
}

export function findBestMatch(quote: string, blocks: SourceBlock[]): AnnotationMatch | null {
  const normalizedQuote = normalizeForMatch(quote);
  const words = normalizedQuote.split(" ").filter((w) => w.length > 2);
  if (words.length === 0 || blocks.length === 0) return null;

  let bestRange: { blocks: SourceBlock[]; score: number; exact: boolean } | null = null;
  const blocksByFile = new Map<string, SourceBlock[]>();
  for (const block of blocks) {
    const fileBlocks = blocksByFile.get(block.file) ?? [];
    fileBlocks.push(block);
    blocksByFile.set(block.file, fileBlocks);
  }

  for (const fileBlocks of blocksByFile.values()) {
    fileBlocks.sort((a, b) => a.block_index - b.block_index);
    for (let start = 0; start < fileBlocks.length; start += 1) {
      let combined = "";
      // Long visual selections can cover a whole section; keep the search bounded
      // while allowing the manual-validation cases to span more than six blocks.
      for (let end = start; end < Math.min(fileBlocks.length, start + 24); end += 1) {
        const blockText = normalizeForMatch(fileBlocks[end]?.normalized ?? "");
        combined = combined ? `${combined} ${blockText}` : blockText;
        const range = fileBlocks.slice(start, end + 1);
        const exact = combined.includes(normalizedQuote);
        const score = scoreText(words, combined);
        if (!bestRange || (exact && !bestRange.exact) || (exact === bestRange.exact && (score > bestRange.score || (score === bestRange.score && range.length < bestRange.blocks.length)))) {
          bestRange = { blocks: range, score, exact };
        }
      }
    }
  }

  if (bestRange?.exact && bestRange.blocks.length > 1) {
    return {
      file: bestRange.blocks[0]?.file ?? "",
      block_id: bestRange.blocks[0]?.id ?? "",
      block_ids: bestRange.blocks.map((block) => block.id),
      blocks: bestRange.blocks.map((block) => ({ id: block.id, line_start: block.line_start, line_end: block.line_end })),
      match_type: "multi_block",
      line_start: bestRange.blocks[0]?.line_start,
      line_end: bestRange.blocks.at(-1)?.line_end,
      score: bestRange.score,
    };
  }

  let best: { block: SourceBlock; score: number } | null = null;
  for (const block of blocks) {
    const score = scoreBlock(words, block);
    if (!best || score > best.score) best = { block, score };
  }
  if (!best || best.score < MATCH_THRESHOLD) return null;
  return {
    file: best.block.file,
    block_id: best.block.id,
    line_start: best.block.line_start,
    line_end: best.block.line_end,
    score: best.score,
  };
}

const SEVERITY: Record<Reliability["status"], number> = {
  reliable: 0,
  verify: 1,
  unsupported: 2,
};

/** Ported from `assessMatch()`'s scoring conditions (_legacy/index.html:430), with an
 * explicit verification warning for contiguous multi-block source ranges. */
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

  if (match.match_type === "multi_block") {
    raise("verify");
    warnings.push(`Source match spans ${match.block_ids?.length ?? 2} adjacent blocks; verify the complete source range.`);
  }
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
