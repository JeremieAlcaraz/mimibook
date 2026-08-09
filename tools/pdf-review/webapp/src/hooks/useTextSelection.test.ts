import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { act } from "react";
import { useTextSelection } from "./useTextSelection";

function rect(overrides: Partial<DOMRect>): DOMRect {
  const left = overrides.left ?? 0;
  const top = overrides.top ?? 0;
  const right = overrides.right ?? 0;
  const bottom = overrides.bottom ?? 0;
  return {
    x: left,
    y: top,
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    toJSON: () => ({}),
    ...overrides,
  } as DOMRect;
}

function mountPage(pageNumber: number, pageRect: DOMRect): void {
  const el = document.createElement("div");
  el.className = "page-wrap";
  el.dataset.pageNumber = String(pageNumber);
  el.getBoundingClientRect = () => pageRect;
  document.body.appendChild(el);
}

function mockSelection(text: string, rects: DOMRect[]) {
  vi.spyOn(window, "getSelection").mockReturnValue({
    rangeCount: text ? 1 : 0,
    toString: () => text,
    getRangeAt: () => ({ getClientRects: () => rects, getBoundingClientRect: () => rects[0] }),
  } as unknown as Selection);
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("useTextSelection", () => {
  it("starts with no selection", () => {
    const { result } = renderHook(() => useTextSelection());
    expect(result.current.selection).toBeNull();
  });

  it("captures a selection made over a PDF page on pointerup", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const selectionRect = rect({ left: 20, top: 30, right: 220, bottom: 50, width: 200, height: 20 });
    mockSelection("hello world", [selectionRect]);

    const { result } = renderHook(() => useTextSelection());
    act(() => document.dispatchEvent(new Event("pointerup")));

    expect(result.current.selection).not.toBeNull();
    expect(result.current.selection?.contextText).toBe("hello world");
    expect(result.current.selection?.meta.pages).toEqual([1]);
    expect(result.current.selection?.anchorRect).toEqual(selectionRect);
    expect(result.current.selection?.pageSizes).toEqual({ 1: { width: 600, height: 800 } });
  });

  it("ignores an empty selection", () => {
    mockSelection("", []);
    const { result } = renderHook(() => useTextSelection());
    act(() => document.dispatchEvent(new Event("pointerup")));
    expect(result.current.selection).toBeNull();
  });

  it("ignores a selection that doesn't cover any PDF page (e.g. sidebar text)", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const offPage = rect({ left: 20, top: 900, right: 220, bottom: 920, width: 200, height: 20 });
    mockSelection("sidebar text", [offPage]);

    const { result } = renderHook(() => useTextSelection());
    act(() => document.dispatchEvent(new Event("pointerup")));
    expect(result.current.selection).toBeNull();
  });

  it("clears the selection", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    mockSelection("hello", [rect({ left: 20, top: 30, right: 220, bottom: 50, width: 200, height: 20 })]);

    const { result } = renderHook(() => useTextSelection());
    act(() => document.dispatchEvent(new Event("pointerup")));
    expect(result.current.selection).not.toBeNull();

    act(() => result.current.clear());
    expect(result.current.selection).toBeNull();
  });
});
