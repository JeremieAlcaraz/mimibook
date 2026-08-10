import { useState } from "react";
import type { VisualCapture } from "../lib/visualCapture";
import { Button } from "./ui/button";

export type VisualCaptureAction = "annotation" | "chat" | "both";

export interface VisualCaptureDialogProps {
  capture: VisualCapture;
  onAction: (action: VisualCaptureAction, comment: string) => void;
  onClose: () => void;
}

export function VisualCaptureDialog({ capture, onAction, onClose }: VisualCaptureDialogProps) {
  const [comment, setComment] = useState("");
  const label = `Page ${capture.region.page} · ${(capture.region.width * 100).toFixed(0)}% × ${(capture.region.height * 100).toFixed(0)}%`;
  const submit = (action: VisualCaptureAction) => onAction(action, comment.trim() || "Review this captured PDF region.");

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/35 p-4" role="dialog" aria-label="Captured PDF region">
      <div className="w-full max-w-md rounded-xl border border-border bg-popover p-4 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Captured PDF region</h2>
            <p className="mt-1 text-xs text-muted-foreground">{label}</p>
          </div>
          <button type="button" onClick={onClose} className="text-xs text-muted-foreground hover:text-foreground" aria-label="Close capture dialog">Close</button>
        </div>
        <img src={capture.dataUrl} alt={`Captured region from page ${capture.region.page}`} className="mb-3 max-h-72 w-full rounded-lg border border-border/60 object-contain" />
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="What should the reviewer or agent look at?"
          aria-label="Capture comment"
          className="mb-3 min-h-20 w-full resize-y rounded-lg border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:border-primary/50"
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="xs" onClick={onClose}>Cancel</Button>
          <Button variant="outline" size="xs" onClick={() => submit("annotation")}>Add annotation</Button>
          <Button variant="outline" size="xs" onClick={() => submit("chat")}>Send to chat</Button>
          <Button size="xs" onClick={() => submit("both")}>Both</Button>
        </div>
      </div>
    </div>
  );
}
