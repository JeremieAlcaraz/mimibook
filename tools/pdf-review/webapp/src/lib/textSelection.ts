/**
 * Selection metadata capture — ported verbatim from
 * `tools/pdf-review/_legacy/index.html`'s `getSelectionMeta()` (the legacy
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
  /** Rendered page sizes at capture/reflow time, used to reproject saved rects. */
  page_sizes?: Record<number, { width: number; height: number }>;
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

function mergeSelectionRects(rects: DOMRect[]): DOMRect[] {
  const sorted = [...rects].sort((a, b) => {
    const byTop = a.top - b.top;
    return Math.abs(byTop) > 1.5 ? byTop : a.left - b.left;
  });
  const merged: DOMRect[] = [];
  for (const rect of sorted) {
    const previous = merged.at(-1);
    if (
      previous &&
      Math.abs(previous.top - rect.top) <= 1.5 &&
      Math.abs(previous.height - rect.height) <= 2 &&
      rect.left <= previous.right + 2.5
    ) {
      const right = Math.max(previous.right, rect.right);
      const bottom = Math.max(previous.bottom, rect.bottom);
      merged[merged.length - 1] = {
        x: previous.left,
        y: previous.top,
        left: previous.left,
        top: previous.top,
        right,
        bottom,
        width: right - previous.left,
        height: bottom - previous.top,
        toJSON: () => ({}),
      } as DOMRect;
    } else {
      merged.push(rect);
    }
  }
  return merged;
}

/**
 * PDF.js text spans can make a broad Range rectangle include trailing line
 * space. Measuring the selected text node one character at a time gives us
 * the tight glyph run bounds that the persistent overlay needs. The fallback
 * preserves the jsdom/older-browser contract and handles non-text selections.
 */
function getPreciseSelectionRects(range: Range): DOMRect[] {
  const fallback = Array.from(range.getClientRects());
  if (typeof document === "undefined" || typeof NodeFilter === "undefined") return fallback;
  if (typeof range.cloneRange !== "function" || typeof range.intersectsNode !== "function") return fallback;

  const root = range.commonAncestorContainer;
  const textNodes: Text[] = [];
  if (root.nodeType === Node.TEXT_NODE) textNodes.push(root as Text);
  // A PDF.js selection commonly spans sibling text-layer spans. Walking only
  // the common ancestor misses later siblings when that ancestor is itself a
  // text span. Walk the full text layer/page roots covered by the range so a
  // long quote and its geometry stay in sync.
  const rootElement = root.nodeType === Node.TEXT_NODE ? root.parentElement : (root as Element);
  const roots = rootElement?.closest<HTMLElement>(".textLayer")
    ? [rootElement.closest<HTMLElement>(".textLayer") as HTMLElement]
    : [...(rootElement?.querySelectorAll<HTMLElement>(".textLayer") ?? [])];
  const seen = new Set<Text>();
  for (const walkerRoot of roots.length ? roots : [rootElement ?? root]) {
    const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const textNode = node as Text;
      if (!seen.has(textNode)) {
        seen.add(textNode);
        textNodes.push(textNode);
      }
      node = walker.nextNode();
    }
  }

  const precise: Array<{ rect: DOMRect; char: string }> = [];
  for (const textNode of textNodes) {
    const text = textNode.textContent ?? "";
    if (!text || !range.intersectsNode(textNode)) continue;
    const start = range.startContainer === textNode ? range.startOffset : 0;
    const end = range.endContainer === textNode ? range.endOffset : text.length;
    if (end <= start) continue;

    for (let offset = start; offset < end; offset += 1) {
      const characterRange = document.createRange();
      characterRange.setStart(textNode, offset);
      characterRange.setEnd(textNode, offset + 1);
      for (const rect of Array.from(characterRange.getClientRects())) {
        if (rect.width > 0 && rect.height > 0) precise.push({ rect, char: text[offset] ?? "" });
      }
    }
  }

  if (precise.length === 0) return fallback;

  // A PDF text item can contain a trailing whitespace run used for line
  // spacing/justification. Keep internal spaces, but never paint those runs
  // as a visual margin after the last visible character on a line.
  const lines = new Map<string, Array<{ rect: DOMRect; char: string }>>();
  for (const item of precise) {
    const key = `${Math.round(item.rect.top * 2) / 2}:${Math.round(item.rect.height * 2) / 2}`;
    const line = lines.get(key) ?? [];
    line.push(item);
    lines.set(key, line);
  }

  const trimmed = [...lines.values()].flatMap((line) => {
    line.sort((a, b) => a.rect.left - b.rect.left);
    const firstVisible = line.findIndex((item) => item.char.trim() !== "");
    const lastVisible = [...line].reverse().findIndex((item) => item.char.trim() !== "");
    if (firstVisible < 0) return [];
    const end = line.length - lastVisible;
    return line.slice(firstVisible, end).map((item) => item.rect);
  });

  return mergeSelectionRects(trimmed);
}

/**
 * Computes the same shape the legacy viewer's `getSelectionMeta()` does:
 * which `.page-wrap` pages the selection covers, and the selection's
 * client rects translated into page-relative coordinates for each of them.
 * Returns `null` for an empty/collapsed selection, same as the source.
 */
