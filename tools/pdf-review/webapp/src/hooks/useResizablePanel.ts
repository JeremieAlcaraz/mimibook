/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/hooks/useResizablePanel.ts, licensed MIT OR Apache-2.0.
 * See ../../NOTICE.md.
 *
 * Pointer-driven panel resize with rAF-coalesced updates, drag-to-snap-shut,
 * double-click-to-reset and click/drag disambiguation. The drag math, the
 * window-level pointer listeners (React's synthetic handlers on the tiny
 * handle drop moves once the pointer leaves it) and the ref-based live width
 * are carried over as-is — they are the reason the drag stays smooth.
 *
 * One divergence: Plannotator persists through cookies, because each of its
 * hook invocations runs on a random port and cookies are scoped by domain
 * rather than port. PDF Review is served from one place, so this uses
 * localStorage — same store as the theme mode (see theme/ThemeProvider.tsx).
 */
import { useCallback, useRef, useState, type CSSProperties, type PointerEvent } from "react";

function readStoredWidth(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStoredWidth(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode, disabled). Width stays session-only.
  }
}

interface UseResizablePanelOptions {
  storageKey: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  side?: "left" | "right";
  /** Drag axis: 'x' resizes width (default), 'y' resizes height (uses clientY). */
  axis?: "x" | "y";
  /**
   * When provided, dragging the panel narrower than `snapCloseRatio * minWidth`
   * snaps it shut (calls this) instead of clamping at minWidth.
   */
  onSnapClose?: (() => void) | undefined;
  snapCloseRatio?: number;
  /**
   * Imperative live-apply. When provided, the drag drives the width through this
   * callback ONCE PER FRAME and does NOT call setState — so the host component
   * never re-renders mid-drag. React state is committed once on release. When
   * omitted, the width is driven through React state (still rAF-coalesced).
   */
  apply?: ((width: number) => void) | undefined;
  /**
   * Fires on pointer-up when the pointer never moved beyond `clickThreshold` —
   * i.e. a genuine click on the handle, not a drag. The hook owns the pointer
   * state machine, so this is the only reliable way to tell a click from a
   * drag-start. Not fired on a snap-close.
   */
  onClick?: (() => void) | undefined;
  /** Max pointer travel (px) still counted as a click for `onClick`. Default 4. */
  clickThreshold?: number;
}

export interface ResizeHandleProps {
  isDragging: boolean;
  onPointerDown: (e: PointerEvent) => void;
  onDoubleClick: () => void;
  /** touch-action: none so touch drags don't scroll-hijack. */
  style: CSSProperties;
}

export function useResizablePanel({
  storageKey,
  defaultWidth = 390,
  minWidth = 280,
  maxWidth = 720,
  side = "right",
  axis = "x",
  onSnapClose,
  snapCloseRatio = 0.6,
  apply,
  onClick,
  clickThreshold = 4,
}: UseResizablePanelOptions) {
  const [width, setWidth] = useState(() => {
    const saved = readStoredWidth(storageKey);
    if (saved) {
      const n = Number(saved);
      if (!Number.isNaN(n) && n >= minWidth && n <= maxWidth) return n;
    }
    return defaultWidth;
  });

  const [isDragging, setIsDragging] = useState(false);

  // Live/committed width. Drag math reads/writes this without re-rendering.
  const widthRef = useRef(width);
  const startPosRef = useRef(0);
  const startWidthRef = useRef(0);
  const draggingRef = useRef(false);
  const snappedRef = useRef(false);
  // Latches true once the pointer travels past clickThreshold — distinguishes a
  // click from a drag. Reset on each pointerdown.
  const movedRef = useRef(false);
  const latestPosRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  // Latest callbacks via refs so the rAF loop always sees fresh values.
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const onSnapCloseRef = useRef(onSnapClose);
  onSnapCloseRef.current = onSnapClose;
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;

  // rAF tick: compute the width from the most recent pointer position and apply
  // it. At most one DOM/state write per frame regardless of pointer-event rate.
  const flush = useCallback(() => {
    rafRef.current = null;
    if (!draggingRef.current) return;
    const delta =
      side === "right"
        ? startPosRef.current - latestPosRef.current
        : latestPosRef.current - startPosRef.current;
    const raw = startWidthRef.current + delta;

    // Drag-to-snap-shut.
    if (onSnapCloseRef.current && raw < minWidth * snapCloseRatio) {
      snappedRef.current = true;
      draggingRef.current = false;
      widthRef.current = startWidthRef.current;
      applyRef.current?.(startWidthRef.current);
      writeStoredWidth(storageKey, String(startWidthRef.current));
      setWidth(startWidthRef.current);
      setIsDragging(false);
      onSnapCloseRef.current();
      return;
    }

    const w = Math.min(maxWidth, Math.max(minWidth, raw));
    widthRef.current = w;
    if (applyRef.current) applyRef.current(w);
    else setWidth(w);
  }, [side, minWidth, maxWidth, snapCloseRatio, storageKey]);

  const onPointerDown = useCallback(
    (e: PointerEvent) => {
      // Only primary button / touch / pen.
      if (e.button !== 0) return;
      e.preventDefault();
      const pos = axis === "y" ? e.clientY : e.clientX;
      startPosRef.current = pos;
      startWidthRef.current = widthRef.current;
      latestPosRef.current = pos;
      snappedRef.current = false;
      movedRef.current = false;
      draggingRef.current = true;
      setIsDragging(true);

      // Native window listeners — fire for EVERY pointer move anywhere on screen,
      // including past the window edge and faster than the cursor. This is the
      // reliable path (React's synthetic onPointerMove on the tiny handle drops
      // moves once the pointer leaves it).
      const onMove = (ev: globalThis.PointerEvent) => {
        if (!draggingRef.current) return;
        latestPosRef.current = axis === "y" ? ev.clientY : ev.clientX;
        if (Math.abs(latestPosRef.current - startPosRef.current) > clickThreshold) {
          movedRef.current = true;
        }
        if (rafRef.current == null) rafRef.current = requestAnimationFrame(flush);
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      function onUp(ev: globalThis.PointerEvent) {
        // pointercancel = the browser aborted the gesture (palm rejection, a
        // system gesture, focus loss). It is NOT a completed click — only clean
        // up drag state, never treat it as a click-to-collapse.
        const cancelled = ev?.type === "pointercancel";
        const wasSnapped = snappedRef.current;
        draggingRef.current = false;
        snappedRef.current = false;
        if (rafRef.current != null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        setIsDragging(false);
        if (!wasSnapped) {
          if (onClickRef.current && !movedRef.current && !cancelled) {
            // A pointerdown+up that never crossed the threshold is a click, not
            // a resize — fire onClick and leave the width untouched.
            onClickRef.current();
          } else {
            // Commit the live width to React state + persist.
            setWidth(widthRef.current);
            writeStoredWidth(storageKey, String(widthRef.current));
          }
        }
        cleanup();
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [flush, storageKey, axis, clickThreshold],
  );

  const resetWidth = useCallback(() => {
    widthRef.current = defaultWidth;
    applyRef.current?.(defaultWidth);
    setWidth(defaultWidth);
    writeStoredWidth(storageKey, String(defaultWidth));
  }, [defaultWidth, storageKey]);

  return {
    width,
    isDragging,
    resetWidth,
    handleProps: {
      isDragging,
      onPointerDown,
      onDoubleClick: resetWidth,
      style: { touchAction: "none" },
    } satisfies ResizeHandleProps,
  };
}
