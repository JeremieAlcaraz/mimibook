import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TooltipProvider } from "./components/ui/tooltip";
import { Button } from "./components/ui/button";
import { TopBar, type BuildState } from "./components/TopBar";
import { SidePanel } from "./components/SidePanel";
import { SourceSidebar } from "./components/SourceSidebar";
import { PdfViewer } from "./components/PdfViewer";
import { AnnotationDraftForm } from "./components/AnnotationDraftForm";
import { AnnotationPanel } from "./components/AnnotationPanel";
import { VisualCaptureDialog, type VisualCaptureAction } from "./components/VisualCaptureDialog";
import { CaptureDock } from "./components/CaptureDock";
import { LayoutModeSelector } from "./components/LayoutModeSelector";
import { ReviewSessionControls } from "./components/ReviewSessionControls";
import { DocumentAIChatPanel } from "./components/DocumentAIChatPanel";
import { ProposalReviewPanel } from "./components/ProposalReviewPanel";
import { OptionsDialog } from "./components/OptionsDialog";
import { OverlayScrollArea } from "./components/ui/overlay-scroll-area";
import { useSourceMap } from "./hooks/useSourceMap";
import { useVisibleSourceFiles } from "./hooks/useVisibleSourceFiles";
import { useTextSelection } from "./hooks/useTextSelection";
import { useAnnotations } from "./hooks/useAnnotations";
import { useAnnotationThreads } from "./hooks/useAnnotationThreads";
import { useReviewSessions } from "./hooks/useReviewSessions";
import { useProposals } from "./hooks/useProposals";
import { useChat } from "./hooks/useChat";
import { useVisibleContext, computeVisibleContext } from "./hooks/useVisibleContext";
import { orderedFiles } from "./lib/sourceMap";
import { buildAnnotationRecord, buildVisualAnnotationRecord, copyExport, downloadExport } from "./lib/exportSchemaV2";
import { buildChatEntries } from "./lib/chatEntries";
import { fetchPdfReviewChatCapabilities, type PdfReviewChatCapabilities, type PdfReviewChatSettings } from "./lib/chatClient";
import type { VisualCapture } from "./lib/visualCapture";
import type { RebuildEvidence } from "./lib/annotationThreads";
import { LAYOUT_PROFILES, LAYOUT_PROFILE_STORAGE_KEY, readLayoutProfile, type LayoutProfile } from "./lib/layoutProfile";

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
 * `PdfViewer`/`SourceSidebar` point at `/public/book.pdf` and
 * `/public/source-map.json` — the same path in dev (a small Vite
 * middleware, `vite.config.ts`'s `serveRealBook`, reads straight from
 * `apps/book-pdf-review/public/`) and in production (T14: the Hono gateway's
 * own pre-existing `/public/*` static route, already used by the legacy
 * viewer). The bundled fixture PDF/source-map from T08/T18
 * (`public/test-fixtures/`) stay in place for the test suite, which
 * doesn't have this middleware.
 */
