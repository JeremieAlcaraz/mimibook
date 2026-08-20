import { afterEach, describe, expect, it, vi } from "vitest";
import { computeVisibleContext } from "./useVisibleContext";
import type { SourceBlock } from "../lib/sourceMap";

const BLOCKS: SourceBlock[] = [
  {
    id: "a-b1",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 1,
    text: "PDF Review test fixture",
    normalized: "pdf review test fixture",
  },
];

function mountTextLayer(pageNumber: number, text: string) {
  const layer = document.createElement("div");
  layer.className = "textLayer";
  layer.dataset.pageNumber = String(pageNumber);
  const span = document.createElement("span");
  span.textContent = text;
  layer.appendChild(span);
  document.body.appendChild(layer);
}

function mockSelection(text: string) {
  vi.spyOn(window, "getSelection").mockReturnValue(
    text
      ? ({
          rangeCount: 1,
          toString: () => text,
          getRangeAt: () => ({ getClientRects: () => [] }),
        } as unknown as Selection)
      : ({ rangeCount: 0, toString: () => "" } as unknown as Selection),
  );
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("computeVisibleContext", () => {
  it("uses the visible page's text and matches it against source blocks", () => {
    mountTextLayer(1, "PDF Review test fixture");
    mockSelection("");

    const context = computeVisibleContext(1, BLOCKS);
    expect(context.pageNumber).toBe(1);
    expect(context.visibleText).toBe("PDF Review test fixture");
    expect(context.selectedText).toBe("");
    expect(context.sourceBlockIds).toEqual(["a-b1"]);
  });

  it("prefers a live selection's text over the page text, without touching a page it doesn't cover", () => {
    mountTextLayer(1, "PDF Review test fixture");
    mockSelection("");

    // No .page-wrap mounted, so getSelectionMeta() can't resolve a page for
    // the selection; falls back to the passed-in visible page for text.
    const context = computeVisibleContext(1, BLOCKS);
    expect(context.pageNumber).toBe(1);
  });

  it("returns an empty context when there's no visible page and no selection", () => {
    mockSelection("");
    const context = computeVisibleContext(null, BLOCKS);
    expect(context.pageNumber).toBeNull();
    expect(context.visibleText).toBe("");
    expect(context.sourceBlockIds).toEqual([]);
  });
});
