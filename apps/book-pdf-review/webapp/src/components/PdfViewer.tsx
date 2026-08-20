/**
 * Renders a PDF as a continuous, scrollable list of pages — migrated from
 * apps/book-pdf-review/_legacy/index.html's pdf.js integration (lines ~1603-1647),
 * not from Plannotator: Plannotator has no PDF rendering surface, so there
 * is no upstream component to port. This is a structural migration of the
 * legacy viewer's own behavior.
 *
 * Kept identical to the legacy viewer on purpose:
 * - One `.page-wrap` per page holding a `<canvas>` (the rendered bitmap) and
 *   a `.textLayer` (invisible, selectable text positioned over the canvas)
 *   — same class names and `data-page-number` attribute the legacy viewer
 *   used, since later issues (T09+) query by them.
 * - `IntersectionObserver`-based visible-page tracking (legacy `pageObserver`
 *   / `getVisibleContext`), exposed here as `onVisiblePageChange` so a future
 *   issue can wire it into AI context the same way the legacy viewer did.
 *
 * Deliberate divergence (per reviewer request): the legacy viewer renders at
 * a fixed 1.35 scale with no zoom control, but that meant PDF Review's own
 * scene (T-scene) either overflowed a side panel or had to be horizontally
 * scrolled to reach — visually reading as "the margin disappeared". Fit to
 * width instead: a `ResizeObserver` on the outer element tracks the space
 * the surrounding chrome actually leaves, and pages render at
 * `min(PDF_MAX_RENDER_SCALE, availableWidth / naturalPageWidth)` — capped so
 * the page never renders larger than the legacy fixed size on a wide screen,
 * floored so it never shrinks to illegibility on a very narrow one. Not a
 * zoom control (still no UI, no user-chosen scale) — the same automatic
 * fit-to-width behavior as Plannotator's own main scene.
 *
 * Loading the document (network/parse) and rescaling already-loaded pages
 * are split into two effects: a resize only recomputes `scale` and resizes
 * the *existing* canvas/text-layer elements in place, instead of tearing
 * down and rebuilding the whole page list from empty on every settled
 * resize. The first version did the latter and visibly flashed blank on
 * every panel drag/toggle; reusing the DOM nodes (and a `.page-wrap`
 * width/height CSS transition, theme.css) makes a resize read as a resize
 * instead of a reload.
 *
 * Page rendering isn't testable under jsdom (no real `<canvas>` 2D context),
 * so `PdfViewer.test.tsx` mocks `lib/pdfjs` and asserts structure/sequencing;
 * the actual pixel output is checked visually (baseline screenshot).
 */
import { useEffect, useRef, useState } from "react";

import {
  pdfjsLib,
  PDF_MAX_RENDER_SCALE,
  PDF_MIN_RENDER_SCALE,
  type PDFDocumentProxy,
} from "../lib/pdfjs";
import { cn } from "../lib/utils";
import type { SelectionMeta, SelectionReflowResult } from "../lib/textSelection";
import { normalizeReflowText, normalizeSourceNavigationText, reflowSelectionFromQuote } from "../lib/textSelection";
import type { TextSelectionPageSize } from "../hooks/useTextSelection";
import type { AnnotationRecord } from "../lib/exportSchemaV2";
import { cropCanvasToWebp, type VisualCapture, type VisualRegion } from "../lib/visualCapture";
import type { LayoutProfile } from "../lib/layoutProfile";

export function annotationPositionIsCurrent(annotation: AnnotationRecord, meta: SelectionMeta): boolean {
  const contextPages = annotation.pdf_context.pages.map((page) => page.page);
  return JSON.stringify(meta.rects) === JSON.stringify(annotation.selection.rects)
    && (annotation.selection.layout_profile ?? "book") === (meta.layout_profile ?? "book")
    && annotation.pdf_context.page_start === meta.page_start
    && annotation.pdf_context.page_end === meta.page_end
    && annotation.pdf_context.page_count === meta.page_count
    && JSON.stringify(contextPages) === JSON.stringify(meta.pages);
}

/** A page aspect-ratio change means old page numbers are not useful proximity anchors. */
export function annotationLayoutMatches(
  annotation: AnnotationRecord,
  currentPage: { width: number; height: number },
  currentProfile: LayoutProfile = "book",
): boolean {
  if ((annotation.selection.layout_profile ?? "book") !== currentProfile) return false;
  const capturedPage = Object.values(annotation.selection.page_sizes ?? {})[0];
  if (!capturedPage || !capturedPage.width || !capturedPage.height) return true;
  const capturedRatio = capturedPage.width / capturedPage.height;
  const currentRatio = currentPage.width / currentPage.height;
  return Math.abs(capturedRatio - currentRatio) <= 0.01;
}

/**
 * Several bounded anchors let a quote be located even when its beginning now
 * straddles a page break. A single 48-character prefix cannot occur on either
 * page in that case, which left major A4 → Pocket reflows on old geometry.
 */
