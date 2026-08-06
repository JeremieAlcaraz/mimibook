/**
 * Renders a PDF as a continuous, scrollable list of pages — migrated from
 * tools/pdf-review/public/index.html's pdf.js integration (lines ~1603-1647),
 * not from Plannotator: Plannotator has no PDF rendering surface, so there
 * is no upstream component to port. This is a structural migration of the
 * legacy viewer's own behavior.
 *
 * Kept identical to the legacy viewer on purpose:
 * - Fixed render scale (`PDF_RENDER_SCALE`, 1.35) — the legacy viewer has no
 *   zoom control, so none is added here. Do not invent one; if zoom is
 *   wanted later it's a new feature, not a fidelity gap.
 * - One `.page-wrap` per page holding a `<canvas>` (the rendered bitmap) and
 *   a `.textLayer` (invisible, selectable text positioned over the canvas)
 *   — same class names and `data-page-number` attribute the legacy viewer
 *   used, since later issues (T09+) query by them.
 * - `IntersectionObserver`-based visible-page tracking (legacy `pageObserver`
 *   / `getVisibleContext`), exposed here as `onVisiblePageChange` so a future
 *   issue can wire it into AI context the same way the legacy viewer did.
 *
 * Page rendering isn't testable under jsdom (no real `<canvas>` 2D context),
 * so `PdfViewer.test.tsx` mocks `lib/pdfjs` and asserts structure/sequencing;
 * the actual pixel output is checked visually (baseline screenshot).
 */
import { useEffect, useRef, useState } from "react";

import { pdfjsLib, PDF_RENDER_SCALE, type PDFDocumentProxy } from "../lib/pdfjs";
import { cn } from "../lib/utils";

export interface PdfViewerProps {
  /** URL of the PDF to load, e.g. the built book PDF or a test fixture. */
  src: string;
  /** Called with a short human-readable status as loading/rendering progresses. */
  onStatus?: (status: string) => void;
  /** Called with the page number that's most visible in the scroll container. */
  onVisiblePageChange?: (pageNumber: number) => void;
  className?: string;
}

export function PdfViewer({ src, onStatus, onVisiblePageChange, className }: PdfViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const containerEl = container;

    let cancelled = false;
    containerEl.replaceChildren();
    setError(null);

    const visiblePages = new Map<Element, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visiblePages.set(entry.target, entry.intersectionRatio);
          } else {
            visiblePages.delete(entry.target);
          }
        }
        if (!onVisiblePageChange || visiblePages.size === 0) return;
        const sorted = [...visiblePages.entries()].sort((a, b) => b[1] - a[1]);
        const mostVisible = sorted[0];
        if (!mostVisible) return;
        const pageNumber = Number((mostVisible[0] as HTMLElement).dataset.pageNumber);
        if (Number.isFinite(pageNumber)) onVisiblePageChange(pageNumber);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );

    async function renderDocument() {
      onStatus?.("Loading…");
      let pdf: PDFDocumentProxy;
      try {
        pdf = await pdfjsLib.getDocument(src).promise;
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load PDF");
        return;
      }
      if (cancelled) return;

      onStatus?.(`Rendering ${pdf.numPages} pages`);
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        if (cancelled) return;
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: PDF_RENDER_SCALE });

        const wrap = document.createElement("div");
        wrap.className = "page-wrap";
        wrap.dataset.pageNumber = String(pageNum);
        wrap.style.width = `${Math.floor(viewport.width)}px`;
        wrap.style.height = `${Math.floor(viewport.height)}px`;

        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = wrap.style.width;
        canvas.style.height = wrap.style.height;
        wrap.appendChild(canvas);

        const textLayerEl = document.createElement("div");
        textLayerEl.className = "textLayer";
        textLayerEl.dataset.pageNumber = String(pageNum);
        wrap.appendChild(textLayerEl);

        containerEl.appendChild(wrap);

        const canvasContext = canvas.getContext("2d");
        if (canvasContext) {
          await page.render({ canvasContext, viewport }).promise;
        }
        const textContent = await page.getTextContent();
        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerEl,
          viewport,
        });
        await textLayer.render();
        if (cancelled) return;
        // Observed only once its text layer has real content: consumers of
        // `onVisiblePageChange` (T18's source-file matching) read the
        // rendered `.textLayer`'s textContent, which would otherwise race an
        // IntersectionObserver callback firing before `textLayer.render()`
        // resolves.
        observer.observe(wrap);
        onStatus?.(`Rendered page ${pageNum}/${pdf.numPages}`);
      }
      if (!cancelled) onStatus?.(`${pdf.numPages} selectable pages`);
    }

    void renderDocument();

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [src, onStatus, onVisiblePageChange]);

  return (
    <div className={cn("relative", className)}>
      {/*
        Never given JSX children: pages are appended imperatively above, and
        React must not have any virtual-DOM opinion about this node's
        contents or a re-render (e.g. when `error` flips) would wipe them.
      */}
      {/*
        No forced height/overflow here: a single continuous scroller (the
        legacy viewer's own <main>, same as Plannotator) is what should own
        scrolling. A caller that wants PdfViewer to scroll on its own instead
        (e.g. a bounded preview) can pass "h-full overflow-auto" via
        `className` on the outer element above.
      */}
      <div ref={containerRef} data-pdf-viewer="true" />
      {error ? (
        <p role="alert" className="absolute inset-x-0 top-0 p-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
