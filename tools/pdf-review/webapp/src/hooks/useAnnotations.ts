/**
 * Annotation list state + localStorage persistence — ported from the
 * legacy viewer's own pattern (`_legacy/index.html`: an in-memory array
 * mirrored to `localStorage['pdf-review-poc-annotations']` on every
 * mutation, surviving a page reload; no server round-trip). Own storage
 * key (`pdf-review-webapp-annotations`) so this isolated workspace never
 * collides with the legacy viewer's saved annotations.
 */
import { useCallback, useState } from "react";
import { buildPdfContext, type AnnotationRecord } from "../lib/exportSchemaV2";
import type { SelectionMeta } from "../lib/textSelection";

const STORAGE_KEY = "pdf-review-webapp-annotations";

function readStored(): AnnotationRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AnnotationRecord[]) : [];
  } catch {
    return [];
  }
}

export function useAnnotations() {
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>(readStored);

  const persist = useCallback((next: AnnotationRecord[]) => {
    setAnnotations(next);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }, []);

  const add = useCallback(
    (record: AnnotationRecord) => persist([...readStored(), record]),
    [persist],
  );

  const edit = useCallback(
    (id: string, comment: string) => {
      persist(readStored().map((a) => (a.id === id ? { ...a, comment } : a)));
    },
    [persist],
  );

  const remove = useCallback(
    (id: string) => persist(readStored().filter((a) => a.id !== id)),
    [persist],
  );

  const clear = useCallback(() => persist([]), [persist]);

  const updateSelection = useCallback(
    (id: string, selection: SelectionMeta) => {
      // Reflow can report several annotations in one render pass. Read the
      // synchronously persisted list for each update so React's batched state
      // snapshot cannot make a later annotation overwrite earlier repairs.
      persist(readStored().map((annotation) => (
        annotation.id === id
          ? { ...annotation, selection, pdf_context: buildPdfContext(annotation.quote, selection) }
          : annotation
      )));
    },
    [persist],
  );

  return { annotations, add, edit, remove, clear, updateSelection };
}
