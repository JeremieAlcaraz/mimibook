/**
 * Resizable right-hand review panel — the shell only.
 *
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/AnnotationPanel.tsx (the `aside` shell and header)
 * and packages/editor/App.tsx (how the panel, its resize handle and the header
 * toggle compose), licensed MIT OR Apache-2.0. See ../../NOTICE.md.
 *
 * Behaviour carried over exactly:
 * - Closed means GONE. Plannotator's panel is `if (!isOpen) return null` — it
 *   leaves no rail, no stub, and there is no open/close transition. Re-opening
 *   goes through the top-bar toggle.
 * - The handle is the collapse affordance: hovering shows "Click to close ·
 *   Drag to resize", clicking closes, dragging resizes, dragging well past the
 *   minimum snaps shut, double-clicking resets. The hover track is suppressed
 *   (`hideHoverTrack`) exactly as Plannotator's call sites do.
 *
 * One deliberate divergence: `glow` on the handle (see resize-handle.tsx) — a
 * real luminous line on the track on hover/drag. Plannotator has no such
 * effect; the reviewer asked for it explicitly as a new PDF Review-only
 * addition, not a fidelity gap.
 * - On mobile the panel becomes a fixed overlay below the 48px top bar
 *   (`top-12 bottom-0 right-0 z-[60] w-full max-w-sm shadow-2xl`) and the
 *   handle is hidden, rather than shrinking the inline column.
 *
 * Structure, not content: the header title/count and `children` are supplied by
 * the host. The Annotation/Chat tabs arrive in T07, their content in T09-T13.
 *
 * The only deliberate deviation is the default width: 390px instead of
 * Plannotator's 288px, matching the legacy viewer's fixed `aside` so the
 * migration does not change how much room reviewers have (see
 * docs/legacy-viewer-contracts.md).
 */
import type { ReactNode } from "react";

import { OverlayScrollArea } from "./ui/overlay-scroll-area";
import { ResizeHandle } from "./ui/resize-handle";
import { useResizablePanel } from "../hooks/useResizablePanel";
import { useIsMobile } from "../hooks/useIsMobile";
import { cn } from "../lib/utils";

export const SIDE_PANEL_STORAGE_KEY = "pdf-review-side-panel-width";
export const SIDE_PANEL_DEFAULT_WIDTH = 390;
export const SIDE_PANEL_MIN_WIDTH = 280;
export const SIDE_PANEL_MAX_WIDTH = 720;
export const RESIZE_HANDLE_TOOLTIP = "Click to close · Drag to resize";

export interface SidePanelProps {
  /** Closed renders nothing at all, as in Plannotator. */
  isOpen: boolean;
  onClose?: (() => void) | undefined;
  /** Panel header title (e.g. "Annotations"). */
  title: ReactNode;
  /** Optional count shown as a pill beside the title. */
  count?: number;
  children?: ReactNode;
  /** Accessible name for the complementary region. */
  label?: string;
  className?: string;
}

export function SidePanel({
  isOpen,
  onClose,
  title,
  count,
  children,
  label = "Review panel",
  className,
}: SidePanelProps) {
  const isMobile = useIsMobile();
  const { width, handleProps } = useResizablePanel({
    storageKey: SIDE_PANEL_STORAGE_KEY,
    defaultWidth: SIDE_PANEL_DEFAULT_WIDTH,
    minWidth: SIDE_PANEL_MIN_WIDTH,
    maxWidth: SIDE_PANEL_MAX_WIDTH,
    side: "right",
    // A press that never travels closes the panel; a real drag resizes it.
    // This is what the handle's "Click to close" hint refers to.
    onClick: onClose,
    // Dragging well past the minimum snaps the panel shut rather than fighting
    // the clamp.
    onSnapClose: onClose,
  });

  if (!isOpen) return null;

  return (
    <>
      {/* Hidden on mobile, where the panel is an overlay rather than a column. */}
      <ResizeHandle
        {...handleProps}
        className="z-[55] hidden md:block"
        side="right"
        hideHoverTrack
        glow
        tooltip={RESIZE_HANDLE_TOOLTIP}
        onCollapse={onClose}
        collapseLabel="Close panel"
      />
      <aside
        data-review-panel="true"
        data-plan-sidebar="right"
        aria-label={label}
        className={cn(
          "flex flex-shrink-0 flex-col border-l border-border/50 bg-card",
          isMobile && "fixed bottom-0 right-0 top-12 z-[60] w-full max-w-sm shadow-2xl",
          className,
        )}
        style={isMobile ? undefined : { width }}
      >
        <div className="border-b border-border/50">
          <div className="flex h-10 items-center justify-between px-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
              {title}
              {typeof count === "number" && count > 0 ? (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary/10 px-1 font-mono text-[10px] font-medium tabular-nums text-primary">
                  {count}
                </span>
              ) : null}
            </div>
            {isMobile && onClose ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close panel"
                className="relative rounded-md p-1.5 text-muted-foreground transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground md:hidden"
              >
                <svg
                  className="size-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
        <OverlayScrollArea className="flex min-h-0 flex-1 flex-col">{children}</OverlayScrollArea>
      </aside>
    </>
  );
}
