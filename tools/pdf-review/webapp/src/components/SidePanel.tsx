/**
 * Resizable right-hand side panel — the shell only.
 *
 * Layout structure adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/editor/App.tsx, licensed MIT OR Apache-2.0. See ../../NOTICE.md.
 *
 * Structure, not content: this owns the width, the drag handle, the collapsed
 * state and the chrome (left border, card background, sticky full-height
 * column). What goes inside is passed as `children` — the Annotation/Chat tabs
 * arrive in T07 and their real content in T09-T13.
 *
 * The default width (390px) matches the legacy viewer's fixed `aside`, so the
 * migration does not silently change how much room reviewers have (see
 * docs/legacy-viewer-contracts.md).
 */
import type { ReactNode } from "react";

import { OverlayScrollArea } from "./ui/overlay-scroll-area";
import { ResizeHandle } from "./ui/resize-handle";
import { useResizablePanel } from "../hooks/useResizablePanel";
import { cn } from "../lib/utils";

export const SIDE_PANEL_STORAGE_KEY = "pdf-review-side-panel-width";
export const SIDE_PANEL_DEFAULT_WIDTH = 390;
export const SIDE_PANEL_MIN_WIDTH = 280;
export const SIDE_PANEL_MAX_WIDTH = 720;

export interface SidePanelProps {
  children?: ReactNode;
  /** Collapsed panels render as a hairline rail; the width is remembered. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Accessible name for the complementary region. */
  label?: string;
  className?: string;
}

export function SidePanel({
  children,
  collapsed = false,
  onCollapsedChange,
  label = "Review panel",
  className,
}: SidePanelProps) {
  const canCollapse = typeof onCollapsedChange === "function";
  const { width, isDragging, handleProps } = useResizablePanel({
    storageKey: SIDE_PANEL_STORAGE_KEY,
    defaultWidth: SIDE_PANEL_DEFAULT_WIDTH,
    minWidth: SIDE_PANEL_MIN_WIDTH,
    maxWidth: SIDE_PANEL_MAX_WIDTH,
    side: "right",
    // Dragging well past the minimum snaps the panel shut rather than fighting
    // the clamp — only offered when the host can actually take it collapsed.
    onSnapClose: canCollapse ? () => onCollapsedChange(true) : undefined,
  });

  if (collapsed) {
    return (
      <aside
        aria-label={label}
        data-collapsed="true"
        className="flex w-9 flex-shrink-0 justify-center border-l border-border bg-card py-2"
      >
        <button
          type="button"
          onClick={() => onCollapsedChange?.(false)}
          title="Expand panel"
          aria-label="Expand panel"
          className="h-8 w-6 rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <svg
            className="mx-auto size-3"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
      </aside>
    );
  }

  return (
    <>
      <ResizeHandle
        {...handleProps}
        side="right"
        onCollapse={canCollapse ? () => onCollapsedChange(true) : undefined}
      />
      <aside
        aria-label={label}
        data-collapsed="false"
        style={{ width }}
        className={cn(
          "flex flex-shrink-0 flex-col border-l border-border bg-card",
          // Suppress the global color transition while dragging, otherwise the
          // width change lags the pointer by the transition duration.
          isDragging && "select-none",
          className,
        )}
      >
        <OverlayScrollArea className="flex-1">{children}</OverlayScrollArea>
      </aside>
    </>
  );
}
