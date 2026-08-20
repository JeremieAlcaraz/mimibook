import { Camera, Crosshair } from "lucide-react";
import { cn } from "../lib/utils";

export interface CaptureDockProps {
  captureMode: boolean;
  onCapture: () => void;
  embedded?: boolean;
}

export function CaptureDock({ captureMode, onCapture, embedded = false }: CaptureDockProps) {
  return (
    <div className={cn("flex justify-center", !embedded && "sticky top-0 z-20 px-2 pb-3 pt-1")}>
      <div className="flex items-center gap-1 rounded-2xl border border-border/70 bg-card/90 p-1.5 shadow-xl backdrop-blur-xl">
        <button
          type="button"
          onClick={onCapture}
          className={cn(
            "flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
            captureMode
              ? "bg-primary text-primary-foreground"
              : "bg-muted/70 text-foreground hover:bg-muted",
          )}
          title={captureMode ? "Cancel visual capture" : "Capture a PDF region"}
          aria-label={captureMode ? "Cancel visual capture" : "Capture a PDF region"}
          aria-pressed={captureMode}
        >
          {captureMode ? <Crosshair className="size-4" /> : <Camera className="size-4" />}
          <span className="hidden sm:inline">{captureMode ? "Select region" : "Capture"}</span>
        </button>
        <span className="hidden px-2 text-xs text-muted-foreground 2xl:inline">Draw a region to annotate or ask the agent</span>
      </div>
    </div>
  );
}
