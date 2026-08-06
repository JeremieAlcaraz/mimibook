/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/ResizeHandle.tsx, licensed MIT OR Apache-2.0.
 * See ../../../NOTICE.md.
 *
 * The drag affordance for a resizable panel: a zero-width layout box holding a
 * 4px track that reveals on hover, plus a wider invisible grab zone.
 *
 * NOTE (carried over from the source): the grab zone is absolutely positioned
 * inside a `w-0` parent, so its real width is `-left - right`. Any combination
 * where the two cancel produces a 0px element and the handle becomes
 * undraggable. For a right-hand panel the zone must not extend leftward, since
 * the content area's scrollbar lives there — `left-0 -right-3` gives 12px
 * entirely to the right of the boundary. Do NOT make `left` positive.
 *
 * Plannotator's cursor-following tooltip is dropped: PDF Review has a real
 * Tooltip primitive from T04, and the hint added nothing on a single panel.
 */
import { cn } from "../../lib/utils";
import type { ResizeHandleProps as BaseProps } from "../../hooks/useResizablePanel";

interface ResizeHandleProps extends BaseProps {
  className?: string;
  /** Which panel this handle resizes, not which side of the boundary it sits on. */
  side?: "left" | "right";
  /** Renders a hover-reveal collapse button centered on the handle. */
  onCollapse?: (() => void) | undefined;
  /** Accessible label for the collapse button. */
  collapseLabel?: string;
}

export function ResizeHandle({
  isDragging,
  onPointerDown,
  onDoubleClick,
  style,
  className,
  side = "right",
  onCollapse,
  collapseLabel = "Collapse panel",
}: ResizeHandleProps) {
  return (
    <div
      className={cn("group relative w-0 flex-shrink-0 cursor-col-resize", className)}
      data-dragging={isDragging ? "true" : undefined}
    >
      {/* Visible track — 4px wide, centered on the zero-width layout box,
          invisible until hover/drag. */}
      <div
        data-resize-track={side}
        className={cn(
          "absolute inset-y-0 -left-0.5 -right-0.5 transition-colors",
          isDragging ? "bg-border" : "group-hover:bg-border",
        )}
      />
      {/* Wider grab/touch zone — must never have zero width (see note above).
          touch-action:none (from `style`) stops touch drags scroll-hijacking. */}
      <div
        data-resize-grab={side}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        className={cn(
          "absolute inset-y-0",
          side === "left" ? "-left-1 -right-2" : "left-0 -right-3",
        )}
        style={style}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
      />
      {/* Hover-reveal collapse button, centered on the handle. stopPropagation on
          pointerdown so clicking it never starts a drag. Hidden mid-drag. */}
      {onCollapse && !isDragging ? (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onCollapse();
          }}
          title={collapseLabel}
          aria-label={collapseLabel}
          data-collapse={side}
          className="absolute left-1/2 top-1/2 z-20 flex h-6 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-sm bg-surface-1 text-muted-foreground/60 opacity-0 ring-1 ring-border/40 transition-opacity before:absolute before:-inset-2 before:content-[''] hover:text-foreground group-hover:opacity-100"
        >
          <svg className="size-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d={side === "right" ? "M9 5l7 7-7 7" : "M15 19l-7-7 7-7"}
            />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
