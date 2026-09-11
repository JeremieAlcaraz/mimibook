import { describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import {
  annotationLayoutMatches,
  annotationPositionIsCurrent,
  findReflowCandidatePages,
  PdfViewer,
  reflowSearchAnchors,
} from "./PdfViewer";
import type { AnnotationRecord } from "../lib/exportSchemaV2";

// jsdom has no real <canvas> 2D context ("Not implemented"); stub it so
// page.render() is reached and its call count is observable, same as any
// other jsdom canvas test in this kind of setup.
HTMLCanvasElement.prototype.getContext = vi
  .fn()
  .mockReturnValue({}) as unknown as typeof HTMLCanvasElement.prototype.getContext;
const scrollIntoView = vi.fn();
HTMLElement.prototype.scrollIntoView = scrollIntoView;

// jsdom has no real <canvas> 2D context, so page.render()/getTextContent()
// are mocked rather than exercised against real pdf.js parsing. Real pixel
// output is checked visually (baseline screenshot against the fixture PDF).
const renderPage = vi.fn().mockResolvedValue(undefined);
const getTextContent = vi.fn().mockResolvedValue({ items: [] });
const textLayerRender = vi.fn().mockResolvedValue(undefined);

function makePage(pageNumber: number) {
  return {
    getViewport: () => ({ width: 100 * pageNumber, height: 200, scale: 1.35 }),
    render: (opts: unknown) => {
      renderPage(pageNumber, opts);
      return { promise: Promise.resolve(undefined) };
    },
    getTextContent: () => getTextContent(pageNumber),
  };
}

let numPages = 3;
let failLoad = false;

vi.mock("../lib/pdfjs", () => ({
  PDF_MAX_RENDER_SCALE: 1.35,
  PDF_MIN_RENDER_SCALE: 0.6,
  pdfjsLib: {
    getDocument: (src: string) => ({
      promise: failLoad
        ? Promise.reject(new Error("boom"))
        : Promise.resolve({
            numPages,
            getPage: (n: number) => Promise.resolve(makePage(n)),
            _src: src,
          }),
    }),
    TextLayer: class {
      render() {
        return textLayerRender();
      }
    },
  },
}));

describe("PdfViewer", () => {
  it("treats an A4-to-Pocket aspect-ratio change as a major layout reflow", () => {
    const annotation = {
      selection: { page_sizes: { 44: { width: 595, height: 842 } } },
    } as unknown as AnnotationRecord;

    expect(annotationLayoutMatches(annotation, { width: 306, height: 496 })).toBe(false);
    expect(annotationLayoutMatches(annotation, { width: 420, height: 594 })).toBe(true);
    expect(annotationLayoutMatches({
      ...annotation,
      selection: { ...annotation.selection, layout_profile: "work" },
    }, { width: 420, height: 594 }, "book")).toBe(false);
  });

  it("locates a moved quote through multiple anchors when its old prefix straddles a page", () => {
    const quote = "Une longue citation dont le début traverse désormais une page et dont le milieu reste distinctif dans le nouveau format Pocket.";
    const anchors = reflowSearchAnchors(quote);
    expect(anchors.length).toBeGreaterThan(1);
    const oldSinglePrefix = quote.slice(0, 48);
    const pageTexts = new Map([
      [96, quote.slice(0, 20)],
      [97, `fin de page ${anchors[2]} suite du passage`],
      [98, quote.slice(-20)],
    ]);
    expect([...pageTexts.values()].some((text) => text.includes(oldSinglePrefix))).toBe(false);
    expect(findReflowCandidatePages(quote, pageTexts)).toContain(97);
  });

  it("persists reflow metadata when geometry is current but PDF context is stale", () => {
    const selection = {
      pages: [44, 45], page_start: 44, page_end: 45, page_count: 2, char_count: 10,
      rects: [{ page: 44, rects: [{ x: 1, y: 2, width: 3, height: 4 }] }],
    };
    const annotation = {
      selection,
      pdf_context: { selected_text: "quote", page_start: 41, page_end: 41, page_count: 1, pages: [{ page: 41, text_excerpt: "old" }] },
    } as AnnotationRecord;

    expect(annotationPositionIsCurrent(annotation, selection)).toBe(false);
    expect(annotationPositionIsCurrent({
      ...annotation,
      pdf_context: { selected_text: "quote", page_start: 44, page_end: 45, page_count: 2, pages: [{ page: 44, text_excerpt: "" }, { page: 45, text_excerpt: "" }] },
    }, selection)).toBe(true);
  });

  it("renders one .page-wrap with a canvas and textLayer per page, in order", async () => {
    numPages = 3;
    failLoad = false;
    const { container } = render(<PdfViewer src="/test-fixtures/sample.pdf" />);

    await waitFor(() => {
      expect(container.querySelectorAll(".page-wrap")).toHaveLength(3);
    });
    expect(container.querySelector(".pdf-page-indicator")).toHaveTextContent("PDF 1 / 3");
    expect(container.querySelector(".pdf-page-indicator")).toHaveTextContent("Livre Pocket");
    expect(container.querySelector(".pdf-page-indicator")).not.toHaveTextContent("Livre p.");

    expect([...container.querySelectorAll(".page-wrap")].map((w) => (w as HTMLElement).dataset.pageNumber)).toEqual(["1", "2", "3"]);
    await waitFor(() => {
      expect(container.querySelectorAll("canvas")).toHaveLength(3);
      const wraps = [...container.querySelectorAll(".page-wrap")];
      for (const wrap of wraps) {
        expect(wrap.querySelector("canvas")).toBeInTheDocument();
        const textLayer = wrap.querySelector(".textLayer");
        expect(textLayer).toBeInTheDocument();
        expect((textLayer as HTMLElement).dataset.pageNumber).toBe(
          (wrap as HTMLElement).dataset.pageNumber,
        );
        expect((textLayer as HTMLElement).style.getPropertyValue("--scale-factor")).toBe("1.35");
      }
      expect([...new Set(renderPage.mock.calls.map(([page]) => page))]).toEqual([1, 2, 3]);
      expect(textLayerRender).toHaveBeenCalled();
    });
  });

  it("materializes only the initial reading window for a long document", async () => {
    renderPage.mockClear();
    textLayerRender.mockClear();
    numPages = 10;
    failLoad = false;
    const onStatus = vi.fn();
    const { container } = render(<PdfViewer src="/test-fixtures/sample.pdf" onStatus={onStatus} />);

    await waitFor(() => {
      expect(onStatus).toHaveBeenCalledWith("3 selectable pages ready; more pages load near the viewport");
    });
    expect(container.querySelectorAll(".page-wrap")).toHaveLength(10);
    await waitFor(() => {
      expect(container.querySelectorAll("canvas")).toHaveLength(3);
      expect(container.querySelectorAll(".textLayer")).toHaveLength(3);
      expect([...new Set(renderPage.mock.calls.map(([page]) => page))]).toEqual([1, 2, 3]);
    });
  });

  it("virtualizes reading mode instead of eagerly rendering the whole document", async () => {
    renderPage.mockClear();
    textLayerRender.mockClear();
    numPages = 10;
    failLoad = false;
    const onStatus = vi.fn();
    const { container } = render(
      <PdfViewer src="/test-fixtures/sample.pdf" annotationMode={false} onStatus={onStatus} />,
    );

    await waitFor(() => {
      expect(onStatus).toHaveBeenCalledWith("3 selectable pages ready; more pages load near the viewport");
    });
    expect(container.querySelectorAll(".page-wrap")).toHaveLength(10);
    await waitFor(() => {
      expect(container.querySelectorAll("canvas")).toHaveLength(3);
      expect([...new Set(renderPage.mock.calls.map(([page]) => page))]).toEqual([1, 2, 3]);
      expect(textLayerRender).not.toHaveBeenCalled();
    });
  });

  it("navigates Markdown anchors across PDF line-break hyphens and keeps Remerciements working", async () => {
    numPages = 3;
    failLoad = false;
    scrollIntoView.mockClear();
    getTextContent.mockImplementation(async (pageNumber: number) => ({
      items: pageNumber === 1
        ? [{ str: "Remerciements Ce n’est pas tous les jours qu’on écrit un livre." }]
        : pageNumber === 2
          ? [{ str: "Après avoir parlé de silence, une question revient vite : très bien, mais comment fait-" }, { str: "on quand il faut travailler ?" }]
          : [{ str: "autre page" }],
    }));
    const onStatus = vi.fn();
    const { container, rerender } = render(<PdfViewer src="/test-fixtures/sample.pdf" onStatus={onStatus} />);
    await waitFor(() => expect(container.querySelectorAll(".page-wrap")).toHaveLength(3));

    rerender(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        scrollToText="Après avoir parlé de silence, une question revient vite : très bien, mais comment fait-on quand il faut travailler ?"
        onStatus={onStatus}
      />,
    );
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect((scrollIntoView.mock.instances.at(-1) as HTMLElement).dataset.pageNumber).toBe("2");

    scrollIntoView.mockClear();
    rerender(<PdfViewer src="/test-fixtures/sample.pdf" scrollToText={null} onStatus={onStatus} />);
    rerender(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        scrollToText="Ce n’est pas tous les jours qu’on écrit un livre."
        onStatus={onStatus}
      />,
    );
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect((scrollIntoView.mock.instances.at(-1) as HTMLElement).dataset.pageNumber).toBe("1");

    scrollIntoView.mockClear();
    rerender(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        scrollToText="Ce n’est pas tous les jours qu’on écrit un livre."
        sourceNavigationRequest={1}
        onStatus={onStatus}
      />,
    );
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect((scrollIntoView.mock.instances.at(-1) as HTMLElement).dataset.pageNumber).toBe("1");
  });

  it("reports a visible status when a source passage cannot be found", async () => {
    numPages = 2;
    failLoad = false;
    getTextContent.mockResolvedValue({ items: [{ str: "unrelated page" }] });
    const onStatus = vi.fn();
    const { container, rerender } = render(<PdfViewer src="/test-fixtures/sample.pdf" onStatus={onStatus} />);
    await waitFor(() => expect(container.querySelectorAll(".page-wrap")).toHaveLength(2));
    rerender(
      <PdfViewer src="/test-fixtures/sample.pdf" scrollToText="passage totalement absent" onStatus={onStatus} />,
    );
    await waitFor(() => expect(onStatus).toHaveBeenCalledWith("Source passage not found in this PDF"));
    expect(container.querySelector('[role="status"]')).toHaveTextContent("Source passage not found in this PDF");
  });

  it("does not render the full document when an annotation cannot be reflowed", async () => {
    renderPage.mockClear();
    textLayerRender.mockClear();
    getTextContent.mockResolvedValue({ items: [] });
    numPages = 10;
    failLoad = false;
    const onStatus = vi.fn();
    const annotation: AnnotationRecord = {
      id: "ann-missing",
      created_at: "2026-08-16T00:00:00.000Z",
      schema_version: 2,
      quote: "quote absent from this PDF",
      comment: "test",
      selection: {
        pages: [8], page_start: 8, page_end: 8, page_count: 1, char_count: 26,
        rects: [{ page: 8, rects: [{ x: 5, y: 6, width: 20, height: 8 }] }],
      },
      source: null,
      source_context: null,
      pdf_context: { selected_text: "quote absent from this PDF", page_start: 8, page_end: 8, page_count: 1, pages: [] },
      visual_context: null,
      reliability: { status: "unsupported", warnings: [] },
      agent_instructions: { verify_before_editing: true, warnings: [] },
    };
    const onAnnotationGeometryChange = vi.fn();
    const { container } = render(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        annotationMode={false}
        annotations={[annotation]}
        onAnnotationGeometryChange={onAnnotationGeometryChange}
        onStatus={onStatus}
      />,
    );

    await waitFor(() => {
      expect(onStatus).toHaveBeenCalledWith(expect.stringContaining("could not be reflowed"));
    });
    expect(onAnnotationGeometryChange).toHaveBeenCalledWith(
      "ann-missing",
      expect.objectContaining({ pages: [], page_count: 0, rects: [] }),
    );
    expect(container.querySelectorAll(".page-wrap")).toHaveLength(10);
    expect(container.querySelectorAll("canvas")).toHaveLength(4);
    expect([...new Set(renderPage.mock.calls.map(([page]) => page))].sort((a, b) => a - b)).toEqual([1, 2, 3, 8]);
  });

  it("reports status as it loads and renders each page", async () => {
    numPages = 2;
    failLoad = false;
    const onStatus = vi.fn();
    render(<PdfViewer src="/test-fixtures/sample.pdf" onStatus={onStatus} />);

    await waitFor(() => {
      expect(onStatus).toHaveBeenLastCalledWith("2 selectable pages ready; more pages load near the viewport");
    });

    expect(onStatus.mock.calls.map((c) => c[0])).toEqual([
      "Loading…",
      "Preparing 2 pages",
      "Page 1 ready",
      "Page 2 ready",
      "2 selectable pages ready; more pages load near the viewport",
    ]);
  });

  it("keeps captured selection rectangles visible in a pointer-transparent overlay", async () => {
    numPages = 1;
    failLoad = false;
    const { container, rerender } = render(<PdfViewer src="/test-fixtures/sample.pdf" />);

    await waitFor(() => {
      expect(container.querySelectorAll(".page-wrap")).toHaveLength(1);
    });

    rerender(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        selection={{
          pages: [1],
          page_start: 1,
          page_end: 1,
          page_count: 1,
          char_count: 5,
          rects: [{ page: 1, rects: [{ x: 10, y: 20, width: 80, height: 16 }] }],
        }}
        selectionPageSizes={{ 1: { width: 100, height: 200 } }}
      />,
    );

    await waitFor(() => {
      const overlay = container.querySelector(".selection-overlay");
      expect(overlay).toBeInTheDocument();
      expect(overlay).toHaveStyle({ pointerEvents: "none" });
      expect(overlay?.querySelectorAll(".selection-overlay__rect")).toHaveLength(1);
    });

    const highlight = container.querySelector(".selection-overlay__rect") as HTMLElement;
    expect(highlight.style.left).toBe("10px");
    expect(highlight.style.top).toBe("20px");
    expect(highlight.style.width).toBe("80px");
    expect(highlight.style.height).toBe("16px");

    rerender(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        annotationSelections={[{
          pages: [1],
          page_start: 1,
          page_end: 1,
          page_count: 1,
          char_count: 5,
          rects: [{ page: 1, rects: [{ x: 12, y: 22, width: 80, height: 16 }] }],
        }]}
      />,
    );
    await waitFor(() => {
      expect(container.querySelector(".selection-overlay__rect")).not.toBeInTheDocument();
      expect(container.querySelectorAll(".annotation-selection-overlay__rect")).toHaveLength(1);
    });
  });

  it("reprojects saved annotation rectangles from their captured page size", async () => {
    numPages = 1;
    failLoad = false;
    const { container, rerender } = render(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        annotationSelections={[{
          pages: [1],
          page_start: 1,
          page_end: 1,
          page_count: 1,
          char_count: 5,
          page_sizes: { 1: { width: 200, height: 400 } },
          rects: [{ page: 1, rects: [{ x: 20, y: 40, width: 80, height: 20 }] }],
        }]}
      />,
    );

    await waitFor(() => expect(container.querySelectorAll(".page-wrap")).toHaveLength(1));
    rerender(
      <PdfViewer
        src="/test-fixtures/sample.pdf"
        annotationSelections={[{
          pages: [1],
          page_start: 1,
          page_end: 1,
          page_count: 1,
          char_count: 5,
          page_sizes: { 1: { width: 200, height: 400 } },
          rects: [{ page: 1, rects: [{ x: 20, y: 40, width: 80, height: 20 }] }],
        }]}
      />,
    );

    await waitFor(() => {
      const highlight = container.querySelector(".annotation-selection-overlay__rect") as HTMLElement;
      expect(highlight).toHaveStyle({ left: "10px", top: "20px", width: "40px", height: "10px" });
    });
  });

  it("shows an error alert when the document fails to load", async () => {
    numPages = 1;
    failLoad = true;
    const { getByRole } = render(<PdfViewer src="/test-fixtures/sample.pdf" />);

    await waitFor(() => {
      expect(getByRole("alert")).toHaveTextContent("boom");
    });
  });

  it("re-renders from scratch when src changes", async () => {
    numPages = 1;
    failLoad = false;
    const { container, rerender } = render(<PdfViewer src="/test-fixtures/sample.pdf" />);

    await waitFor(() => {
      expect(container.querySelectorAll(".page-wrap")).toHaveLength(1);
    });

    numPages = 2;
    rerender(<PdfViewer src="/test-fixtures/other.pdf" />);

    await waitFor(() => {
      expect(container.querySelectorAll(".page-wrap")).toHaveLength(2);
    });
  });
});
