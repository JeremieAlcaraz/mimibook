/**
 * Live bounded reading context — ported from the legacy viewer's
 * `getVisibleContext()`/`getChatResource()` (`_legacy/index.html`): the
 * primarily visible page's text (or the current selection's page, if
 * there's a live selection), trimmed to `buildVisibleContext`'s bounds,
 * with matched source-map block IDs attached. This is what both the
 * Annotation and Chat tabs' "what will be sent" context is built from.
 *
 * Explicit selections still use T10's full `findBestMatch` mapping. Ordinary
 * page changes use a linear single-block overlap matcher instead: this is
 * informational context, and running the exhaustive multi-block annotation
 * search during navigation previously blocked the main thread for seconds.
 */
import { useEffect, useState } from "react";
import { findBestMatch } from "../lib/annotationMatch";
import { pageText } from "../lib/pageText";
import { getSelectionMeta } from "../lib/textSelection";
import { buildVisibleContext, type VisibleContext } from "../lib/visibleContext";
import { bestBlockForPageText, normalize, type SourceBlock } from "../lib/sourceMap";

const VISIBLE_TEXT_MATCH_SLICE = 1800;

/** Computed fresh (reads live selection/DOM) rather than memoized — the chat
 * transport calls this again at send time, same as the legacy viewer's
 * `getChatResource()`, so it always reflects the selection at send time. */
export function computeVisibleContext(
  pageNumber: number | null,
  blocks: SourceBlock[],
): VisibleContext {
  const selection = typeof window !== "undefined" ? window.getSelection() : null;
  const meta = selection ? getSelectionMeta(selection) : null;
  const selectedText = meta ? (selection?.toString().trim() ?? "") : "";
  const effectivePage = pageNumber ?? meta?.page_start ?? null;
  const visibleText = effectivePage ? pageText(effectivePage) : "";
  const selectedMatch = selectedText ? findBestMatch(selectedText, blocks) : null;
  const visibleBlock = !selectedText && visibleText
    ? bestBlockForPageText(normalize(visibleText.slice(0, VISIBLE_TEXT_MATCH_SLICE)), blocks)
    : null;

  return buildVisibleContext({
    pageNumber: effectivePage,
    visibleText,
    selectedText,
    sourceBlockIds: selectedMatch ? [selectedMatch.block_id] : visibleBlock ? [visibleBlock.id] : [],
  });
}

/** Live-updating view of `computeVisibleContext`, for the "what will be sent" cards. */
export function useVisibleContext(pageNumber: number | null, blocks: SourceBlock[]): VisibleContext {
  const [context, setContext] = useState<VisibleContext>(() => computeVisibleContext(pageNumber, blocks));

  useEffect(() => {
    setContext(computeVisibleContext(pageNumber, blocks));
  }, [pageNumber, blocks]);

  return context;
}
