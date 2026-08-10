import { useState } from "react";
import { Button } from "./ui/button";
import type { AnnotationThread as AnnotationThreadRecord, AnnotationWorkflowStatus } from "../lib/annotationThreads";

const STATUS_LABELS: Record<AnnotationWorkflowStatus, string> = {
  open: "À traiter",
  agent_replied: "Réponse reçue",
  human_verified: "Vérifié",
};

export interface AnnotationThreadProps {
  thread: AnnotationThreadRecord;
  onAddMessage: (content: string) => void;
  onAskAgent: (content: string) => void;
  onStatusChange: (status: AnnotationWorkflowStatus) => void;
}

export function AnnotationThread({ thread, onAddMessage, onAskAgent, onStatusChange }: AnnotationThreadProps) {
  const [open, setOpen] = useState(thread.messages.length > 0);
  const [draft, setDraft] = useState("");
  const submit = (askAgent: boolean) => {
    const text = draft.trim();
    if (!text) return;
    (askAgent ? onAskAgent : onAddMessage)(text);
    setDraft("");
  };

  return (
    <div className="mt-2 rounded-lg border border-border/50 bg-muted/20 p-2" onClick={(event) => event.stopPropagation()}>
      <div className="flex items-center gap-2">
        <button type="button" className="text-[11px] font-medium text-muted-foreground hover:text-foreground" onClick={() => setOpen((value) => !value)}>
          {open ? "Hide thread" : `Thread${thread.messages.length ? ` · ${thread.messages.length}` : ""}`}
        </button>
        <select
          aria-label="Annotation status"
          value={thread.status}
          onChange={(event) => onStatusChange(event.target.value as AnnotationWorkflowStatus)}
          className="ml-auto rounded border border-border/60 bg-background px-1.5 py-1 text-[10px] text-muted-foreground"
        >
          {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {open ? (
        <>
          {thread.messages.length ? (
            <div className="mt-2 space-y-1.5">
              {thread.messages.map((message) => (
                <div key={message.id} className="rounded-md bg-background/70 px-2 py-1.5 text-[11px]">
                  <span className="mr-1 font-medium text-muted-foreground">{message.author === "agent" ? "Agent" : "Vous"} :</span>
                  <span className="whitespace-pre-wrap text-foreground/85">{message.content}</span>
                </div>
              ))}
            </div>
          ) : <p className="mt-2 text-[10px] text-muted-foreground">Aucune note dans ce thread.</p>}
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ajouter une précision…"
            aria-label="Thread message"
            className="mt-2 min-h-14 w-full resize-y rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/50"
          />
          <div className="mt-1.5 flex justify-end gap-1.5">
            <Button variant="ghost" size="xxs" disabled={!draft.trim()} onClick={() => submit(false)}>Note</Button>
            <Button size="xxs" disabled={!draft.trim()} onClick={() => submit(true)}>Ask agent</Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