export function getSelectionMetaFromRange(range: Range, selectedText = range.toString()): SelectionMeta | null {
  if (!selectedText.trim()) return null;

  const rects = getPreciseSelectionRects(range);
  const pageWraps = [...document.querySelectorAll<HTMLElement>(".page-wrap")];

  const pages = pageWraps
    .filter((page) => rects.some((rect) => rectIntersectsPage(rect, page.getBoundingClientRect())))
    .map((page) => Number(page.dataset.pageNumber))
    .filter((n) => Number.isFinite(n));
  const uniquePages = [...new Set(pages)].sort((a, b) => a - b);

  const pageRects: SelectionPageRects[] = [];
  const pageSizes: Record<number, { width: number; height: number }> = {};
  for (const page of pageWraps) {
    const pageNumber = Number(page.dataset.pageNumber);
    if (!uniquePages.includes(pageNumber)) continue;
    const pageRect = page.getBoundingClientRect();
    if (Number.isFinite(pageNumber) && pageRect.width > 0 && pageRect.height > 0) {
      pageSizes[pageNumber] = { width: pageRect.width, height: pageRect.height };
    }
  }
  for (const page of pageWraps) {
    const pageNumber = Number(page.dataset.pageNumber);
    if (!uniquePages.includes(pageNumber)) continue;
    const pageRect = page.getBoundingClientRect();
    const rectsForPage = rects
      .filter((rect) => rectIntersectsPage(rect, pageRect))
      // Keep a bounded payload, but cover long single-page selections such as
      // the H-02-R2 manual-validation range without silently truncating them.
      .slice(0, 32)
      .map((rect) => {
        const left = Math.max(rect.left, pageRect.left);
        const top = Math.max(rect.top, pageRect.top);
        const right = Math.min(rect.right, pageRect.right);
        const bottom = Math.min(rect.bottom, pageRect.bottom);
        return {
          x: Number(Math.max(0, left - pageRect.left).toFixed(1)),
          y: Number(Math.max(0, top - pageRect.top).toFixed(1)),
          width: Number(Math.max(0, right - left).toFixed(1)),
          height: Number(Math.max(0, bottom - top).toFixed(1)),
        };
      });
    if (rectsForPage.length) pageRects.push({ page: pageNumber, rects: rectsForPage });
  }

  return {
    pages: uniquePages,
    page_start: uniquePages[0] ?? null,
    page_end: uniquePages.at(-1) ?? null,
    page_count: uniquePages.length,
    char_count: selectedText.trim().length,
    rects: pageRects,
    page_sizes: pageSizes,
  };
}

export function getSelectionMeta(selection: Selection | null): SelectionMeta | null {
  if (!selection || selection.rangeCount === 0 || selection.toString().trim() === "") return null;
  return getSelectionMetaFromRange(selection.getRangeAt(0), selection.toString());
}

export type SelectionReflowResult =
  | { status: "matched"; meta: SelectionMeta }
  | { status: "not-found" | "ambiguous"; meta: null };

interface TextPosition {
  node: Text;
  offset: number;
}

function normalizedText(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

function getTextNodesForPages(pageNumbers: number[]): Text[] {
  const wanted = new Set(pageNumbers);
  const nodes: Text[] = [];
  for (const page of [...document.querySelectorAll<HTMLElement>(".page-wrap")]) {
    const pageNumber = Number(page.dataset.pageNumber);
    if (wanted.size > 0 && !wanted.has(pageNumber)) continue;
    const textLayer = page.querySelector<HTMLElement>(".textLayer");
    if (!textLayer || typeof NodeFilter === "undefined") continue;
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if ((node.textContent ?? "").length > 0) nodes.push(node as Text);
      node = walker.nextNode();
    }
  }
  return nodes;
}

/** Rebuilds selection rectangles from the current PDF.js text layer after a PDF reflow. */
export function reflowSelectionFromQuote(quote: string, pageNumbers: number[] = []): SelectionReflowResult {
  const target = normalizedText(quote);
  if (!target) return { status: "not-found", meta: null };

  const positions: TextPosition[] = [];
  let text = "";
  for (const node of getTextNodesForPages(pageNumbers)) {
    const nodeText = node.textContent ?? "";
    // PDF.js usually stores one visual line per span. Adjacent spans do not
    // contribute a separator to parent.textContent, so insert a synthetic
    // space between nodes when the previous node did not already end in
    // whitespace. Without this, a layout change can make a real quote such
    // as "d’eau et" appear as "d’eauet" and silently defeat reflow.
    if (text && !text.endsWith(" ") && nodeText && !/^\s/.test(nodeText)) {
      text += " ";
      positions.push({ node, offset: 0 });
    }
    for (let offset = 0; offset < nodeText.length; offset += 1) {
      const char = node.textContent?.[offset] ?? "";
      if (/\s/.test(char)) {
        if (text && !text.endsWith(" ")) {
          text += " ";
          positions.push({ node, offset });
        }
      } else {
        text += char.normalize("NFC");
        positions.push({ node, offset });
      }
    }
  }

  const matches: number[] = [];
  let from = 0;
  while (from <= text.length - target.length) {
    const index = text.indexOf(target, from);
    if (index < 0) break;
    matches.push(index);
    from = index + 1;
  }
  if (matches.length !== 1) {
    return { status: matches.length === 0 ? "not-found" : "ambiguous", meta: null };
  }

  const matchIndex = matches[0];
  if (matchIndex === undefined) return { status: "not-found", meta: null };
  const start = positions[matchIndex];
  const end = positions[matchIndex + target.length - 1];
  if (!start || !end) return { status: "not-found", meta: null };
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  const meta = getSelectionMetaFromRange(range, quote);
  return meta && meta.rects.length > 0
    ? { status: "matched", meta }
    : { status: "not-found", meta: null };
}
