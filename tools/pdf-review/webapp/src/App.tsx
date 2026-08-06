import { useCallback, useState } from "react";
import { TooltipProvider } from "./components/ui/tooltip";
import { TopBar, type BuildState } from "./components/TopBar";
import { SidePanel } from "./components/SidePanel";
import { SourceSidebar } from "./components/SourceSidebar";
import { PdfViewer } from "./components/PdfViewer";
import { AnnotationDraftForm } from "./components/AnnotationDraftForm";
import { OverlayScrollArea } from "./components/ui/overlay-scroll-area";
import { useSourceMap } from "./hooks/useSourceMap";
import { useVisibleSourceFiles } from "./hooks/useVisibleSourceFiles";
import { useTextSelection } from "./hooks/useTextSelection";
import { orderedFiles } from "./lib/sourceMap";
import type { SelectionMeta } from "./lib/textSelection";

type RightSidebarTab = "annotation" | "ai";

interface AnnotationDraft {
  id: string;
  quote: string;
  comment: string;
  meta: SelectionMeta;
}

/**
 * The real PDF Review scene (epic #87): top bar, left source-files sidebar,
 * a single continuous PDF scroller centered on the grid background, right
 * Annotation/Chat panel. No component gallery here anymore — the ported
 * primitives (Button, Tabs, Tooltip, ...) each have their own dedicated
 * test file as the source of truth for correctness; this file is meant to
 * look and behave like the finished viewer as early as possible, so
 * remaining work (T09+) is built against the real scene instead of an
 * isolated demo strip.
 *
 * Still a fixture, not the real book: `PdfViewer` points at a bundled
 * fixture PDF (T08) and `SourceSidebar` at a bundled fixture source-map.json
 * (T18) until T14 wires the actual backend. The fixture is sized A4
 * (595x842pt), matching `book/publication/reader.typ`'s real page setup,
 * not the placeholder US Letter size it started as.
 */
export default function App() {
  const [buildState, setBuildState] = useState<BuildState>("idle");
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>("annotation");
  const [visiblePage, setVisiblePage] = useState<number | null>(null);
  const [isSourceSidebarOpen, setIsSourceSidebarOpen] = useState(true);
  const { blocks: sourceBlocks } = useSourceMap();
  const sourceFiles = orderedFiles(sourceBlocks);
  const visibleSourceFiles = useVisibleSourceFiles(visiblePage, sourceBlocks);
  const { selection, clear: clearSelection } = useTextSelection();
  const [drafts, setDrafts] = useState<AnnotationDraft[]>([]);

  // T09 scope: capture the draft (quote + comment + selection metadata) and
  // hand it off. Saving it into a real, persisted annotation (schema v2,
  // match/reliability against source-map.json) is T10/T11's job — this just
  // proves the selection → draft wiring end to end.
  const handleDraftSubmit = useCallback(
    (comment: string) => {
      if (!selection) return;
      setDrafts((prev) => [
        ...prev,
        { id: `draft-${prev.length + 1}`, quote: selection.contextText, comment, meta: selection.meta },
      ]);
      clearSelection();
    },
    [selection, clearSelection],
  );

  // Ported verbatim from Plannotator's App.tsx:606-639 (handleAnnotationPanelToggle /
  // handleAIChatToggle, minus the wide-mode/goal-setup branches PDF Review has no
  // equivalent for): each button opens the panel on its own tab, or closes the panel
  // if that tab is already the one showing — not a generic "toggle the panel" switch.
  const handleAnnotationPanelToggle = useCallback(() => {
    setRightSidebarTab("annotation");
    setIsPanelOpen((prev) => (rightSidebarTab === "annotation" ? !prev : true));
  }, [rightSidebarTab]);

  const handleAIChatToggle = useCallback(() => {
    setRightSidebarTab("ai");
    setIsPanelOpen((prev) => (rightSidebarTab === "ai" ? !prev : true));
  }, [rightSidebarTab]);

  // Stand-in for the real POST /__rebuild call, which lands in T14. It
  // exists so the top bar's running/ok states are visible before then.
  function simulateRebuild() {
    setBuildState("running");
    setStatusMessage("Rebuilding…");
    window.setTimeout(() => {
      setBuildState("ok");
      setStatusMessage("Build finished");
    }, 1200);
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-screen flex-col bg-background text-foreground">
        <TopBar
          documentTitle="mon-livre.pdf"
          buildState={buildState}
          statusMessage={statusMessage}
          onRebuild={simulateRebuild}
          onOptions={() => setStatusMessage("Options menu arrives in a later issue")}
          isAnnotationPanelOpen={isPanelOpen && rightSidebarTab === "annotation"}
          onAnnotationPanelToggle={handleAnnotationPanelToggle}
          annotationCount={3}
          isAIChatOpen={isPanelOpen && rightSidebarTab === "ai"}
          onAIChatToggle={handleAIChatToggle}
          isSourceSidebarOpen={isSourceSidebarOpen}
          onToggleSourceSidebar={() => setIsSourceSidebarOpen((v) => !v)}
        />
        <div className="flex min-h-0 flex-1">
          <SourceSidebar
            isOpen={isSourceSidebarOpen}
            onClose={() => setIsSourceSidebarOpen(false)}
            files={sourceFiles}
            highlightedFiles={visibleSourceFiles}
          />
          <OverlayScrollArea
            element="main"
            className="bg-grid min-w-0 flex-1 px-5 py-5 md:px-8 md:py-8 lg:px-10 lg:py-10 xl:px-12 xl:py-12"
          >
            {/*
              Plain padding is enough here: PdfViewer now fits the page to
              whatever width it measures itself (ResizeObserver, capped at
              the legacy scale) instead of rendering at a fixed pixel size,
              so there is nothing left that can overflow this padding when a
              side panel narrows the available space — no horizontal scroll
              needed, and both gutters stay visible.
            */}
            <PdfViewer src="/test-fixtures/sample.pdf" onVisiblePageChange={setVisiblePage} />
          </OverlayScrollArea>
          <SidePanel
            isOpen={isPanelOpen}
            onClose={() => setIsPanelOpen(false)}
            title={rightSidebarTab === "annotation" ? "Annotation" : "Chat"}
            count={rightSidebarTab === "annotation" ? 3 : undefined}
          >
            {rightSidebarTab === "annotation" ? (
              <div className="space-y-3 p-4">
                <p className="text-sm text-muted-foreground">
                  Select text in the PDF to open a comment popover (T09) — the real card list and
                  styling (ported from Plannotator's AnnotationPanel.tsx) arrive in T10.
                </p>
                {drafts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No draft annotations yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {drafts.map((draft) => (
                      <li
                        key={draft.id}
                        className="rounded-lg border border-border/50 bg-card p-2.5 text-sm"
                      >
                        <p className="text-muted-foreground italic">"{draft.quote}"</p>
                        <p className="mt-1">{draft.comment}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          page {draft.meta.page_start}
                          {draft.meta.page_end !== draft.meta.page_start
                            ? `–${draft.meta.page_end}`
                            : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <div className="space-y-3 p-4">
                <p className="text-sm text-muted-foreground">
                  Chat panel placeholder — the real streaming conversation (ported from
                  DocumentAIChatPanel.tsx) arrives in T12.
                </p>
              </div>
            )}
          </SidePanel>
        </div>
      </div>
      {selection ? (
        <AnnotationDraftForm
          anchorRect={selection.anchorRect}
          contextText={selection.contextText}
          onSubmit={handleDraftSubmit}
          onClose={clearSelection}
        />
      ) : null}
    </TooltipProvider>
  );
}
