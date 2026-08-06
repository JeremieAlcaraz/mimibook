/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/editor/components/AppHeader.tsx, licensed MIT OR Apache-2.0.
 * See ../../NOTICE.md.
 *
 * The top bar: wordmark + document title on the left, actions on the right.
 * The header shell (h-12, sticky, translucent card background, hairline
 * bottom border) and the icon-button/separator styling are carried over from
 * Plannotator so the chrome reads as the same product.
 *
 * Plannotator's own right-hand actions are plan-specific (Send Feedback,
 * Approve). PDF Review's equivalents come from the legacy viewer contract
 * (see docs/legacy-viewer-contracts.md): Rebuild PDF, plus a status line and
 * an Options entry point.
 *
 * Presentational only — every action is an optional callback. Wiring Rebuild
 * to `POST /__rebuild` and Options to a real menu belongs to later issues.
 * The panel toggle appeared in T06, alongside the side panel it controls.
 */
import { RefreshCw, Menu, PanelRight } from "lucide-react";

import { Button } from "./ui/button";
import { cn } from "../lib/utils";

export type BuildState = "idle" | "running" | "ok" | "error";

export interface TopBarProps {
  /** Document under review, shown next to the wordmark. */
  documentTitle: string;
  /** Latest build state, drives the status line's tone. */
  buildState?: BuildState;
  /** Human-readable status text (e.g. the last rebuild result). */
  statusMessage?: string;
  onRebuild?: (() => void) | undefined;
  onOptions?: (() => void) | undefined;
  /** Whether the review side panel is currently expanded. */
  isPanelOpen?: boolean;
  /** When provided, renders the panel toggle (Plannotator's header affordance). */
  onTogglePanel?: (() => void) | undefined;
}

const STATUS_TONE: Record<BuildState, string> = {
  idle: "text-muted-foreground",
  running: "text-muted-foreground",
  ok: "text-success",
  error: "text-destructive",
};

export function TopBar({
  documentTitle,
  buildState = "idle",
  statusMessage,
  onRebuild,
  onOptions,
  isPanelOpen = true,
  onTogglePanel,
}: TopBarProps) {
  const isRebuilding = buildState === "running";

  return (
    <header
      data-app-header="true"
      className="sticky top-0 z-50 flex h-12 items-center justify-between border-b border-border/50 bg-card/50 px-2 backdrop-blur-xl md:px-4"
    >
      <div className="flex min-w-0 items-center gap-2 md:gap-3">
        <span className="text-sm font-semibold tracking-tight">PDF Review</span>
        <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-border/50 md:block" />
        <span className="truncate text-xs text-muted-foreground" title={documentTitle}>
          {documentTitle}
        </span>
      </div>

      <div className="flex items-center gap-1 md:gap-2">
        {statusMessage ? (
          <span
            role="status"
            aria-live="polite"
            className={cn("hidden truncate text-xs md:block", STATUS_TONE[buildState])}
          >
            {statusMessage}
          </span>
        ) : null}

        <Button
          variant="outline"
          size="xs"
          onClick={onRebuild}
          disabled={isRebuilding || !onRebuild}
          title="Rebuild the PDF from the manuscript"
          iconLeft={<RefreshCw className={cn("size-3.5", isRebuilding && "animate-spin")} />}
        >
          {isRebuilding ? "Rebuilding…" : "Rebuild PDF"}
        </Button>

        <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-border/50 md:block" />

        {onTogglePanel ? (
          <button
            type="button"
            onClick={onTogglePanel}
            className={cn(
              "rounded-md p-1.5 text-xs font-medium transition-colors",
              isPanelOpen
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title={isPanelOpen ? "Hide review panel" : "Show review panel"}
            aria-label={isPanelOpen ? "Hide review panel" : "Show review panel"}
            aria-pressed={isPanelOpen}
          >
            <PanelRight className="size-4" />
          </button>
        ) : null}

        <button
          type="button"
          onClick={onOptions}
          className="flex items-center gap-1.5 rounded-md p-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:px-2.5 md:py-1"
          title="Options"
          aria-label="Options"
        >
          <Menu className="size-4" />
          <span className="hidden md:inline">Options</span>
        </button>
      </div>
    </header>
  );
}
