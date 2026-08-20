/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/OverlayScrollArea.tsx, licensed MIT OR Apache-2.0.
 * See ../../../NOTICE.md.
 *
 * Native scroll container: the element you render IS the scroll node, so there
 * is no inner-viewport indirection. Scrollbar appearance is native, themed
 * globally via `scrollbar-width: thin` + `scrollbar-color` in theme.css (T03).
 *
 * The imperative handle and `onViewportReady` callback exist because the PDF
 * viewport needs the scrolling element to drive page-position sync (T08+).
 *
 * NOTE (carried over from the source): do NOT reintroduce a
 * `::-webkit-scrollbar { width: 6px }` rule — that thin rail was Plannotator's
 * original "can't grab the scrollbar" bug.
 */
import {
  useCallback,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type ElementType,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";

export interface OverlayScrollAreaHandle {
  /** The DOM element that scrolls, or null before mount. */
  getViewport(): HTMLElement | null;
}

export interface OverlayScrollAreaProps extends Omit<HTMLAttributes<HTMLElement>, "children"> {
  /** Root element tag (default 'div'). Use 'main' for the primary PDF viewport. */
  element?: ElementType;
  children?: ReactNode;
  /** Fires with the scroll element on mount, and `null` on unmount. */
  onViewportReady?: (viewport: HTMLElement | null) => void;
  /** Horizontal overflow (default 'hidden'). */
  overflowX?: "hidden" | "scroll" | "visible" | "auto";
  /** Vertical overflow (default 'auto'). */
  overflowY?: "hidden" | "scroll" | "visible" | "auto";
  ref?: Ref<OverlayScrollAreaHandle>;
}

export function OverlayScrollArea({
  element = "div",
  children,
  onViewportReady,
  overflowX = "hidden",
  overflowY = "auto",
  style,
  ref,
  ...rest
}: OverlayScrollAreaProps) {
  const elRef = useRef<HTMLElement | null>(null);
  // Hold the latest callback without changing the ref-callback identity, so the
  // element isn't detached/reattached on every parent render.
  const onReadyRef = useRef(onViewportReady);
  onReadyRef.current = onViewportReady;

  const getViewport = useCallback((): HTMLElement | null => elRef.current, []);
  useImperativeHandle(ref, () => ({ getViewport }), [getViewport]);

  const setEl = useCallback((node: HTMLElement | null) => {
    elRef.current = node;
    onReadyRef.current?.(node);
  }, []);

  const Comp = element as ElementType;
  const mergedStyle: CSSProperties = { overflowX, overflowY, ...style };

  return (
    <Comp ref={setEl as Ref<HTMLElement>} style={mergedStyle} {...rest}>
      {children}
    </Comp>
  );
}
