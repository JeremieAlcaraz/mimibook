/**
 * Selection metadata capture — ported verbatim from
 * `tools/pdf-review/public/index.html`'s `getSelectionMeta()` (the legacy
 * viewer's "Use selected text" handler). Not from Plannotator: Plannotator's
 * selection surface is HTML block content, not PDF pages, so there is no
 * page/rect metadata to port from there — this is the actual data PDF
 * Review's own backend needs (schema v2 `selection` field, T10/T11).
 */

export interface SelectionPageRects {
  page: number;
  rects: Array<{ x: number; y: number; width: number; height: number }>;
}

export interface SelectionMeta {
  pages: number[];
  page_start: number | null;
  page_end: number | null;
  page_count: number;
  char_count: number;
  rects: SelectionPageRects[];
}

function rectIntersectsPage(rect: DOMRect, pageRect: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    !(
      rect.right < pageRect.left ||
      rect.left > pageRect.right ||
      rect.bottom < pageRect.top ||
      rect.top > pageRect.bottom
    )
  );
}

/**
 * Computes the same shape the legacy viewer's `getSelectionMeta()` does:
 * which `.page-wrap` pages the selection covers, and the selection's
 * client rects translated into page-relative coordinates for each of them.
 * Returns `null` for an empty/collapsed selection, same as the source.
 */
export function getSelectionMeta(selection: Selection | null): SelectionMeta | null {
  if (!selection || selection.rangeCount === 0 || selection.toString().trim() === "") return null;

  const range = selection.getRangeAt(0);
  const rects = [...range.getClientRects()];
  const pageWraps = [...document.querySelectorAll<HTMLElement>(".page-wrap")];

  const pages = pageWraps
    .filter((page) => rects.some((rect) => rectIntersectsPage(rect, page.getBoundingClientRect())))
    .map((page) => Number(page.dataset.pageNumber))
    .filter((n) => Number.isFinite(n));
  const uniquePages = [...new Set(pages)].sort((a, b) => a - b);

  const pageRects: SelectionPageRects[] = [];
  for (const page of pageWraps) {
    const pageNumber = Number(page.dataset.pageNumber);
    if (!uniquePages.includes(pageNumber)) continue;
    const pageRect = page.getBoundingClientRect();
    const rectsForPage = rects
      .filter((rect) => rectIntersectsPage(rect, pageRect))
      .slice(0, 24)
      .map((rect) => ({
        x: Number(Math.max(0, rect.left - pageRect.left).toFixed(1)),
        y: Number(Math.max(0, rect.top - pageRect.top).toFixed(1)),
        width: Number(Math.min(rect.width, pageRect.width).toFixed(1)),
        height: Number(Math.min(rect.height, pageRect.height).toFixed(1)),
      }));
    if (rectsForPage.length) pageRects.push({ page: pageNumber, rects: rectsForPage });
  }

  return {
    pages: uniquePages,
    page_start: uniquePages[0] ?? null,
    page_end: uniquePages.at(-1) ?? null,
    page_count: uniquePages.length,
    char_count: selection.toString().trim().length,
    rects: pageRects,
  };
}
