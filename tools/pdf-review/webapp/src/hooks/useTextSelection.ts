/**
 * Detects a text selection made inside the PDF viewer and turns it into
 * enough state to anchor a comment popover near it — the trigger for
 * Plannotator's real `CommentPopover.tsx` (ported in `AnnotationDraftForm.tsx`,
 * T09), not an invented one. Plannotator shows its popover on release of a
 * selection made over its own HTML block content; here the equivalent
 * "made over the document" check is `getSelectionMeta` returning at least
 * one covered page, since selecting sidebar/panel text never touches a
 * `.page-wrap`.
 */
import { useCallback, useEffect, useState } from "react";
import { getSelectionMeta, type SelectionMeta } from "../lib/textSelection";

export interface TextSelectionPageSize {
  width: number;
  height: number;
}

export interface TextSelectionState {
  /** The selected text, trimmed — shown truncated in the popover header. */
  contextText: string;
  /** Anchor for positioning the popover, same as Plannotator's `anchorRect`. */
  anchorRect: DOMRect;
  meta: SelectionMeta;
  /** Page dimensions at capture time, used to keep the overlay aligned after resize. */
  pageSizes: Record<number, TextSelectionPageSize>;
}

export function useTextSelection() {
  const [selection, setSelection] = useState<TextSelectionState | null>(null);

  useEffect(() => {
    function handlePointerUp() {
      const sel = window.getSelection();
      const contextText = sel?.toString().trim() ?? "";
      if (!sel || !contextText) return;

      const meta = getSelectionMeta(sel);
      if (!meta || meta.pages.length === 0) return;

      const anchorRect = sel.getRangeAt(0).getBoundingClientRect();
      const pageSizes = Object.fromEntries(
        meta.pages.flatMap((pageNumber) => {
          const page = document.querySelector<HTMLElement>(
            `.page-wrap[data-page-number="${pageNumber}"]`,
          );
          if (!page) return [];
          const rect = page.getBoundingClientRect();
          return [[pageNumber, { width: rect.width, height: rect.height }]] as const;
        }),
      );
      setSelection({ contextText, anchorRect, meta, pageSizes });
      // The browser's native selection and our captured overlay would otherwise
      // stack visually. The overlay becomes the single source of truth as soon
      // as the draft form takes focus.
      sel.removeAllRanges?.();
    }

    document.addEventListener("pointerup", handlePointerUp);
    return () => document.removeEventListener("pointerup", handlePointerUp);
  }, []);

  const clear = useCallback(() => setSelection(null), []);

  return { selection, clear };
}
