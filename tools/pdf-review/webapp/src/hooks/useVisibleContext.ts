/**
 * Live bounded reading context — ported from the legacy viewer's
 * `getVisibleContext()`/`getChatResource()` (`_legacy/index.html`): the
 * primarily visible page's text (or the current selection's page, if
 * there's a live selection), trimmed to `buildVisibleContext`'s bounds,
 * with matched source-map block IDs attached. This is what both the
 * Annotation and Chat tabs' "what will be sent" context is built from.
 *
 * Matching reuses T10's `findBestMatch` word-overlap heuristic against the
 * selection (or a leading slice of the visible page text) — the legacy
 * viewer's own `getVisibleContext()` allows low-confidence matches here
 * (`includeLowConfidence: true`) since this is informational context, not
 * a saved annotation's reliability, so no threshold beyond `findBestMatch`'s
 * own is applied.
 */
import { useEffect, useState } from "react";
import { findBestMatch } from "../lib/annotationMatch";
import { pageText } from "../lib/pageText";
import { getSelectionMeta } from "../lib/textSelection";
import { buildVisibleContext, type VisibleContext } from "../lib/visibleContext";
import type { SourceBlock } from "../lib/sourceMap";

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
  const matchText = selectedText || visibleText.slice(0, VISIBLE_TEXT_MATCH_SLICE);
  const match = matchText ? findBestMatch(matchText, blocks) : null;

  return buildVisibleContext({
    pageNumber: effectivePage,
    visibleText,
    selectedText,
    sourceBlockIds: match ? [match.block_id] : [],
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