export function reflowSearchAnchors(quote: string): string[] {
  const target = normalizeReflowText(quote);
  if (!target) return [];
  const anchorLength = Math.min(32, Math.max(8, Math.floor(target.length / 3)));
  if (target.length <= anchorLength) return [target];
  const lastStart = target.length - anchorLength;
  const starts = [0, 0.25, 0.5, 0.75, 1].map((fraction) => Math.round(lastStart * fraction));
  return [...new Set(starts.map((start) => target.slice(start, start + anchorLength).trim()).filter(Boolean))];
}

export function findReflowCandidatePages(quote: string, pageTexts: ReadonlyMap<number, string>): number[] {
  const anchors = reflowSearchAnchors(quote);
  if (anchors.length === 0) return [];
  return [...pageTexts.entries()]
    .filter(([, text]) => anchors.some((anchor) => text.includes(anchor)))
    .map(([page]) => page)
    .sort((a, b) => a - b);
}

function invalidSelection(quote: string, layoutProfile: LayoutProfile): SelectionMeta {
  return {
    layout_profile: layoutProfile,
    pages: [],
    page_start: null,
    page_end: null,
    page_count: 0,
    char_count: quote.trim().length,
    rects: [],
    page_sizes: {},
  };
}

export interface PdfViewerProps {
  /** URL of the PDF to load, e.g. the built book PDF or a test fixture. */
  src: string;
  /** Real publication composition represented by src. */
  layoutProfile?: LayoutProfile;
  /** Called with a short human-readable status as loading/rendering progresses. */
  onStatus?: (status: string) => void;
  /** Called with the page number that's most visible in the scroll container. */
  onVisiblePageChange?: (pageNumber: number) => void;
  /** Called once with the document's total page count once it's loaded (Review Core session anchors, T11). */
  onPageCount?: (pageCount: number) => void;
  /** Temporary selection geometry to keep visible while the annotation form owns focus. */
  selection?: SelectionMeta | null;
  /** Page dimensions captured with the selection, for resize-safe overlay scaling. */
  selectionPageSizes?: Record<number, TextSelectionPageSize>;
  /** Saved annotation geometry that should remain visible after the draft closes. */
  annotationSelections?: SelectionMeta[];
  /** Existing annotations to reflow against the current PDF text layer. */
  annotations?: AnnotationRecord[];
  /** Called when an existing annotation receives fresh geometry after a rebuild/resize. */
  onAnnotationGeometryChange?: (id: string, selection: SelectionMeta) => void;
  /** Enables the camera-style page-region capture mode. */
  captureMode?: boolean;
  /** Page to bring into view when navigation is requested. */
  scrollToPage?: number | null;
  /** Text fragment used to locate a source chapter in rendered text layers. */
  scrollToText?: string | null;
  /** Increments for every source click, including repeated clicks on the same file. */
  sourceNavigationRequest?: number;
  /** When false, skip text-layer rendering and text annotation work. */
  annotationMode?: boolean;
  /** Called after a bounded visual crop is created from one PDF page. */
  onVisualCapture?: (capture: VisualCapture) => void;
  /** Saved page-relative regions that should remain visible. */
  visualAnnotations?: Array<{ id: string; region: VisualRegion }>;
  className?: string;
}

// Debounces re-render on width change so a side-panel drag (which can fire
// many resize events per second, see useResizablePanel's rAF-throttled
// setWidth) doesn't rescale every page on every animation frame.
const RESIZE_SETTLE_MS = 120;
const RENDER_YIELD_MS = 0;
const INITIAL_RENDER_PAGES = 3;
const RENDER_OVERSCAN_PX = 1200;
// The current reader PDF has three unnumbered front-matter pages. The first
// printed book page is therefore PDF page 4. Keep this mapping local to the
// viewer until the build pipeline exposes printed-page metadata explicitly.
const PRINTED_PAGE_OFFSET = 3;

function yieldToBrowser(delay = RENDER_YIELD_MS): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, delay));
}

interface LoadedDoc {
  pdf: PDFDocumentProxy;
  naturalWidth: number;
}

