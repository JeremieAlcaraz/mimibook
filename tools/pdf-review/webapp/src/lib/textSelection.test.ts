import { afterEach, describe, expect, it, vi } from "vitest";
import { getSelectionMeta, normalizeSourceNavigationText, reflowSelectionFromQuote } from "./textSelection";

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

function mountPage(pageNumber: number, pageRect: DOMRect): HTMLElement {
  const el = document.createElement("div");
  el.className = "page-wrap";
  el.dataset.pageNumber = String(pageNumber);
  el.getBoundingClientRect = () => pageRect;
  document.body.appendChild(el);
  return el;
}

function fakeSelection(text: string, rects: DOMRect[]): Selection {
  return {
    rangeCount: text ? 1 : 0,
    toString: () => text,
    getRangeAt: () => ({ getClientRects: () => rects }) as unknown as Range,
  } as unknown as Selection;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("normalizeSourceNavigationText", () => {
  it("matches semantic and PDF line-break hyphens for source teleport", () => {
    const markdown = normalizeSourceNavigationText("comment fait-on quand il faut travailler ?");
    expect(markdown).toBe(normalizeSourceNavigationText("comment fait- on quand il faut travailler ?"));
    expect(markdown).toBe(normalizeSourceNavigationText("comment faiton quand il faut travailler ?"));
  });

  it("preserves punctuation dashes that do not join two letters", () => {
    expect(normalizeSourceNavigationText("Chapitre 7 — Une autre manière")).toContain("—");
  });
});

describe("getSelectionMeta", () => {
  it("returns null for a collapsed/empty selection", () => {
    expect(getSelectionMeta(null)).toBeNull();
    expect(getSelectionMeta(fakeSelection("", []))).toBeNull();
    expect(getSelectionMeta(fakeSelection("   ", []))).toBeNull();
  });

  it("resolves a single-page selection to its page and page-relative rects", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    mountPage(2, rect({ left: 0, top: 820, right: 600, bottom: 1620 }));

    const selectionRect = rect({ left: 20, top: 30, right: 220, bottom: 50, width: 200, height: 20 });
    const meta = getSelectionMeta(fakeSelection("hello world", [selectionRect]));

    expect(meta).not.toBeNull();
    expect(meta?.pages).toEqual([1]);
    expect(meta?.page_start).toBe(1);
    expect(meta?.page_end).toBe(1);
    expect(meta?.page_count).toBe(1);
    expect(meta?.char_count).toBe("hello world".length);
    expect(meta?.rects).toEqual([
      { page: 1, rects: [{ x: 20, y: 30, width: 200, height: 20 }] },
    ]);
  });

  it("resolves a selection spanning two pages, with rects grouped per page", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    mountPage(2, rect({ left: 0, top: 820, right: 600, bottom: 1620 }));

    const onPage1 = rect({ left: 20, top: 780, right: 220, bottom: 800, width: 200, height: 20 });
    const onPage2 = rect({ left: 20, top: 820, right: 150, bottom: 840, width: 130, height: 20 });
    const meta = getSelectionMeta(fakeSelection("across pages", [onPage1, onPage2]));

    expect(meta?.pages).toEqual([1, 2]);
    expect(meta?.page_start).toBe(1);
    expect(meta?.page_end).toBe(2);
    expect(meta?.page_count).toBe(2);
    expect(meta?.rects).toHaveLength(2);
    expect(meta?.rects.find((r) => r.page === 1)?.rects).toEqual([
      { x: 20, y: 780, width: 200, height: 20 },
    ]);
    expect(meta?.rects.find((r) => r.page === 2)?.rects).toEqual([
      { x: 20, y: 0, width: 130, height: 20 },
    ]);
  });

  it("ignores zero-size rects (e.g. line-wrap artifacts from getClientRects)", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));

    const real = rect({ left: 20, top: 30, right: 220, bottom: 50, width: 200, height: 20 });
    const zero = rect({ left: 20, top: 50, right: 20, bottom: 50, width: 0, height: 0 });
    const meta = getSelectionMeta(fakeSelection("text", [real, zero]));

    expect(meta?.rects[0]?.rects).toHaveLength(1);
  });

  it("keeps all rectangles from a long selection when its range ancestor is a text span", () => {
    const page = mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 1200 }));
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const first = document.createElement("span");
    first.textContent = "first line";
    const later = document.createElement("span");
    later.textContent = "later lines";
    textLayer.append(first, later);
    page.appendChild(textLayer);

    const range = document.createRange();
    range.setStart(first.firstChild!, 0);
    range.setEnd(later.firstChild!, later.textContent!.length);
    Object.defineProperty(range, "getClientRects", {
      value: () => ({
        length: 1,
        0: rect({ left: 20, top: 20, right: 220, bottom: 35, width: 200, height: 15 }),
        item: (index: number) => index === 0 ? rect({ left: 20, top: 20, right: 220, bottom: 35, width: 200, height: 15 }) : null,
      }) as unknown as DOMRectList,
    });
    Object.defineProperty(range, "intersectsNode", { value: () => true });
    vi.spyOn(document, "createRange").mockImplementation(() => ({
      setStart: () => undefined,
      setEnd: () => undefined,
      getClientRects: () => ({
        length: 1,
        0: rect({ left: 20, top: 20, right: 220, bottom: 35, width: 200, height: 15 }),
        item: (index: number) => index === 0 ? rect({ left: 20, top: 20, right: 220, bottom: 35, width: 200, height: 15 }) : null,
      }) as unknown as DOMRectList,
    }) as unknown as Range);
    const meta = getSelectionMeta({
      rangeCount: 1,
      toString: () => "first line later lines",
      getRangeAt: () => range,
    } as unknown as Selection);

    expect(meta?.rects[0]?.rects).toHaveLength(1);
  });

  it("keeps up to 32 rectangles for a long single-page selection", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 1200 }));

    const selectionRects = Array.from({ length: 40 }, (_, index) =>
      rect({ left: 20, top: 20 + index * 20, right: 220, bottom: 35 + index * 20, width: 200, height: 15 }),
    );
    const meta = getSelectionMeta(fakeSelection("long selection", selectionRects));

    expect(meta?.rects[0]?.rects).toHaveLength(32);
    expect(meta?.rects[0]?.rects.at(-1)?.y).toBe(640);
  });

  it("reflows a quote across adjacent PDF.js spans that omit a separating space", () => {
    const page = mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const first = document.createElement("span");
    first.textContent = "hello";
    const second = document.createElement("span");
    second.textContent = "world";
    textLayer.append(first, second);
    page.appendChild(textLayer);

    const selectionRect = rect({ left: 20, top: 30, right: 30, bottom: 45, width: 10, height: 15 });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => ({
        length: 1,
        0: selectionRect,
        item: (index: number) => index === 0 ? selectionRect : null,
        [Symbol.iterator]: function* () { yield selectionRect; },
      }) as unknown as DOMRectList,
    });

    const result = reflowSelectionFromQuote("hello world", [1]);
    expect(result.status).toBe("matched");
    expect(result.status === "matched" ? result.meta.pages : []).toEqual([1]);
  });

  it("reflows a quote when a previous PDF used line-break hyphenation", () => {
    const page = mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "jamais complètement solitaire";
    textLayer.appendChild(span);
    page.appendChild(textLayer);
    const selectionRect = rect({ left: 20, top: 30, right: 130, bottom: 45, width: 110, height: 15 });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => ({ length: 1, 0: selectionRect, item: () => selectionRect, [Symbol.iterator]: function* () { yield selectionRect; } }) as unknown as DOMRectList,
    });

    expect(reflowSelectionFromQuote("jamais complètement soli-\ntaire", [1]).status).toBe("matched");
  });

  it("reflows a quote when PDF.js separates a footnote marker", () => {
    const page = mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    for (const text of ["stresseurs mesurables", "6", "."]) {
      const span = document.createElement("span");
      span.textContent = text;
      textLayer.appendChild(span);
    }
    page.appendChild(textLayer);
    const selectionRect = rect({ left: 20, top: 30, right: 130, bottom: 45, width: 110, height: 15 });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => ({ length: 1, 0: selectionRect, item: () => selectionRect, [Symbol.iterator]: function* () { yield selectionRect; } }) as unknown as DOMRectList,
    });

    expect(reflowSelectionFromQuote("stresseurs mesurables6.", [1]).status).toBe("matched");
  });

  it("reflows across inserted footnote text rendered in a smaller font", () => {
    const page = mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    for (const [text, size] of [["main text before", "calc(var(--scale-factor)*11.50px)"], ["footnote inserted here", "calc(var(--scale-factor)*9.78px)"], ["main text after", "calc(var(--scale-factor)*11.50px)"]] as const) {
      const span = document.createElement("span");
      span.textContent = text;
      span.style.fontSize = size;
      textLayer.appendChild(span);
    }
    page.appendChild(textLayer);
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: function (this: Range) {
        const text = this.startContainer.textContent ?? "";
        const top = text.includes("footnote") ? 100 : text.includes("after") ? 200 : 30;
        const selectionRect = rect({ left: 20, top, right: 130, bottom: top + 15, width: 110, height: 15 });
        return { length: 1, 0: selectionRect, item: () => selectionRect, [Symbol.iterator]: function* () { yield selectionRect; } } as unknown as DOMRectList;
      },
    });

    const result = reflowSelectionFromQuote("main text before main text after", [1]);
    expect(result.status).toBe("matched");
    expect(result.status === "matched" ? result.meta.rects[0]?.rects.map((item) => item.y) : []).toEqual([30, 200]);
  });

  it("reflows across a Pocket footer page number above the body boundary", () => {
    const page = mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    for (const [text, top] of [["text before", "80%"], ["94", "92.62%"], ["text after", "10%"]] as const) {
      const span = document.createElement("span");
      span.textContent = text;
      span.style.top = top;
      span.style.fontSize = "calc(var(--scale-factor)*11.50px)";
      textLayer.appendChild(span);
    }
    page.appendChild(textLayer);
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: function (this: Range) {
        const text = this.startContainer.textContent ?? "";
        const top = text === "94" ? 300 : text.includes("after") ? 200 : 30;
        const selectionRect = rect({ left: 20, top, right: 130, bottom: top + 15, width: 110, height: 15 });
        return { length: 1, 0: selectionRect, item: () => selectionRect, [Symbol.iterator]: function* () { yield selectionRect; } } as unknown as DOMRectList;
      },
    });

    const result = reflowSelectionFromQuote("text before text after", [1]);
    expect(result.status).toBe("matched");
    expect(result.status === "matched" ? result.meta.rects[0]?.rects.map((item) => item.y) : []).toEqual([30, 200]);
  });

  it("returns an empty pages array when the selection doesn't overlap any page", () => {
    mountPage(1, rect({ left: 0, top: 0, right: 600, bottom: 800 }));

    const offPage = rect({ left: 20, top: 900, right: 220, bottom: 920, width: 200, height: 20 });
    const meta = getSelectionMeta(fakeSelection("text", [offPage]));

    expect(meta?.pages).toEqual([]);
    expect(meta?.page_start).toBeNull();
    expect(meta?.page_end).toBeNull();
    expect(meta?.rects).toEqual([]);
  });
});
