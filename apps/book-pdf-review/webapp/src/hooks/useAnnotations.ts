/**
 * Annotation list state + localStorage persistence.
 *
 * Book identity is part of the browser key when the active review context is
 * known. The no-argument form remains available for isolated unit tests and
 * legacy callers; the app passes null until Review Core identifies the book so
 * stale annotations are never shown during startup.
 */
import { useCallback, useEffect, useState } from "react";
import { buildPdfContext, type AnnotationRecord } from "../lib/exportSchemaV2";
import type { SelectionMeta } from "../lib/textSelection";

export const DEFAULT_STORAGE_KEY = "pdf-review-webapp-annotations";

function storageKeyForBook(bookIdentity?: string | null): string | null {
  if (bookIdentity === undefined) return DEFAULT_STORAGE_KEY;
  return bookIdentity ? `${DEFAULT_STORAGE_KEY}:${encodeURIComponent(bookIdentity)}` : null;
}

function readStored(storageKey: string | null): AnnotationRecord[] {
  if (typeof window === "undefined" || !storageKey) return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as AnnotationRecord[]) : [];
  } catch {
    return [];
  }
}

export function useAnnotations(bookIdentity?: string | null) {
  const storageKey = storageKeyForBook(bookIdentity);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>(() => readStored(storageKey));

  useEffect(() => {
    setAnnotations(readStored(storageKey));
  }, [storageKey]);

  const persist = useCallback((next: AnnotationRecord[]) => {
    setAnnotations(next);
    if (storageKey) window.localStorage.setItem(storageKey, JSON.stringify(next));
  }, [storageKey]);

  const add = useCallback(
    (record: AnnotationRecord) => persist([...readStored(storageKey), record]),
    [persist, storageKey],
  );

  const edit = useCallback(
    (id: string, comment: string) => {
      persist(readStored(storageKey).map((a) => (a.id === id ? { ...a, comment } : a)));
    },
    [persist, storageKey],
  );

  const remove = useCallback(
    (id: string) => persist(readStored(storageKey).filter((a) => a.id !== id)),
    [persist, storageKey],
  );

  const clear = useCallback(() => persist([]), [persist]);

  const updateSelection = useCallback(
    (id: string, selection: SelectionMeta) => {
      // Reflow can report several annotations in one render pass. Read the
      // synchronously persisted list for each update so React's batched state
      // snapshot cannot make a later annotation overwrite earlier repairs.
      persist(readStored(storageKey).map((annotation) => (
        annotation.id === id
          ? { ...annotation, selection, pdf_context: buildPdfContext(annotation.quote, selection) }
          : annotation
      )));
    },
    [persist, storageKey],
  );

  return { annotations, add, edit, remove, clear, updateSelection };
}
