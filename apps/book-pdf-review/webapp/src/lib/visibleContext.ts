/**
 * Bounded visible-reading context — ported verbatim from
 * `apps/book-pdf-review/_legacy/context.js` (`buildVisibleContext`,
 * `selectPrimaryVisiblePage`, `VISIBLE_CONTEXT_LIMITS`), the same module
 * both the Annotation and Chat tabs' "what will be sent" cards use in the
 * legacy viewer. Not from Plannotator: Plannotator has no notion of a
 * bounded, no-manuscript-path context sent to a chat backend.
 */

export const VISIBLE_CONTEXT_LIMITS = Object.freeze({
  visibleText: 6000,
  selectedText: 2000,
  sourceBlockIds: 12,
});

function cleanText(value: string | null | undefined): string {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function truncate(value: string | null | undefined, limit: number): string {
  return cleanText(value).slice(0, limit);
}

function validBlockId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value);
}

export interface VisiblePageEntry {
  pageNumber: number;
  intersectionRatio: number;
  visiblePixels: number;
  distanceToCenter: number;
}

/** Picks the primary visible page from a set of intersection candidates: highest
 * intersection ratio, then most visible pixels, then closest to viewport center. */
export function selectPrimaryVisiblePage(entries: VisiblePageEntry[]): number | null {
  return (
    [...entries]
      .filter(
        (entry) =>
          Number.isInteger(entry.pageNumber) && entry.pageNumber > 0 && entry.intersectionRatio > 0,
      )
      .sort(
        (a, b) =>
          b.intersectionRatio - a.intersectionRatio ||
          b.visiblePixels - a.visiblePixels ||
          a.distanceToCenter - b.distanceToCenter ||
          a.pageNumber - b.pageNumber,
      )[0]?.pageNumber ?? null
  );
}

export interface VisibleContext {
  pageNumber: number | null;
  visibleText: string;
  selectedText: string;
  sourceBlockIds: string[];
}

export function buildVisibleContext({
  pageNumber,
  visibleText,
  selectedText,
  sourceBlockIds,
}: {
  pageNumber: number | null;
  visibleText: string;
  selectedText: string;
  sourceBlockIds: string[];
}): VisibleContext {
  const ids = [...new Set((sourceBlockIds || []).filter(validBlockId))].slice(
    0,
    VISIBLE_CONTEXT_LIMITS.sourceBlockIds,
  );
  return {
    pageNumber: Number.isInteger(pageNumber) && (pageNumber as number) > 0 ? pageNumber : null,
    visibleText: truncate(visibleText, VISIBLE_CONTEXT_LIMITS.visibleText),
    selectedText: truncate(selectedText, VISIBLE_CONTEXT_LIMITS.selectedText),
    sourceBlockIds: ids,
  };
}