export default function App() {
  const [buildState, setBuildState] = useState<BuildState>("idle");
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);
  const [lastRebuildEvidence, setLastRebuildEvidence] = useState<RebuildEvidence | undefined>(undefined);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>("annotation");
  const [visiblePage, setVisiblePage] = useState<number | null>(null);
  const [scrollToPage, setScrollToPage] = useState<number | null>(null);
  const [scrollToText, setScrollToText] = useState<string | null>(null);
  const [sourceNavigationRequest, setSourceNavigationRequest] = useState(0);
  const [bookPageCount, setBookPageCount] = useState<number>(() => {
    const stored = Number(window.localStorage.getItem("pdf-review-book-page-count-v1"));
    return Number.isInteger(stored) && stored > 0 ? stored : 1;
  });
  const [pdfRevision, setPdfRevision] = useState(0);
  const [layoutProfile, setLayoutProfile] = useState<LayoutProfile>(readLayoutProfile);
  const [workLayoutAvailable, setWorkLayoutAvailable] = useState(true);
  const assetSessionRevision = useRef(Date.now()).current;
  const assetRevision = `${assetSessionRevision}-${pdfRevision}`;
  const reviewSessions = useReviewSessions(bookPageCount);
  const proposals = useProposals(bookPageCount);
  const proposalPdfUrl = proposals.preview?.artifacts?.pdf.url;
  const proposalSourceMapUrl = proposals.preview?.artifacts?.sourceMap.url;
  useEffect(() => {
    if (!proposalPdfUrl || layoutProfile === "book") return;
    setLayoutProfile("book");
    window.localStorage.setItem(LAYOUT_PROFILE_STORAGE_KEY, "book");
  }, [layoutProfile, proposalPdfUrl]);
  const [isSourceSidebarOpen, setIsSourceSidebarOpen] = useState(true);
  const [isOptionsOpen, setIsOptionsOpen] = useState(false);
  const [captureMode, setCaptureMode] = useState(false);
  const [annotationMode, setAnnotationMode] = useState(false);
  const [visualCapture, setVisualCapture] = useState<VisualCapture | null>(null);
  const captureForChatRef = useRef<VisualCapture | null>(null);
  const [chatCapabilities, setChatCapabilities] = useState<PdfReviewChatCapabilities | undefined>(undefined);
  const [chatSettings, setChatSettings] = useState<PdfReviewChatSettings>(() => {
    try {
      const stored = localStorage.getItem("pdf-review-chat-settings");
      return stored ? JSON.parse(stored) as PdfReviewChatSettings : { provider: "pi-coding-agent", model: "", reasoning: "auto" };
    } catch {
      return { provider: "pi-coding-agent", model: "", reasoning: "auto" };
    }
  });
  const updateChatSettings = useCallback((next: PdfReviewChatSettings) => {
    setChatSettings(next);
    localStorage.setItem("pdf-review-chat-settings", JSON.stringify(next));
  }, []);
  useEffect(() => {
    void fetchPdfReviewChatCapabilities().then((next) => {
      setChatCapabilities(next);
      const provider = next.providers.find((item) => item.id === chatSettings.provider) ?? next.providers[0];
      const model = provider?.models.find((item) => item.id === chatSettings.model) ?? provider?.models.find((item) => item.default) ?? provider?.models[0];
      if (provider && (provider.id !== chatSettings.provider || (model?.id ?? "") !== chatSettings.model)) {
        updateChatSettings({ ...chatSettings, provider: provider.id, model: model?.id ?? "" });
      }
    }).catch(() => undefined);
    // Load capabilities once; settings are persisted locally and intentionally not global Pi config.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // PDF and source map are one canonical pair. A session nonce avoids a
  // browser reusing either half from an older composition, while pdfRevision
  // refreshes both together after an in-app rebuild.
  const { blocks: sourceBlocks, fileAnchors } = useSourceMap(
    proposalSourceMapUrl ?? `/public/source-map.json?revision=${assetRevision}`,
  );
  useEffect(() => {
    let cancelled = false;
    void fetch(`${LAYOUT_PROFILES.work.pdfPath}?revision=${assetRevision}`, { method: "HEAD", cache: "no-store" })
      .then((response) => {
        if (cancelled) return;
        setWorkLayoutAvailable(response.ok);
        if (!response.ok) {
          setLayoutProfile("book");
          window.localStorage.setItem(LAYOUT_PROFILE_STORAGE_KEY, "book");
        }
      })
      .catch(() => {
        if (!cancelled) setWorkLayoutAvailable(false);
      });
    return () => { cancelled = true; };
  }, [assetRevision]);
  const sourceFiles = orderedFiles(sourceBlocks);
  const pageAnchorByFile = useMemo(() => new Map(
    fileAnchors
      .filter((anchor) => anchor.page_start !== null)
      .map((anchor) => [anchor.file, anchor.page_start as number]),
  ), [fileAnchors]);
  const firstBlockByFile = useMemo(() => {
    const blocks = new Map<string, string>();
    for (const block of sourceBlocks) {
      // Use the first substantial body block, not the chapter heading: the
      // heading is repeated in the table of contents and would teleport to
      // the TOC instead of the chapter itself.
      if (!blocks.has(block.file) && !block.text.trim().startsWith("#") && block.text.trim().length >= 40) {
        blocks.set(block.file, block.text.trim().slice(0, 120));
      }
    }
    return blocks;
  }, [sourceBlocks]);
  const goToPage = useCallback((page: number | null | undefined) => {
    if (!page) return;
    setScrollToText(null);
    setScrollToPage(null);
    window.requestAnimationFrame(() => setScrollToPage(page));
  }, []);
  const goToText = useCallback((text: string | null | undefined) => {
    if (!text) return;
    setScrollToPage(null);
    setScrollToText(text);
    // A request token makes repeated clicks on the same source observable to
    // PdfViewer instead of relying on React committing an intermediate null.
    setSourceNavigationRequest((request) => request + 1);
  }, []);
  const visibleSourceFiles = useVisibleSourceFiles(visiblePage, sourceBlocks);
  const { selection, clear: clearSelection } = useTextSelection();
  const {
    annotations,
    add: addAnnotation,
    edit: editAnnotation,
    remove: removeAnnotation,
    clear: clearAnnotations,
    updateSelection: updateAnnotationSelection,
  } = useAnnotations(reviewSessions.currentInputs?.pdf.path ?? null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const annotationThreads = useAnnotationThreads();

  // T12: the Chat tab's live "what will be sent" context, and the chat
  // client itself. `getResource` reads a fresh context at send time (like
  // the legacy viewer's `getChatResource()`), not the memoized display
  // value, so a selection made after opening the tab is still captured.
  const visibleContext = useVisibleContext(visiblePage, sourceBlocks);
  const getChatSettings = useMemo(() => () => chatSettings, [chatSettings]);
  const handleAgentRebuildSuccess = useCallback(() => {
    const at = new Date().toISOString();
    setBuildState("ok");
    setStatusMessage("Agent rebuild finished");
    setPdfRevision((revision) => revision + 1);
    setLastRebuildEvidence({
      status: "ok",
      at,
      message: "PDF rebuild completed successfully by the agent.",
      pdfPath: "/public/book.pdf",
    });
  }, []);
  const { messages, status, error, sendMessage, stop } = useChat({
    getSettings: getChatSettings,
    getProposalId: () => proposals.selectedProposal?.id,
    onRebuildSuccess: handleAgentRebuildSuccess,
    getResource: () => {
      const context = computeVisibleContext(visiblePage, sourceBlocks);
      const capture = captureForChatRef.current;
      const pageNumber = capture?.region.page ?? context.pageNumber;
      if (!pageNumber) throw new Error("Attendez qu'une page PDF soit visible.");
      return {
        ...context,
        pageNumber,
        visibleText: capture?.pageText || context.visibleText,
        sourceBlockIds: context.pageNumber === pageNumber ? context.sourceBlockIds : [],
        visualContext: capture
          ? { enabled: true, pages: [{ pageNumber, mediaType: capture.mediaType, filename: capture.filename, width: capture.width, height: capture.height, bytes: capture.bytes }] }
          : { enabled: false, pages: [] },
      };
    },
  });
  const chatEntries = buildChatEntries(messages, status, error);
  const isChatStreaming = status === "submitted" || status === "streaming";
  const selectedProposalStatus = proposals.preview?.status ?? proposals.selectedProposal?.status;
  const proposalCanChat = selectedProposalStatus === "draft" || selectedProposalStatus === "editing";
  const activeLayout = LAYOUT_PROFILES[layoutProfile];
  const chatContextSummary = visualCapture
    ? `Capture ready: ${activeLayout.label}, page ${visualCapture.region.page}, ${visualCapture.width}×${visualCapture.height} WebP`
    : visibleContext.pageNumber
    ? [
        `Sending: ${activeLayout.label}, page ${visibleContext.pageNumber}`,
        visibleContext.selectedText ? "selection" : null,
        visibleContext.sourceBlockIds.length
          ? `${visibleContext.sourceBlockIds.length} matched source ID(s)`
          : null,
      ]
        .filter(Boolean)
        .join(", ")
    : "Waiting for a visible PDF page…";

  const handleBookPageCount = useCallback((count: number) => {
    if (layoutProfile !== "book") return;
    setBookPageCount(count);
    window.localStorage.setItem("pdf-review-book-page-count-v1", String(count));
  }, [layoutProfile]);

  const handleLayoutProfileChange = useCallback((next: LayoutProfile) => {
    if (next === layoutProfile) return;
    const semanticAnchor = visibleContext.sourceBlockIds
      .map((id) => sourceBlocks.find((block) => block.id === id))
      .find((block) => block && !block.text.trim().startsWith("#") && block.text.trim().length >= 40)
      ?.text.trim().slice(0, 120);
    clearSelection();
    setLayoutProfile(next);
    try {
      window.localStorage.setItem(LAYOUT_PROFILE_STORAGE_KEY, next);
    } catch {
      // The switch remains usable when persistent browser storage is blocked.
    }
    if (semanticAnchor) goToText(semanticAnchor);
  }, [clearSelection, goToText, layoutProfile, sourceBlocks, visibleContext.sourceBlockIds]);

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

  const handleVisualCapture = useCallback((capture: VisualCapture) => {
    setCaptureMode(false);
    setVisualCapture({
      ...capture,
      region: { ...capture.region, layout_profile: layoutProfile },
    });
  }, [layoutProfile]);

  const handleVisualCaptureAction = useCallback((action: VisualCaptureAction, comment: string) => {
    if (!visualCapture) return;
    if (action === "annotation" || action === "both") {
      addAnnotation(buildVisualAnnotationRecord({
        id: `ann-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        comment,
        capture: visualCapture,
        blocks: sourceBlocks,
      }));
    }
    if (action === "chat" || action === "both") {
      captureForChatRef.current = visualCapture;
      sendMessage(comment, {
        type: "file",
        mediaType: visualCapture.mediaType,
        filename: visualCapture.filename,
        url: visualCapture.dataUrl,
      });
      setRightSidebarTab("ai");
      setIsPanelOpen(true);
      window.setTimeout(() => {
        captureForChatRef.current = null;
      }, 1000);
    }
    setVisualCapture(null);
  }, [addAnnotation, sendMessage, sourceBlocks, visualCapture]);

  const handleThreadMessage = useCallback((annotationId: string, content: string) => {
    annotationThreads.addMessage(annotationId, "human", content);
  }, [annotationThreads]);

  const handleThreadStatusChange = useCallback((annotationId: string, status: "open" | "agent_resolved" | "human_verified" | "needs_review") => {
    annotationThreads.setStatus(annotationId, status);
    if (status === "agent_resolved" && lastRebuildEvidence) {
      annotationThreads.setRebuildEvidence(annotationId, lastRebuildEvidence);
    }
  }, [annotationThreads, lastRebuildEvidence]);

  const handleAskAgentFromThread = useCallback((annotationId: string, content: string) => {
    const annotation = annotations.find((item) => item.id === annotationId);
    if (!annotation) return;
    annotationThreads.addMessage(annotationId, "human", content);
    const crop = annotation.visual_context?.crops[0];
    const dataUrl = crop?.data_url;
    const thread = annotationThreads.threads[annotationId];
    const question = [
      `Original annotation: ${annotation.comment}`,
      thread?.messages.length
        ? `Previous thread messages:\n${thread.messages.map((message) => `${message.author === "agent" ? "Agent" : "You"}: ${message.content}`).join("\\n")}`
        : null,
      `Current follow-up: ${content}`,
      annotation.quote ? `Context text: ${annotation.quote}` : "This is a visual PDF region.",
      annotation.visual_region ? `PDF page ${annotation.visual_region.page}, region x=${annotation.visual_region.x.toFixed(3)}, y=${annotation.visual_region.y.toFixed(3)}, width=${annotation.visual_region.width.toFixed(3)}, height=${annotation.visual_region.height.toFixed(3)}.` : null,
    ].filter(Boolean).join("\\n\\n");
    const visualFile = dataUrl ? {
      type: "file" as const,
      mediaType: crop.mime_type,
      filename: `pdf-review-page-${crop.page}.webp`,
      url: dataUrl,
    } : undefined;
    if (visualFile && dataUrl && annotation.visual_region && crop?.output_size) {
      const encoded = dataUrl.split(",", 2)[1] ?? "";
      captureForChatRef.current = {
        region: annotation.visual_region,
        pageText: annotation.quote,
        dataUrl,
        mediaType: crop.mime_type,
        filename: visualFile.filename,
        width: crop.output_size.width,
        height: crop.output_size.height,
        bytes: Math.ceil((encoded.length * 3) / 4),
      };
    }
    sendMessage(question, visualFile);
    setRightSidebarTab("ai");
    setIsPanelOpen(true);
    window.setTimeout(() => { captureForChatRef.current = null; }, 1000);
  }, [annotationThreads, annotations, sendMessage]);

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
          meta: { ...selection.meta, layout_profile: layoutProfile },
          blocks: sourceBlocks,
        }),
      );
      clearSelection();
    },
    [selection, clearSelection, addAnnotation, sourceBlocks, layoutProfile],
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

  async function runRebuild() {
    setBuildState("running");
    setLastRebuildEvidence(undefined);
    setStatusMessage("Rebuilding…");
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    try {
      const response = await fetch("/__rebuild", { method: "POST" });
      const payload = await response.json() as { status?: string; message?: string; stderr?: string };
      const at = new Date().toISOString();
      if (!response.ok || payload.status === "failed" || payload.status === "cancelled") {
        const message = payload.message || payload.stderr || "PDF rebuild failed.";
        setBuildState("error");
        setStatusMessage(message);
        setLastRebuildEvidence({ status: "error", at, message, pdfPath: "/public/book.pdf" });
        return;
      }
      setBuildState("ok");
      setStatusMessage("Build finished");
      setPdfRevision((revision) => revision + 1);
      setLastRebuildEvidence({ status: "ok", at, message: "PDF rebuild completed successfully.", pdfPath: "/public/book.pdf" });
    } catch (error) {
      const at = new Date().toISOString();
      const message = error instanceof Error ? error.message : "PDF rebuild failed.";
      setBuildState("error");
      setStatusMessage(message);
      setLastRebuildEvidence({ status: "error", at, message, pdfPath: "/public/book.pdf" });
    }
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-screen flex-col bg-background text-foreground">
        <TopBar
          documentTitle="mon-livre.pdf"
          buildState={buildState}
          statusMessage={statusMessage}
          onRebuild={() => { void runRebuild(); }}
          onOptions={() => setIsOptionsOpen(true)}
          isAnnotationPanelOpen={isPanelOpen && rightSidebarTab === "annotation"}
          onAnnotationPanelToggle={handleAnnotationPanelToggle}
          annotationCount={annotations.length}
          isAIChatOpen={isPanelOpen && rightSidebarTab === "ai"}
          onAIChatToggle={handleAIChatToggle}
          isSourceSidebarOpen={isSourceSidebarOpen}
          onToggleSourceSidebar={() => setIsSourceSidebarOpen((v) => !v)}
          isAnnotationMode={annotationMode}
          onAnnotationModeToggle={() => setAnnotationMode((current) => !current)}
        />
        <div className="flex min-h-0 flex-1">
          <SourceSidebar
            isOpen={isSourceSidebarOpen}
            onClose={() => setIsSourceSidebarOpen(false)}
            files={sourceFiles}
            highlightedFiles={visibleSourceFiles}
            onSelectFile={(file) => {
              const page = pageAnchorByFile.get(file);
              if (page) goToPage(page);
              else goToText(firstBlockByFile.get(file));
            }}
          />
          <OverlayScrollArea
            element="main"
            className="bg-grid min-w-0 flex-1 px-5 py-5 md:px-8 md:py-8 lg:px-10 lg:py-10 xl:px-12 xl:py-12"
          >
            <div className="sticky top-0 z-20 flex flex-wrap justify-center gap-2 px-2 pb-3 pt-1">
              <LayoutModeSelector
                value={layoutProfile}
                onChange={handleLayoutProfileChange}
                workAvailable={workLayoutAvailable}
              />
              <CaptureDock
                captureMode={captureMode}
                onCapture={() => setCaptureMode((current) => !current)}
                embedded
              />
            </div>
            {/*
              Plain padding is enough here: PdfViewer now fits the page to
              whatever width it measures itself (ResizeObserver, capped at
              the legacy scale) instead of rendering at a fixed pixel size,
              so there is nothing left that can overflow this padding when a
              side panel narrows the available space — no horizontal scroll
              needed, and both gutters stay visible.
            */}
            <PdfViewer
              src={proposalPdfUrl ?? `${activeLayout.pdfPath}?revision=${assetRevision}`}
              layoutProfile={layoutProfile}
              onVisiblePageChange={setVisiblePage}
              onPageCount={handleBookPageCount}
              scrollToPage={scrollToPage}
              scrollToText={scrollToText}
              sourceNavigationRequest={sourceNavigationRequest}
              selection={selection?.meta}
              selectionPageSizes={selection?.pageSizes}
              annotationSelections={annotations.filter((annotation) => annotation.selection.page_count > 0).map((annotation) => annotation.selection)}
              visualAnnotations={annotations.flatMap((annotation) => (
                annotation.visual_region
                && (annotation.visual_region.layout_profile ?? "book") === layoutProfile
                  ? [{ id: annotation.id, region: annotation.visual_region }]
                  : []
              ))}
              annotations={annotations.filter((annotation) => annotation.quote.trim())}
              captureMode={captureMode}
              annotationMode={annotationMode}
              onVisualCapture={handleVisualCapture}
              onAnnotationGeometryChange={updateAnnotationSelection}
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
                  onSelect={(id) => {
                    setSelectedAnnotationId(id);
                    const annotation = annotations.find((item) => item.id === id);
                    goToPage(annotation?.selection.page_start ?? annotation?.visual_region?.page);
                  }}
                  onDelete={(id) => {
                    removeAnnotation(id);
                    annotationThreads.remove(id);
                    if (selectedAnnotationId === id) setSelectedAnnotationId(null);
                  }}
                  onDeleteAll={() => {
                    clearAnnotations();
                    annotations.forEach((annotation) => annotationThreads.remove(annotation.id));
                    setSelectedAnnotationId(null);
                  }}
                  onEdit={editAnnotation}
                  threads={annotationThreads.threads}
                  onThreadMessage={handleThreadMessage}
                  onAskAgent={handleAskAgentFromThread}
                  onThreadStatusChange={handleThreadStatusChange}
                  rebuildEvidence={lastRebuildEvidence}
                />
                {annotations.length > 0 ? (
                  <div className="flex justify-end gap-2 border-t border-border/50 px-3 py-2">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        void copyExport(annotations, layoutProfile);
                      }}
                    >
                      Copy JSON
                    </Button>
                    <Button variant="outline" size="xs" onClick={() => downloadExport(annotations, layoutProfile)}>
                      Export JSON
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                <ProposalReviewPanel state={proposals} />
                <DocumentAIChatPanel
                  entries={chatEntries}
                  isStreaming={isChatStreaming}
                  contextSummary={chatContextSummary}
                  onAsk={sendMessage}
                  onStop={stop}
                  capabilities={chatCapabilities}
                  settings={chatSettings}
                  onSettingsChange={updateChatSettings}
                  canAsk={proposalCanChat}
                  disabledHint={proposals.selectedProposal
                    ? "Utilisez Regenerate avant de demander une nouvelle variation…"
                    : "Créez une proposition avant de demander une correction…"}
                />
              </div>
            )}
          </SidePanel>
        </div>
      </div>
      {visualCapture ? (
        <VisualCaptureDialog
          capture={visualCapture}
          onAction={handleVisualCaptureAction}
          onClose={() => setVisualCapture(null)}
        />
      ) : null}
      <OptionsDialog
        open={isOptionsOpen}
        onClose={() => setIsOptionsOpen(false)}
        settings={chatSettings}
        onResetChatSettings={() => updateChatSettings({ provider: "pi-coding-agent", model: "", reasoning: "auto" })}
      />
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
