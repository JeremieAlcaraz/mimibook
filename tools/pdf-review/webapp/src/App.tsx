import { useCallback, useState } from "react";
import { TooltipProvider } from "./components/ui/tooltip";
import { Button } from "./components/ui/button";
import { TopBar, type BuildState } from "./components/TopBar";
import { SidePanel } from "./components/SidePanel";
import { SourceSidebar } from "./components/SourceSidebar";
import { PdfViewer } from "./components/PdfViewer";
import { AnnotationDraftForm } from "./components/AnnotationDraftForm";
import { AnnotationPanel } from "./components/AnnotationPanel";
import { ReviewSessionControls } from "./components/ReviewSessionControls";
import { DocumentAIChatPanel } from "./components/DocumentAIChatPanel";
import { OverlayScrollArea } from "./components/ui/overlay-scroll-area";
import { useSourceMap } from "./hooks/useSourceMap";
import { useVisibleSourceFiles } from "./hooks/useVisibleSourceFiles";
import { useTextSelection } from "./hooks/useTextSelection";
import { useAnnotations } from "./hooks/useAnnotations";
import { useReviewSessions } from "./hooks/useReviewSessions";
import { useChat } from "./hooks/useChat";
import { useVisibleContext, computeVisibleContext } from "./hooks/useVisibleContext";
import { orderedFiles } from "./lib/sourceMap";
import { buildAnnotationRecord, downloadExport } from "./lib/exportSchemaV2";
import { buildChatEntries } from "./lib/chatEntries";

type RightSidebarTab = "annotation" | "ai";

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
 * `PdfViewer`/`SourceSidebar` point at `/real-book/book.pdf` and
 * `/real-book/source-map.json` — the actual, already-built book (`just
 * pdf-review-build`), served in dev only by a small Vite middleware
 * (`vite.config.ts`, `serveRealBook`) that reads straight from
 * `tools/pdf-review/public/`. A stopgap ahead of T14's full launcher
 * wiring (webapp/legacy toggle, healthcheck, `/__review` proxy) — just
 * enough to review the real content while that's still in progress. The
 * bundled fixture PDF/source-map from T08/T18 (`public/test-fixtures/`)
 * stay in place for the test suite, which doesn't have this middleware.
 */
export default function App() {
  const [buildState, setBuildState] = useState<BuildState>("idle");
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>("annotation");
  const [visiblePage, setVisiblePage] = useState<number | null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const reviewSessions = useReviewSessions(pageCount ?? 1);
  const [isSourceSidebarOpen, setIsSourceSidebarOpen] = useState(true);
  const { blocks: sourceBlocks } = useSourceMap("/real-book/source-map.json");
  const sourceFiles = orderedFiles(sourceBlocks);
  const visibleSourceFiles = useVisibleSourceFiles(visiblePage, sourceBlocks);
  const { selection, clear: clearSelection } = useTextSelection();
  const { annotations, add: addAnnotation, edit: editAnnotation, remove: removeAnnotation } =
    useAnnotations();
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);

  // T12: the Chat tab's live "what will be sent" context, and the chat
  // client itself. `getResource` reads a fresh context at send time (like
  // the legacy viewer's `getChatResource()`), not the memoized display
  // value, so a selection made after opening the tab is still captured.
  const visibleContext = useVisibleContext(visiblePage, sourceBlocks);
  const { messages, status, error, sendMessage, stop } = useChat({
    getResource: () => {
      const context = computeVisibleContext(visiblePage, sourceBlocks);
      // Matches the legacy viewer's own guard (chatSendEl's click handler):
      // no visible page means nothing bounded to attach, so refuse to send
      // rather than pretend page 0 is meaningful.
      if (!context.pageNumber) throw new Error("Attendez qu'une page PDF soit visible.");
      return { ...context, pageNumber: context.pageNumber, visualContext: { enabled: false, pages: [] } };
    },
  });
  const chatEntries = buildChatEntries(messages, status, error);
  const isChatStreaming = status === "submitted" || status === "streaming";
  const chatContextSummary = visibleContext.pageNumber
    ? [
        `Sending: page ${visibleContext.pageNumber}`,
        visibleContext.selectedText ? "selection" : null,
        visibleContext.sourceBlockIds.length
          ? `${visibleContext.sourceBlockIds.length} matched source ID(s)`
          : null,
      ]
        .filter(Boolean)
        .join(", ")
    : "Waiting for a visible PDF page…";

  // T09's "Ask AI" (deferred there): send the draft's text as a chat
  // question and switch to the Chat tab, same destination Plannotator's
  // own Ask AI action in CommentPopover.tsx sends to.
  const handleAskAI = useCallback(
    (question: string) => {
      sendMessage(question);
      setRightSidebarTab("ai");
      setIsPanelOpen(true);
      clearSelection();
    },
    [sendMessage, clearSelection],
  );

  // T09's draft popover submits straight into a real, persisted annotation
  // now: schema v2 assembly (buildAnnotationRecord, T10) matches the quote
  // against source-map.json (T18's blocks, reused) and assesses reliability
  // the same way the legacy viewer's assessMatch does.
  const handleDraftSubmit = useCallback(
    (comment: string) => {
      if (!selection) return;
      addAnnotation(
        buildAnnotationRecord({
          id: `ann-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
          quote: selection.contextText,
          comment,
          meta: selection.meta,
          blocks: sourceBlocks,
        }),
      );
      clearSelection();
    },
    [selection, clearSelection, addAnnotation, sourceBlocks],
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
          annotationCount={annotations.length}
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
            <PdfViewer
              src="/real-book/book.pdf"
              onVisiblePageChange={setVisiblePage}
              onPageCount={setPageCount}
            />
          </OverlayScrollArea>
          <SidePanel
            isOpen={isPanelOpen}
            onClose={() => setIsPanelOpen(false)}
            title={rightSidebarTab === "annotation" ? "Annotation" : "Chat"}
            count={rightSidebarTab === "annotation" ? annotations.length : undefined}
          >
            {rightSidebarTab === "annotation" ? (
              <div className="flex h-full min-h-0 flex-col">
                <ReviewSessionControls {...reviewSessions} />
                <AnnotationPanel
                  annotations={annotations}
                  selectedId={selectedAnnotationId}
                  onSelect={setSelectedAnnotationId}
                  onDelete={(id) => {
                    removeAnnotation(id);
                    if (selectedAnnotationId === id) setSelectedAnnotationId(null);
                  }}
                  onEdit={editAnnotation}
                />
                {annotations.length > 0 ? (
                  <div className="flex justify-end border-t border-border/50 px-3 py-2">
                    <Button variant="outline" size="xs" onClick={() => downloadExport(annotations)}>
                      Export JSON
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <DocumentAIChatPanel
                entries={chatEntries}
                isStreaming={isChatStreaming}
                contextSummary={chatContextSummary}
                onAsk={sendMessage}
                onStop={stop}
              />
            )}
          </SidePanel>
        </div>
      </div>
      {selection ? (
        <AnnotationDraftForm
          anchorRect={selection.anchorRect}
          contextText={selection.contextText}
          onSubmit={handleDraftSubmit}
          onAskAI={handleAskAI}
          onClose={clearSelection}
        />
      ) : null}
    </TooltipProvider>
  );
}
