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
 * The Annotation/AI-chat buttons (T07, revised) are ported verbatim from
 * AppHeader.tsx:307-341 — same markup, same `title`/`aria-label`, same
 * badges — because Plannotator switches its right panel via exactly these
 * two top-bar buttons and a `rightSidebarTab` state (App.tsx:327), not a
 * tablist. There is no single generic "toggle the panel" affordance in the
 * source; each button opens the panel to its own tab, or closes it if that
 * tab is already showing (`App.tsx:606-639`) — replicated in App.tsx here.
 *
 * Presentational only — every action is an optional callback. Wiring Rebuild
 * to `POST /__rebuild` and Options to a real menu belongs to later issues.
 */
import { RefreshCw, Menu, Files, Camera } from "lucide-react";

import { Button } from "./ui/button";
import { SparklesIcon } from "./ui/sparkles-icon";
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
  /** Starts a page-region visual capture. */
  onCapture?: (() => void) | undefined;
  isCaptureMode?: boolean;
  /** Whether the review panel is open on the Annotation tab. */
  isAnnotationPanelOpen?: boolean;
  onAnnotationPanelToggle?: (() => void) | undefined;
  /** Pill count on the annotation button, same as AppHeader.tsx:319. */
  annotationCount?: number;
  /** Mirrors Plannotator's `canUseAskAI` gate — hides the button entirely when false. */
  aiAvailable?: boolean;
  /** Whether the review panel is open on the AI chat tab. */
  isAIChatOpen?: boolean;
  onAIChatToggle?: (() => void) | undefined;
  /** Shows an unread dot when the chat has messages and isn't currently open. */
  aiHasMessages?: boolean;
  /**
   * Left sidebar toggle for the source markdown files (T18) — no
   * Plannotator equivalent in the top bar (Plannotator's left sidebar
   * opens via edge tab flags, `packages/ui/components/sidebar/SidebarTabs.tsx`,
   * not a header button); placed here instead as a deliberate simplification.
   */
  isSourceSidebarOpen?: boolean;
  onToggleSourceSidebar?: (() => void) | undefined;
  /** Toggles the explicit reading/annotation rendering mode experiment. */
  isAnnotationMode?: boolean;
  onAnnotationModeToggle?: (() => void) | undefined;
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
  onCapture,
  isCaptureMode = false,
  isAnnotationPanelOpen = false,
  onAnnotationPanelToggle,
  annotationCount = 0,
  aiAvailable = true,
  isAIChatOpen = false,
  onAIChatToggle,
  aiHasMessages = false,
  isSourceSidebarOpen = false,
  onToggleSourceSidebar,
  isAnnotationMode = false,
  onAnnotationModeToggle,
}: TopBarProps) {
  const isRebuilding = buildState === "running";

  return (
    <header
      data-app-header="true"
      className="sticky top-0 z-50 flex h-12 items-center justify-between border-b border-border/50 bg-card/50 px-2 backdrop-blur-xl md:px-4"
    >
      <div className="flex min-w-0 items-center gap-2 md:gap-3">
        {onToggleSourceSidebar ? (
          <button
            type="button"
            onClick={onToggleSourceSidebar}
            className={cn(
              "rounded-md p-1.5 text-xs font-medium transition-colors",
              isSourceSidebarOpen
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title={isSourceSidebarOpen ? "Hide source files" : "Show source files"}
            aria-label={isSourceSidebarOpen ? "Hide source files" : "Show source files"}
            aria-pressed={isSourceSidebarOpen}
          >
            <Files className="size-4" />
          </button>
        ) : null}
        <span className="text-sm font-semibold tracking-tight">PDF Review</span>
        <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-border/50 md:block" />
        <span className="truncate text-xs text-muted-foreground" title={documentTitle}>
          {documentTitle}
        </span>
      </div>

      <div className="flex items-center gap-1 md:gap-2">
        {onAnnotationModeToggle ? (
          <Button
            variant="outline"
            size="xs"
            onClick={onAnnotationModeToggle}
            title={isAnnotationMode ? "Disable text annotation mode" : "Enable text annotation mode"}
          >
            {isAnnotationMode ? "Annotation mode" : "Reading mode"}
          </Button>
        ) : null}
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

        {onCapture ? (
          <button
            type="button"
            onClick={onCapture}
            className={cn(
              "rounded-md p-1.5 text-xs font-medium transition-all",
              isCaptureMode ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title={isCaptureMode ? "Cancel visual capture" : "Capture a PDF region"}
            aria-label={isCaptureMode ? "Cancel visual capture" : "Capture a PDF region"}
            aria-pressed={isCaptureMode}
          >
            <Camera className="size-4" />
          </button>
        ) : null}

        {onAnnotationPanelToggle ? (
          <button
            type="button"
            onClick={onAnnotationPanelToggle}
            className={cn(
              "relative rounded-md p-1.5 text-xs font-medium transition-all",
              isAnnotationPanelOpen
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title={isAnnotationPanelOpen ? "Hide annotations" : "Show annotations"}
            aria-label={isAnnotationPanelOpen ? "Hide annotations" : "Show annotations"}
            aria-pressed={isAnnotationPanelOpen}
          >
            <svg
              className="size-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"
              />
            </svg>
            {annotationCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-primary px-0.5 text-[8px] font-bold text-primary-foreground">
                {annotationCount > 99 ? "99+" : annotationCount}
              </span>
            ) : null}
          </button>
        ) : null}

        {aiAvailable && onAIChatToggle ? (
          <button
            type="button"
            onClick={onAIChatToggle}
            className={cn(
              "relative rounded-md p-1.5 text-xs font-medium transition-all",
              isAIChatOpen
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title={isAIChatOpen ? "Hide AI chat" : "Show AI chat"}
            aria-label={isAIChatOpen ? "Hide AI chat" : "Show AI chat"}
            aria-pressed={isAIChatOpen}
          >
            <SparklesIcon className="size-4" />
            {aiHasMessages && !isAIChatOpen ? (
              <span className="absolute right-0 top-0 size-1.5 rounded-full bg-primary" />
            ) : null}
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