export function PdfViewer({
  src,
  layoutProfile = "book",
  onStatus,
  onVisiblePageChange,
  onPageCount,
  selection,
  selectionPageSizes,
  annotationSelections,
  annotations,
  onAnnotationGeometryChange,
  captureMode = false,
  scrollToPage = null,
  scrollToText = null,
  sourceNavigationRequest = 0,
  annotationMode = true,
  onVisualCapture,
  visualAnnotations,
  className,
}: PdfViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const renderObserverRef = useRef<IntersectionObserver | null>(null);
  const observedRatiosRef = useRef(new Map<Element, number>());
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const onVisiblePageChangeRef = useRef(onVisiblePageChange);
  onVisiblePageChangeRef.current = onVisiblePageChange;
  const onPageCountRef = useRef(onPageCount);
  onPageCountRef.current = onPageCount;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const selectionPageSizesRef = useRef(selectionPageSizes);
  selectionPageSizesRef.current = selectionPageSizes;
  const annotationSelectionsRef = useRef(annotationSelections);
  annotationSelectionsRef.current = annotationSelections;
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const onAnnotationGeometryChangeRef = useRef(onAnnotationGeometryChange);
  onAnnotationGeometryChangeRef.current = onAnnotationGeometryChange;
  const captureModeRef = useRef(captureMode);
  captureModeRef.current = captureMode;
  const onVisualCaptureRef = useRef(onVisualCapture);
  onVisualCaptureRef.current = onVisualCapture;
  const visualAnnotationsRef = useRef(visualAnnotations);
  visualAnnotationsRef.current = visualAnnotations;
  const captureStartRef = useRef<{ wrap: HTMLElement; page: number; x: number; y: number } | null>(null);
  const activeRenderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const reflowModeRef = useRef(false);
  const staleAnnotationIdsRef = useRef(new Set<string>());
  const recoveredSelectionsRef = useRef(new Map<string, SelectionMeta>());
  const pageTextCacheRef = useRef(new Map<number, Promise<string>>());

  const [error, setError] = useState<string | null>(null);
  const [sourceNavigationError, setSourceNavigationError] = useState<string | null>(null);
  const [visiblePage, setVisiblePage] = useState(1);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [fitWidth, setFitWidth] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    return Math.max(320, window.innerWidth - 520);
  });
  const [doc, setDoc] = useState<LoadedDoc | null>(null);

  function getNormalizedPdfPageText(pdf: PDFDocumentProxy, pageNumber: number): Promise<string> {
    const cached = pageTextCacheRef.current.get(pageNumber);
    if (cached) return cached;
    const pending = pdf.getPage(pageNumber)
      .then((page) => page.getTextContent())
      .then((content) => normalizeReflowText(content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")))
      .catch((error) => {
        pageTextCacheRef.current.delete(pageNumber);
        throw error;
      });
    pageTextCacheRef.current.set(pageNumber, pending);
    return pending;
  }

  function jumpToPage(page: HTMLElement) {
    const root = rootRef.current;
    const scrollContainer = root?.closest<HTMLElement>("main");
    if (root && scrollContainer) {
      // Avoid scrollIntoView on the 94-page surface: Chromium may synchronously
      // walk/rasterize the entire ancestor chain, especially on backward jumps.
      scrollContainer.scrollTop = root.offsetTop + page.offsetTop;
      return;
    }
    page.scrollIntoView({ behavior: "auto", block: "start" });
  }

  function syncSelectionOverlay(container: HTMLDivElement) {
    const currentSelection = selectionRef.current;
    const currentPageSizes = selectionPageSizesRef.current ?? {};
    const pagesByNumber = new Map(
      currentSelection?.rects.map((page) => [page.page, page]) ?? [],
    );
    const savedPagesByNumber = new Map<number, SelectionMeta["rects"]>();
    const savedPageSizesByNumber = new Map<number, { width: number; height: number }>();
    const savedSelections = (annotationsRef.current?.length ?? 0) > 0
      ? (annotationsRef.current ?? []).map((annotation) => ({
          id: annotation.id,
          selection: recoveredSelectionsRef.current.get(annotation.id) ?? annotation.selection,
        }))
      : (annotationSelectionsRef.current ?? []).map((selection) => ({ id: null, selection }));
    for (const saved of savedSelections) {
      // Never paint coordinates from a previous document while recovery is in
      // flight, or after recovery explicitly found them stale/unresolvable.
      if (
        reflowModeRef.current
        || (saved.id && staleAnnotationIdsRef.current.has(saved.id))
        || (saved.selection.layout_profile ?? "book") !== layoutProfile
      ) continue;
      for (const page of saved.selection.rects) {
        const existing = savedPagesByNumber.get(page.page) ?? [];
        savedPagesByNumber.set(page.page, [...existing, page]);
        const pageSize = saved.selection.page_sizes?.[page.page];
        if (pageSize) savedPageSizesByNumber.set(page.page, pageSize);
      }
    }

    for (const wrap of container.querySelectorAll<HTMLElement>(".page-wrap")) {
      // Placeholders only reserve document height; they have no canvas/text
      // layer yet and cannot display a useful overlay. Skipping them avoids
      // rebuilding 82 empty overlay subtrees during a single-page render.
      if (!wrap.querySelector(".textLayer")) continue;
      const pageNumber = Number(wrap.dataset.pageNumber);
      let savedOverlay = wrap.querySelector<HTMLDivElement>(".annotation-selection-overlay");
      if (!savedOverlay) {
        savedOverlay = document.createElement("div");
        savedOverlay.className = "annotation-selection-overlay";
        savedOverlay.style.pointerEvents = "none";
        wrap.appendChild(savedOverlay);
      }
      savedOverlay.replaceChildren();
      for (const visualAnnotation of visualAnnotationsRef.current ?? []) {
        if (visualAnnotation.region.page !== pageNumber) continue;
        const regionOverlay = document.createElement("div");
        regionOverlay.className = "visual-annotation-overlay__rect";
        regionOverlay.dataset.annotationId = visualAnnotation.id;
        regionOverlay.style.left = `${visualAnnotation.region.x * wrap.clientWidth}px`;
        regionOverlay.style.top = `${visualAnnotation.region.y * wrap.clientHeight}px`;
        regionOverlay.style.width = `${visualAnnotation.region.width * wrap.clientWidth}px`;
        regionOverlay.style.height = `${visualAnnotation.region.height * wrap.clientHeight}px`;
        savedOverlay.appendChild(regionOverlay);
      }
      for (const pageSelection of savedPagesByNumber.get(pageNumber) ?? []) {
        for (const rect of pageSelection.rects) {
          const x = Number(rect.x ?? (rect as unknown as DOMRect).left);
          const y = Number(rect.y ?? (rect as unknown as DOMRect).top);
          const width = Number(rect.width);
          const height = Number(rect.height);
          if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
          const capturedSize = savedPageSizesByNumber.get(pageNumber);
          const currentWidth = wrap.getBoundingClientRect().width || wrap.clientWidth || Number.parseFloat(wrap.style.width) || 0;
          const currentHeight = wrap.getBoundingClientRect().height || wrap.clientHeight || Number.parseFloat(wrap.style.height) || 0;
          const scaleX = capturedSize?.width ? currentWidth / capturedSize.width : 1;
          const scaleY = capturedSize?.height ? currentHeight / capturedSize.height : 1;
          const highlight = document.createElement("div");
          highlight.className = "annotation-selection-overlay__rect";
          highlight.style.left = `${x * scaleX}px`;
          highlight.style.top = `${y * scaleY}px`;
          highlight.style.width = `${width * scaleX}px`;
          highlight.style.height = `${height * scaleY}px`;
          savedOverlay.appendChild(highlight);
        }
      }

      let overlay = wrap.querySelector<HTMLDivElement>(".selection-overlay");
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.className = "selection-overlay";
        overlay.style.pointerEvents = "none";
        wrap.appendChild(overlay);
      }
      overlay.replaceChildren();
      const pageSelection = pagesByNumber.get(pageNumber);
      if (!pageSelection) continue;

      const capturedSize = currentPageSizes[pageNumber];
      const currentWidth =
        wrap.getBoundingClientRect().width || wrap.clientWidth || Number.parseFloat(wrap.style.width) || 0;
      const currentHeight =
        wrap.getBoundingClientRect().height || wrap.clientHeight || Number.parseFloat(wrap.style.height) || 0;
      const scaleX = capturedSize?.width ? currentWidth / capturedSize.width : 1;
      const scaleY = capturedSize?.height ? currentHeight / capturedSize.height : 1;

      for (const rect of pageSelection.rects) {
        const x = Number(rect.x ?? (rect as unknown as DOMRect).left);
        const y = Number(rect.y ?? (rect as unknown as DOMRect).top);
        const width = Number(rect.width);
        const height = Number(rect.height);
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
        const highlight = document.createElement("div");
        highlight.className = "selection-overlay__rect";
        highlight.style.left = `${x * scaleX}px`;
        highlight.style.top = `${y * scaleY}px`;
        highlight.style.width = `${width * scaleX}px`;
        highlight.style.height = `${height * scaleY}px`;
        overlay.appendChild(highlight);
      }
    }
  }

  useEffect(() => {
    if (containerRef.current) syncSelectionOverlay(containerRef.current);
  }, [selection, selectionPageSizes, annotationSelections, annotations, visualAnnotations, layoutProfile]);

  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;
    const directPage = scrollToPage
      ? container.querySelector<HTMLElement>(`.page-wrap[data-page-number="${scrollToPage}"]`)
      : null;
    if (directPage) {
      // Teleports must be instant. Smooth-scrolling across dozens of page
      // placeholders causes IntersectionObserver to enqueue every page on
      // the path and can starve subsequent clicks for many seconds.
      jumpToPage(directPage);
      return;
    }
    if (!scrollToText || !doc) return;
    const pdf = doc.pdf;
    const target = normalizeSourceNavigationText(scrollToText);
    setSourceNavigationError(null);
    void (async () => {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = container.querySelector<HTMLElement>(`.page-wrap[data-page-number="${pageNumber}"]`);
        const renderedText = page?.querySelector(".textLayer")?.textContent ?? "";
        const pageText = renderedText ? renderedText : await getNormalizedPdfPageText(pdf, pageNumber);
        const text = normalizeSourceNavigationText(pageText);
        if (text.includes(target)) {
          if (!cancelled && page) {
            setSourceNavigationError(null);
            jumpToPage(page);
          }
          return;
        }
        // Keep chapter lookup interruptible while progressively filling the
        // page-text cache used by later sidebar clicks.
        if (pageNumber % 4 === 0) await yieldToBrowser();
      }
      if (!cancelled) {
        const message = "Source passage not found in this PDF";
        setSourceNavigationError(message);
        onStatusRef.current?.(message);
      }
    })();
    return () => { cancelled = true; };
  }, [doc, scrollToPage, scrollToText, sourceNavigationRequest]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const preview = (wrap: HTMLElement, x: number, y: number, width: number, height: number) => {
      let overlay = wrap.querySelector<HTMLDivElement>(".visual-capture-overlay");
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.className = "visual-capture-overlay";
        overlay.style.pointerEvents = "none";
        wrap.appendChild(overlay);
      }
      overlay.style.display = "block";
      overlay.style.left = `${x}px`;
      overlay.style.top = `${y}px`;
      overlay.style.width = `${width}px`;
      overlay.style.height = `${height}px`;
    };
    const clearPreview = () => {
      container.querySelectorAll<HTMLElement>(".visual-capture-overlay").forEach((overlay) => {
        overlay.style.display = "none";
      });
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!captureModeRef.current) return;
      const wrap = (event.target as HTMLElement | null)?.closest<HTMLElement>(".page-wrap");
      if (!wrap) return;
      const bounds = wrap.getBoundingClientRect();
      captureStartRef.current = {
        wrap,
        page: Number(wrap.dataset.pageNumber),
        x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
        y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
      };
      event.preventDefault();
    };
    const onPointerMove = (event: PointerEvent) => {
      const start = captureStartRef.current;
      if (!start || !captureModeRef.current) return;
      const bounds = start.wrap.getBoundingClientRect();
      const endX = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
      const endY = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
      preview(start.wrap, Math.min(start.x, endX), Math.min(start.y, endY), Math.abs(endX - start.x), Math.abs(endY - start.y));
      event.preventDefault();
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = captureStartRef.current;
      captureStartRef.current = null;
      if (!start || !captureModeRef.current) return;
      const bounds = start.wrap.getBoundingClientRect();
      const endX = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
      const endY = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
      const rect = { x: Math.min(start.x, endX), y: Math.min(start.y, endY), width: Math.abs(endX - start.x), height: Math.abs(endY - start.y) };
      const canvas = start.wrap.querySelector<HTMLCanvasElement>("canvas");
      const pageText = start.wrap.querySelector<HTMLElement>(".textLayer")?.innerText ?? "";
      const capture = canvas ? cropCanvasToWebp(canvas, rect, start.page, pageText) : null;
      clearPreview();
      if (capture) onVisualCaptureRef.current?.(capture);
      event.preventDefault();
    };
    container.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    return () => {
      container.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      captureStartRef.current = null;
      clearPreview();
    };
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let timeout: number | undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width === undefined) return;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => setFitWidth(width), RESIZE_SETTLE_MS);
    });
    observer.observe(root);
    return () => {
      window.clearTimeout(timeout);
      observer.disconnect();
    };
  }, []);

  // Loads the document once per `src`. This is the only place that tears
  // down the page list and the visible-page observer — a genuinely new
  // document, not a rescale, warrants starting from empty.
  useEffect(() => {
    let cancelled = false;
    setError(null);
    setDoc(null);
    pageTextCacheRef.current.clear();
    setVisiblePage(1);
    setPageCount(null);
    containerRef.current?.replaceChildren();
    observerRef.current?.disconnect();
    observerRef.current = null;
    renderObserverRef.current?.disconnect();
    renderObserverRef.current = null;
    observedRatiosRef.current.clear();

    onStatusRef.current?.("Loading…");

    void (async () => {
      let pdf: PDFDocumentProxy;
      try {
        pdf = await pdfjsLib.getDocument(src).promise;
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load PDF");
        return;
      }
      if (cancelled) return;
      const naturalWidth = (await pdf.getPage(1)).getViewport({ scale: 1 }).width;
      if (cancelled) return;
      setDoc({ pdf, naturalWidth });
      setPageCount(pdf.numPages);
      onPageCountRef.current?.(pdf.numPages);
    })();

    return () => {
      cancelled = true;
    };
  }, [src]);

  // Renders (or rescales) pages once the document is loaded and the
  // available width is known. Reuses each page's existing wrap/canvas/text
  // layer across rescales instead of recreating them, so a resize updates
  // element sizes in place rather than emptying and refilling the container.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !doc || fitWidth === null) return;
    const containerEl = container;
    const { pdf, naturalWidth } = doc;
    const scale = Math.min(
      PDF_MAX_RENDER_SCALE,
      Math.max(PDF_MIN_RENDER_SCALE, fitWidth / naturalWidth),
    );

    let cancelled = false;
    reflowModeRef.current = false;
    // A real scale change invalidates the rendered canvases and their text
    // layers. Clear the previous placeholder/render window before rebuilding;
    // otherwise each resize/effect rerun appends another 82-page document and
    // leaves blank duplicate pages in the scroll surface.
    renderObserverRef.current?.disconnect();
    renderObserverRef.current = null;
    containerEl.replaceChildren();
    if (!observerRef.current) {
      observerRef.current = new IntersectionObserver(
        (entries) => {
          const visiblePages = observedRatiosRef.current;
          for (const entry of entries) {
            if (entry.isIntersecting) {
              visiblePages.set(entry.target, entry.intersectionRatio);
            } else {
              visiblePages.delete(entry.target);
            }
          }
          if (!onVisiblePageChangeRef.current || visiblePages.size === 0) return;
          const sorted = [...visiblePages.entries()].sort((a, b) => b[1] - a[1]);
          const mostVisible = sorted[0];
          if (!mostVisible) return;
          const pageNumber = Number((mostVisible[0] as HTMLElement).dataset.pageNumber);
          if (Number.isFinite(pageNumber)) {
            currentVisiblePageRef.current = pageNumber;
            setVisiblePage(pageNumber);
            onVisiblePageChangeRef.current(pageNumber);
          }
        },
        { threshold: [0, 0.25, 0.5, 0.75, 1] },
      );
    }
    const observer = observerRef.current;
    const currentVisiblePageRef = { current: 1 };
    const renderedPages = new Set<number>();
    const renderingPages = new Set<number>();
    const queuedPages = new Map<number, HTMLDivElement>();
    let queueDrainPromise: Promise<void> | null = null;

    async function renderPage(pageNum: number, wrap: HTMLDivElement) {
      if (cancelled || renderedPages.has(pageNum) || renderingPages.has(pageNum)) return;
      renderingPages.add(pageNum);
      const diagnostics = typeof performance !== "undefined";
      const mark = (name: string) => diagnostics && performance.mark(`pdf-review:${name}:${pageNum}`);
      const measure = (name: string, start: string) => {
        if (!diagnostics) return;
        const startMark = `pdf-review:${start}:${pageNum}`;
        const endMark = `pdf-review:${name}:end:${pageNum}`;
        performance.mark(endMark);
        performance.measure(`pdf-review:${name}:${pageNum}`, startMark, endMark);
      };
      mark("page:start");
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      wrap.style.width = `${Math.floor(viewport.width)}px`;
      wrap.style.height = `${Math.floor(viewport.height)}px`;
      wrap.style.cursor = captureModeRef.current ? "crosshair" : "";

      const canvas = document.createElement("canvas");
      const textLayerEl = document.createElement("div");
      textLayerEl.className = "textLayer";
      textLayerEl.dataset.pageNumber = String(pageNum);
      textLayerEl.style.setProperty("--scale-factor", String(scale));
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = wrap.style.width;
      canvas.style.height = wrap.style.height;
      wrap.replaceChildren(canvas, textLayerEl);

      const canvasContext = canvas.getContext("2d");
      mark("canvas:start");
      const renderTask = canvasContext ? page.render({ canvasContext, viewport }) : null;
      activeRenderTaskRef.current = renderTask;
      try {
        if (renderTask) await renderTask.promise;
      } catch (error) {
        // A page can become obsolete while a large canvas is rendering. PDF.js
        // reports cancellation as a rejected promise; do not turn that into a
        // viewer error or continue building a stale text layer.
        if (!cancelled && !(error instanceof Error && error.name === "RenderingCancelledException")) throw error;
        renderingPages.delete(pageNum);
        return;
      } finally {
        if (activeRenderTaskRef.current === renderTask) activeRenderTaskRef.current = null;
      }
      measure("canvas", "canvas:start");
      if (annotationMode || reflowModeRef.current) {
        const textContent = await page.getTextContent();
        mark("text-layer:start");
        if (!annotationMode) {
          textLayerEl.style.pointerEvents = "none";
          textLayerEl.style.userSelect = "none";
        }
        const textLayer = new pdfjsLib.TextLayer({ textContentSource: textContent, container: textLayerEl, viewport });
        await textLayer.render();
        measure("text-layer", "text-layer:start");
      }
      mark("overlay:start");
      renderingPages.delete(pageNum);
      if (cancelled) return;
      renderedPages.add(pageNum);
      observer.observe(wrap);
      syncSelectionOverlay(containerEl);
      measure("overlay", "overlay:start");
      measure("page", "page:start");
      onStatusRef.current?.(`Page ${pageNum} ready`);
    }

    function drainRenderQueue(): Promise<void> {
      // Multiple callers can enqueue work while a drain is already running.
      // They must all await the same drain instead of returning immediately:
      // annotation recovery depends on the requested text layers actually
      // existing before it searches for a moved quote.
      if (queueDrainPromise) return queueDrainPromise;
      queueDrainPromise = (async () => {
        while (!cancelled && queuedPages.size > 0) {
          const visiblePage = currentVisiblePageRef.current;
          const next = [...queuedPages.entries()].sort(([a], [b]) => {
            const distance = Math.abs(a - visiblePage) - Math.abs(b - visiblePage);
            return distance || a - b;
          })[0];
          if (!next) break;
          const [pageNum, wrap] = next;
          queuedPages.delete(pageNum);
          await yieldToBrowser();
          await renderPage(pageNum, wrap);
        }
      })().finally(() => {
        queueDrainPromise = null;
        if (!cancelled && queuedPages.size > 0) void drainRenderQueue();
      });
      return queueDrainPromise;
    }

    function queuePage(pageNum: number, wrap: HTMLDivElement) {
      if (cancelled || renderedPages.has(pageNum) || renderingPages.has(pageNum)) return;
      queuedPages.set(pageNum, wrap);
      void drainRenderQueue();
    }

    async function renderAtScale() {
      onStatusRef.current?.(`Preparing ${pdf.numPages} pages`);
      const firstPage = await pdf.getPage(1);
      const placeholderViewport = firstPage.getViewport({ scale });
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        if (cancelled) return;
        const wrap = document.createElement("div");
        wrap.className = "page-wrap page-wrap--placeholder";
        wrap.dataset.pageNumber = String(pageNum);
        wrap.style.width = `${Math.floor(placeholderViewport.width)}px`;
        wrap.style.height = `${Math.floor(placeholderViewport.height)}px`;
        containerEl.appendChild(wrap);
      }

      const hasSavedTextAnnotations = (annotationsRef.current ?? []).some(
        (annotation) => annotation.quote.trim(),
      );
      reflowModeRef.current = hasSavedTextAnnotations;

      // Both modes render only the initial/near-viewport window. Rendering
      // every canvas (and, during recovery, every text layer) monopolized the
      // main thread for tens of seconds and delayed annotation/sidebar clicks.
      renderObserverRef.current = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const wrap = entry.target as HTMLDivElement;
            const pageNum = Number(wrap.dataset.pageNumber);
            renderObserverRef.current?.unobserve(wrap);
            queuePage(pageNum, wrap);
          }
        },
        { rootMargin: `${RENDER_OVERSCAN_PX}px 0px` },
      );
      for (const wrap of containerEl.querySelectorAll<HTMLDivElement>(".page-wrap")) {
        const pageNum = Number(wrap.dataset.pageNumber);
        if (pageNum <= INITIAL_RENDER_PAGES) {
          queuePage(pageNum, wrap);
        } else {
          renderObserverRef.current.observe(wrap);
        }
      }
      await drainRenderQueue();
      async function reflowSavedAnnotations() {
        if (!onAnnotationGeometryChangeRef.current) {
          reflowModeRef.current = false;
          staleAnnotationIdsRef.current.clear();
          recoveredSelectionsRef.current.clear();
          return;
        }
        reflowModeRef.current = true;
        const savedAnnotations = (annotationsRef.current ?? []).filter(
          (annotation) => annotation.quote.trim(),
        );
        staleAnnotationIdsRef.current = new Set(savedAnnotations.map((annotation) => annotation.id));
        recoveredSelectionsRef.current.clear();
        if (savedAnnotations.length === 0) {
          reflowModeRef.current = false;
          return;
        }

        // Reuse old pages only when the PDF still has the same page shape.
        // A4 page numbers are actively misleading in a 108 × 175 mm edition.
        const sameLayoutAnnotations = savedAnnotations.filter((annotation) => annotationLayoutMatches(
          annotation,
          { width: placeholderViewport.width, height: placeholderViewport.height },
          layoutProfile,
        ));
        const originalPages = new Set(sameLayoutAnnotations.flatMap((annotation) => annotation.selection.pages));
        for (const wrap of containerEl.querySelectorAll<HTMLDivElement>(".page-wrap")) {
          const pageNum = Number(wrap.dataset.pageNumber);
          if (originalPages.has(pageNum)) queuePage(pageNum, wrap);
        }
        await drainRenderQueue();

        const sameLayoutIds = new Set(sameLayoutAnnotations.map((annotation) => annotation.id));
        const results = new Map<string, SelectionReflowResult>();
        const unresolved = [] as typeof savedAnnotations;
        for (const annotation of savedAnnotations) {
          const result = sameLayoutIds.has(annotation.id)
            ? reflowSelectionFromQuote(annotation.quote, annotation.selection.pages)
            : { status: "not-found", meta: null } as SelectionReflowResult;
          results.set(annotation.id, result);
          if (result.status !== "matched") unresolved.push(annotation);
        }

        if (unresolved.length > 0 && !cancelled) {
          // Extract every page once, yielding frequently. Multiple anchors per
          // quote survive a page break inside the old single-prefix locator.
          const pageTexts = new Map<number, string>();
          for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
            pageTexts.set(pageNumber, await getNormalizedPdfPageText(pdf, pageNumber));
            if (pageNumber % 4 === 0) await yieldToBrowser();
            if (cancelled) return;
          }

          const candidateWindows = new Map<string, number[]>();
          for (const annotation of unresolved) {
            const locatedPages = findReflowCandidatePages(annotation.quote, pageTexts);
            // Very common short anchors are not safe enough to materialize an
            // unbounded part of the book. Leave them explicitly ambiguous.
            if (locatedPages.length === 0 || locatedPages.length > 32) {
              results.set(annotation.id, {
                status: locatedPages.length > 32 ? "ambiguous" : "not-found",
                meta: null,
              });
              continue;
            }
            const radius = Math.min(8, Math.max(3, annotation.selection.page_count + 2));
            const pages = new Set<number>();
            for (const locatedPage of locatedPages) {
              for (let page = locatedPage - radius; page <= locatedPage + radius; page += 1) {
                if (page >= 1 && page <= pdf.numPages) pages.add(page);
              }
            }
            const sortedPages = [...pages].sort((a, b) => a - b);
            candidateWindows.set(annotation.id, sortedPages);
            for (const pageNumber of sortedPages) {
              const wrap = containerEl.querySelector<HTMLDivElement>(`.page-wrap[data-page-number="${pageNumber}"]`);
              if (wrap) queuePage(pageNumber, wrap);
            }
          }
          await drainRenderQueue();
          for (const annotation of unresolved) {
            const pages = candidateWindows.get(annotation.id);
            if (pages) results.set(annotation.id, reflowSelectionFromQuote(annotation.quote, pages));
          }
        }

        for (const annotation of savedAnnotations) {
          const result = results.get(annotation.id);
          if (!result || result.status !== "matched") {
            onStatusRef.current?.(`Annotation ${annotation.id} could not be reflowed; verify its position`);
            if (annotation.selection.page_count > 0 || annotation.selection.rects.length > 0) {
              onAnnotationGeometryChangeRef.current(annotation.id, invalidSelection(annotation.quote, layoutProfile));
            }
            continue;
          }
          const profileMeta = { ...result.meta, layout_profile: layoutProfile };
          recoveredSelectionsRef.current.set(annotation.id, profileMeta);
          staleAnnotationIdsRef.current.delete(annotation.id);
          if (!annotationPositionIsCurrent(annotation, profileMeta)) {
            onAnnotationGeometryChangeRef.current(annotation.id, profileMeta);
          }
        }
        // Reading-mode pages rendered after recovery need canvases only.
        reflowModeRef.current = false;
        syncSelectionOverlay(containerEl);
      }

      if (!cancelled) {
        const readyPages = Math.min(INITIAL_RENDER_PAGES, pdf.numPages);
        onStatusRef.current?.(`${readyPages} selectable pages ready; more pages load near the viewport`);
        syncSelectionOverlay(containerEl);
        await reflowSavedAnnotations();
      }
    }

    void renderAtScale();

    return () => {
      cancelled = true;
      queuedPages.clear();
      renderObserverRef.current?.disconnect();
      renderObserverRef.current = null;
      activeRenderTaskRef.current?.cancel();
      activeRenderTaskRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onStatus intentionally omitted: re-firing status text on every settled resize isn't useful, only on load/doc-change (handled in the loading effect above) and per-page render progress within this effect's own closure.
  }, [doc, fitWidth, annotationMode, layoutProfile]);

  // Cleans up the visible-page observer on unmount (the loading effect
  // already disconnects+nulls it on every `src` change).
  useEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      renderObserverRef.current?.disconnect();
    };
  }, []);

  const printedPage = visiblePage > PRINTED_PAGE_OFFSET ? visiblePage - PRINTED_PAGE_OFFSET : null;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      {pageCount ? (
        <div className="pdf-page-indicator" aria-label={`PDF page ${visiblePage} of ${pageCount}, ${layoutProfile} layout`}>
          <span>{layoutProfile === "book" ? "Livre Pocket" : "Travail A4"}</span>
          <span>PDF {visiblePage} / {pageCount}</span>
          {printedPage ? <span>{layoutProfile === "book" ? "Livre" : "Travail"} p. {printedPage}</span> : null}
          {sourceNavigationError ? <span role="status">{sourceNavigationError}</span> : null}
        </div>
      ) : null}
      {/*
        Never given JSX children: pages are appended imperatively above, and
        React must not have any virtual-DOM opinion about this node's
        contents or a re-render (e.g. when `error` flips) would wipe them.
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
