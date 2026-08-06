import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useVisibleSourceFiles } from "./useVisibleSourceFiles";
import type { SourceBlock } from "../lib/sourceMap";

const BLOCKS: SourceBlock[] = [
  {
    id: "b1",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 1,
    text: "PDF Review test fixture",
    normalized: "pdf review test fixture",
  },
];

function mountTextLayer(pageNumber: number, text: string) {
  const el = document.createElement("div");
  el.className = "textLayer";
  el.dataset.pageNumber = String(pageNumber);
  el.textContent = text;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("useVisibleSourceFiles", () => {
  it("returns no files when no page is visible yet", () => {
    const { result } = renderHook(() => useVisibleSourceFiles(null, BLOCKS));
    expect(result.current).toEqual([]);
  });

  it("matches the file whose block text is on the visible page's text layer", () => {
    mountTextLayer(1, "PDF Review test fixture");
    const { result } = renderHook(() => useVisibleSourceFiles(1, BLOCKS));
    expect(result.current).toEqual(["book/manuscript/chapters/00-a.md"]);
  });

  it("returns no files when the visible page has no matching text layer in the DOM", () => {
    const { result } = renderHook(() => useVisibleSourceFiles(99, BLOCKS));
    expect(result.current).toEqual([]);
  });
});
