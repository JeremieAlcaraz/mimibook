/**
 * Left sidebar listing the markdown source files that make up the reviewed
 * PDF (T18) — no Plannotator source to port (Plannotator has no notion of
 * "the markdown this document was generated from"), but the same resizable
 * shell pattern as the right `SidePanel` (T06) is reused, mirrored to the
 * left, for a consistent chrome.
 *
 * The list comes from `source-map.json` (already produced by
 * `scripts/build_blocks.py` and already consumed by the legacy viewer to
 * resolve selections back to source). File(s) matching the currently
 * visible PDF page are highlighted live, via `useVisibleSourceFiles`.
 */
import { OverlayScrollArea } from "./ui/overlay-scroll-area";
import { ResizeHandle } from "./ui/resize-handle";
import { useResizablePanel } from "../hooks/useResizablePanel";
import { cn } from "../lib/utils";

export const SOURCE_SIDEBAR_STORAGE_KEY = "pdf-review-source-sidebar-width";
export const SOURCE_SIDEBAR_DEFAULT_WIDTH = 260;
export const SOURCE_SIDEBAR_MIN_WIDTH = 200;
export const SOURCE_SIDEBAR_MAX_WIDTH = 480;

function fileLabel(path: string): string {
  return path.split("/").pop() ?? path;
}

export interface SourceSidebarProps {
  isOpen: boolean;
  onClose?: (() => void) | undefined;
  files: string[];
  highlightedFiles: string[];
  onSelectFile?: ((file: string) => void) | undefined;
  label?: string;
  className?: string;
}

export function SourceSidebar({
  isOpen,
  onClose,
  files,
  highlightedFiles,
  onSelectFile,
  label = "Source files",
  className,
}: SourceSidebarProps) {
  const { width, handleProps } = useResizablePanel({
    storageKey: SOURCE_SIDEBAR_STORAGE_KEY,
    defaultWidth: SOURCE_SIDEBAR_DEFAULT_WIDTH,
    minWidth: SOURCE_SIDEBAR_MIN_WIDTH,
    maxWidth: SOURCE_SIDEBAR_MAX_WIDTH,
    side: "left",
    onClick: onClose,
    onSnapClose: onClose,
  });

  if (!isOpen) return null;

  return (
    <>
      <aside
        data-source-sidebar="true"
        data-plan-sidebar="left"
        aria-label={label}
        className={cn(
          "flex flex-shrink-0 flex-col border-r border-border/50 bg-card",
          className,
        )}
        style={{ width }}
      >
        <div className="flex h-10 items-center border-b border-border/50 px-3 text-xs font-medium text-foreground">
          Source files
        </div>
        <OverlayScrollArea className="flex-1">
          <ul className="p-2">
            {files.map((file) => {
              const isHighlighted = highlightedFiles.includes(file);
              return (
                <li key={file}>
                  <button
                    type="button"
                    onClick={() => onSelectFile?.(file)}
                    title={file}
                    className={cn(
                      "block w-full truncate rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                      isHighlighted
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {fileLabel(file)}
                  </button>
                </li>
              );
            })}
          </ul>
        </OverlayScrollArea>
      </aside>
      <ResizeHandle
        {...handleProps}
        className="z-[55]"
        side="left"
        hideHoverTrack
        glow
        tooltip="Click to close · Drag to resize"
        onCollapse={onClose}
        collapseLabel="Close source files"
      />
    </>
  );
}
