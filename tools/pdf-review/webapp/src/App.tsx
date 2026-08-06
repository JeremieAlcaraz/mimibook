import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTheme } from "./theme/ThemeProvider";
import { Button, buttonVariants } from "./components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Tooltip, TooltipProvider } from "./components/ui/tooltip";
import {
  OverlayScrollArea,
  type OverlayScrollAreaHandle,
} from "./components/ui/overlay-scroll-area";
import { SparklesIcon } from "./components/ui/sparkles-icon";
import { TopBar, type BuildState } from "./components/TopBar";
import { SidePanel } from "./components/SidePanel";
import { SourceSidebar } from "./components/SourceSidebar";
import { PdfViewer } from "./components/PdfViewer";
import { useSourceMap } from "./hooks/useSourceMap";
import { useVisibleSourceFiles } from "./hooks/useVisibleSourceFiles";
import { orderedFiles } from "./lib/sourceMap";

type RightSidebarTab = "annotation" | "ai";

/**
 * Component gallery for the isolated PDF Review webapp workspace (epic #87).
 *
 * Not the real viewer yet: it renders every primitive ported from Plannotator
 * (T04) against the adapted theme tokens (T03), so the port can be compared
 * side-by-side with Plannotator before the chrome and panels are assembled
 * (T05-T13).
 */

const BUTTON_VARIANTS = [
  "default",
  "outline",
  "ghost",
  "secondary",
  "success",
  "destructive",
  "link",
] as const;

const BUTTON_SIZES = ["xxs", "xs", "sm", "default", "lg"] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function App() {
  const { mode, setMode, resolvedMode } = useTheme();
  const scrollAreaRef = useRef<OverlayScrollAreaHandle>(null);
  const [scrollReport, setScrollReport] = useState("not measured yet");
  const [buildState, setBuildState] = useState<BuildState>("idle");
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>("annotation");
  const [pdfStatus, setPdfStatus] = useState("not loaded yet");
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

  // Stand-in for the real POST /__rebuild call, which lands with the PDF
  // viewport (T08+). It exists so the top bar's running/ok states are
  // visible while the chrome is being built.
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
          <OverlayScrollArea element="main" className="bg-grid flex-1 p-8">
          <div className="mx-auto max-w-3xl space-y-8">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              PDF Review — UI primitives
            </p>
            <h1 className="text-2xl font-semibold">Ported from Plannotator</h1>
            <p className="text-sm text-muted-foreground">
              Button, Tabs, Tooltip, OverlayScrollArea and the Ask AI sparkle, rendered against the
              adapted theme tokens ({resolvedMode} mode). The real chrome, side panel, and
              Annotation/Chat tabs land in later issues of epic #87.
            </p>
          </div>

          <Section title="Theme mode">
            <div className="flex flex-wrap gap-2">
              {(["dark", "light", "system"] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={mode === m ? "default" : "outline"}
                  onClick={() => setMode(m)}
                >
                  {m}
                </Button>
              ))}
            </div>
          </Section>

          <Section title="Button — variants">
            <div className="flex flex-wrap items-center gap-2">
              {BUTTON_VARIANTS.map((variant) => (
                <Button key={variant} variant={variant}>
                  {variant}
                </Button>
              ))}
            </div>
          </Section>

          <Section title="Button — sizes, icons, states">
            <div className="flex flex-wrap items-center gap-2">
              {BUTTON_SIZES.map((size) => (
                <Button key={size} size={size} variant="outline">
                  {size}
                </Button>
              ))}
              <Button size="icon" variant="ghost" aria-label="Ask AI (icon only)">
                <SparklesIcon className="size-4" />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button iconLeft={<SparklesIcon className="size-3.5" animated />}>Ask AI</Button>
              <Button variant="outline" iconRight={<SparklesIcon className="size-3.5" />}>
                Icon right
              </Button>
              <Button disabled>Disabled</Button>
              <a href="#gallery" className={buttonVariants({ variant: "link" })}>
                Link styling
              </a>
            </div>
          </Section>

          <Section title="Tooltip">
            <div className="flex flex-wrap items-center gap-2">
              <Tooltip content="Rebuild the PDF from source">
                <Button variant="outline" size="sm">
                  Hover me
                </Button>
              </Tooltip>
              <Tooltip content="Appears below the trigger" side="bottom">
                <Button variant="outline" size="sm">
                  Bottom
                </Button>
              </Tooltip>
              <Tooltip
                wide
                content="A longer explanation that wraps onto several lines instead of stretching the popup across the viewport."
              >
                <Button variant="outline" size="sm">
                  Wide
                </Button>
              </Tooltip>
            </div>
          </Section>

          <Section title="Tabs">
            <Tabs defaultValue="annotation" className="rounded-lg border border-border bg-card p-2">
              <TabsList className="gap-1 border-b border-border pb-2">
                <TabsTrigger value="annotation">Annotation</TabsTrigger>
                <TabsTrigger value="chat" className="gap-1.5">
                  <SparklesIcon className="size-3.5" />
                  Chat
                </TabsTrigger>
              </TabsList>
              <TabsContent value="annotation" className="p-3 text-sm text-muted-foreground">
                Annotation panel placeholder — the real list arrives in T09.
              </TabsContent>
              <TabsContent value="chat" className="p-3 text-sm text-muted-foreground">
                Chat panel placeholder — the real conversation arrives in T12.
              </TabsContent>
            </Tabs>
          </Section>

          <Section title="PdfViewer">
            <p className="text-xs text-muted-foreground">
              Continuous, scrollable pages migrated from the legacy viewer's own pdf.js setup —
              fixed 1.35 scale, no zoom control, same as the source. Fixture PDF, since the
              real book.pdf comes from the backend in T14.{" "}
              {visiblePage ? `Most visible: page ${visiblePage}.` : null}
            </p>
            {/*
              No border/fill box around the viewer: the grid (T17, applied to
              the <main> region) is the page's own background, same as
              Plannotator — the PDF page itself provides the only visible
              edge, via .page-wrap's white background + shadow.
            */}
            <PdfViewer
              src="/test-fixtures/sample.pdf"
              onStatus={setPdfStatus}
              onVisiblePageChange={setVisiblePage}
              className="h-96"
            />
            <p className="text-xs text-muted-foreground">{pdfStatus}</p>
          </Section>

          <Section title="OverlayScrollArea">
            <OverlayScrollArea
              ref={scrollAreaRef}
              className="h-32 rounded-lg border border-border bg-card p-3 text-sm"
            >
              {Array.from({ length: 12 }, (_, i) => (
                <p key={i} className="py-1 text-muted-foreground">
                  Scrollable line {i + 1} — native, themed scrollbars.
                </p>
              ))}
            </OverlayScrollArea>
            <div className="flex items-center gap-3">
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  const viewport = scrollAreaRef.current?.getViewport();
                  setScrollReport(
                    viewport
                      ? `scrollHeight ${viewport.scrollHeight}px, clientHeight ${viewport.clientHeight}px`
                      : "no viewport",
                  );
                }}
              >
                Measure via ref
              </Button>
              <span className="text-xs text-muted-foreground">{scrollReport}</span>
            </div>
          </Section>

          <Section title="SparklesIcon">
            <div className="flex items-center gap-4 text-primary">
              <SparklesIcon className="size-4" />
              <SparklesIcon className="size-6" animated />
              <SparklesIcon className="size-8 text-accent" />
            </div>
          </Section>
        </div>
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
