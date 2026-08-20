import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAnnotations } from "./useAnnotations";
import type { AnnotationRecord } from "../lib/exportSchemaV2";

const STORAGE_KEY = "pdf-review-webapp-annotations";

function makeRecord(id: string, comment = "comment"): AnnotationRecord {
  return {
    id,
    created_at: new Date().toISOString(),
    schema_version: 2,
    quote: "quote",
    comment,
    selection: { pages: [1], page_start: 1, page_end: 1, page_count: 1, char_count: 5, rects: [] },
    source: null,
    source_context: null,
    pdf_context: { selected_text: "quote", page_start: 1, page_end: 1, page_count: 1, pages: [] },
    visual_context: null,
    reliability: { status: "unsupported", warnings: [] },
    agent_instructions: { verify_before_editing: true, warnings: [] },
  };
}

afterEach(() => {
  window.localStorage.removeItem(STORAGE_KEY);
  window.localStorage.removeItem(`${STORAGE_KEY}:apps%2Fbook-pdf-review%2Fpublic%2Fsecond-fixture-book%2Fbook.pdf`);
});

describe("useAnnotations", () => {
  it("starts empty when nothing is stored", () => {
    const { result } = renderHook(() => useAnnotations());
    expect(result.current.annotations).toEqual([]);
  });

  it("restores previously persisted annotations on mount", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([makeRecord("ann-1")]));
    const { result } = renderHook(() => useAnnotations());
    expect(result.current.annotations).toHaveLength(1);
    expect(result.current.annotations[0]?.id).toBe("ann-1");
  });

  it("isolates persisted annotations by book identity", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([makeRecord("legacy-ann")]));
    window.localStorage.setItem(`${STORAGE_KEY}:apps%2Fbook-pdf-review%2Fpublic%2Fsecond-fixture-book%2Fbook.pdf`, JSON.stringify([makeRecord("fixture-ann")]));

    const { result } = renderHook(() => useAnnotations("apps/book-pdf-review/public/second-fixture-book/book.pdf"));

    expect(result.current.annotations.map((annotation) => annotation.id)).toEqual(["fixture-ann"]);
  });

  it("adds an annotation and persists it", () => {
    const { result } = renderHook(() => useAnnotations());
    act(() => result.current.add(makeRecord("ann-1")));

    expect(result.current.annotations).toHaveLength(1);
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe("ann-1");
  });

  it("edits an annotation's comment in place", () => {
    const { result } = renderHook(() => useAnnotations());
    act(() => result.current.add(makeRecord("ann-1", "original")));
    act(() => result.current.edit("ann-1", "updated"));

    expect(result.current.annotations[0]?.comment).toBe("updated");
  });

  it("updates an annotation's selection geometry and PDF context together", () => {
    const { result } = renderHook(() => useAnnotations());
    act(() => result.current.add(makeRecord("ann-1")));
    const selection = {
      pages: [2],
      page_start: 2,
      page_end: 2,
      page_count: 1,
      char_count: 5,
      rects: [{ page: 2, rects: [{ x: 10, y: 20, width: 30, height: 12 }] }],
    };
    act(() => result.current.updateSelection("ann-1", selection));

    expect(result.current.annotations[0]?.selection).toEqual(selection);
    expect(result.current.annotations[0]?.pdf_context).toEqual({
      selected_text: "quote",
      page_start: 2,
      page_end: 2,
      page_count: 1,
      pages: [{ page: 2, text_excerpt: "" }],
    });
    expect(result.current.annotations[0]?.comment).toBe("comment");
  });

  it("preserves every annotation when several reflow updates arrive in one batch", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([makeRecord("ann-1"), makeRecord("ann-2")]));
    const { result } = renderHook(() => useAnnotations());
    const first = {
      pages: [2], page_start: 2, page_end: 2, page_count: 1, char_count: 5,
      rects: [{ page: 2, rects: [{ x: 10, y: 20, width: 30, height: 12 }] }],
    };
    const second = {
      pages: [8], page_start: 8, page_end: 8, page_count: 1, char_count: 5,
      rects: [{ page: 8, rects: [{ x: 40, y: 50, width: 60, height: 12 }] }],
    };

    act(() => {
      result.current.updateSelection("ann-1", first);
      result.current.updateSelection("ann-2", second);
    });

    expect(result.current.annotations.map((annotation) => annotation.selection.pages)).toEqual([[2], [8]]);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]").map((annotation: AnnotationRecord) => annotation.selection.pages)).toEqual([[2], [8]]);
  });

  it("removes an annotation", () => {
    const { result } = renderHook(() => useAnnotations());
    act(() => result.current.add(makeRecord("ann-1")));
    act(() => result.current.remove("ann-1"));

    expect(result.current.annotations).toEqual([]);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]")).toEqual([]);
  });
});
