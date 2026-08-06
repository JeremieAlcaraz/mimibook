import { useCallback, useState } from "react";
import { TooltipProvider } from "./components/ui/tooltip";
import { TopBar, type BuildState } from "./components/TopBar";
import { SidePanel } from "./components/SidePanel";
import { SourceSidebar } from "./components/SourceSidebar";
import { PdfViewer } from "./components/PdfViewer";
import { OverlayScrollArea } from "./components/ui/overlay-scroll-area";
import { useSourceMap } from "./hooks/useSourceMap";
import { useVisibleSourceFiles } from "./hooks/useVisibleSourceFiles";
import { orderedFiles } from "./lib/sourceMap";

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
            overflowX="auto"
            className="bg-grid flex min-w-0 flex-1 items-start py-5 md:py-8 lg:py-10 xl:py-12"
          >
            {/*
              Horizontal gutters are flex spacers (grow + a minimum
              flex-basis), not padding on <main>: ordinary padding on a
              scroll container's trailing edge is not included in its
              scrollWidth once a child (the PDF page, fixed width, no zoom
              per T08) overflows it — the padding just gets covered by the
              overflowing content instead of reserving space after it. A
              spacer that can grow (to center the page when there's room)
              but never shrinks below the gutter size keeps a real, always
              reachable-by-scroll gutter on both sides once a side panel
              takes enough width to force horizontal scrolling.
            */}
            <div aria-hidden className="shrink-0 grow basis-5 md:basis-8 lg:basis-10 xl:basis-12" />
            <PdfViewer
              src="/test-fixtures/sample.pdf"
              onVisiblePageChange={setVisiblePage}
              className="shrink-0"
            />
            <div aria-hidden className="shrink-0 grow basis-5 md:basis-8 lg:basis-10 xl:basis-12" />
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
                  Drag the left edge to resize; the width is remembered. Click the edge to close,
                  double-click it to reset the width, or drag well past the minimum to snap it
                  shut.
                </p>
                <p className="text-sm text-muted-foreground">
                  Annotation panel placeholder — the real list (ported from Plannotator's
                  AnnotationPanel.tsx) arrives in T09/T10.
                </p>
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
    </TooltipProvider>
  );
}
