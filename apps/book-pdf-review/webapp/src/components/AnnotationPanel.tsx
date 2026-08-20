/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/AnnotationPanel.tsx (the list + `AnnotationCard`
 * only — the header/aside shell is `SidePanel`, already ported in T06/T07),
 * licensed MIT OR Apache-2.0. See ../../NOTICE.md.
 *
 * Simplified from the source, documented rather than silently dropped:
 * - PDF Review's schema v2 has no annotation `type` (deletion/comment/
 *   global-comment) — every annotation is a quote + comment, so the card
 *   always shows the "Comment" type word instead of switching on `type`.
 * - No author/multi-user (`isMe`), no host footer slot, no
 *   code/editor-annotation timelines, no direct-edits cards —
 *   none of those exist in PDF Review's simpler, local-only review model.
 *   All are real Plannotator features; skipped here because there is
 *   nothing on the PDF Review side for them to represent.
 * - Edit/delete affordances, hover-reveal, keyboard shortcuts
 *   (Cmd/Ctrl+Enter save, Escape cancel), and the empty state are ported
 *   verbatim.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { OverlayScrollArea } from "./ui/overlay-scroll-area";
import { cn } from "../lib/utils";
import type { AnnotationRecord } from "../lib/exportSchemaV2";
import { AnnotationThread } from "./AnnotationThread";
import type { AnnotationThread as AnnotationThreadRecord, AnnotationWorkflowStatus, RebuildEvidence } from "../lib/annotationThreads";

const PencilIcon = () => (
  <svg className="size-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
    />
  </svg>
);

const TrashIcon = () => (
  <svg className="size-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
    />
  </svg>
);

function formatTimestamp(iso: string): string {
  const ts = new Date(iso).getTime();
  const diff = Date.now() - ts;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (hours < 24) return `${hours}h`;
  if (days < 7) return `${days}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

interface AnnotationCardProps {
  annotation: AnnotationRecord;
  isSelected: boolean;
  onSelect: () => void;
  onDelete: () => void;
  onEdit: (comment: string) => void;
  thread?: AnnotationThreadRecord;
  onThreadMessage?: (content: string) => void;
  onAskAgent?: (content: string) => void;
  onThreadStatusChange?: (status: AnnotationWorkflowStatus) => void;
  rebuildEvidence?: RebuildEvidence;
}

function AnnotationCard({ annotation, isSelected, onSelect, onDelete, onEdit, thread, onThreadMessage, onAskAgent, onThreadStatusChange, rebuildEvidence }: AnnotationCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(annotation.comment);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isEditing) {
      textareaRef.current?.focus();
      textareaRef.current?.select();
    }
  }, [isEditing]);

  useEffect(() => {
    if (!isEditing) setEditText(annotation.comment);
  }, [annotation.comment, isEditing]);

  const handleStartEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditText(annotation.comment);
    setIsEditing(true);
  };

  const handleSaveEdit = () => {
    onEdit(editText);
    setIsEditing(false);
  };

  const handleCancelEdit = () => {
    setEditText(annotation.comment);
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSaveEdit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleCancelEdit();
    }
  };

  return (
    <div
      data-annotation-id={annotation.id}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "group w-full cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        isSelected ? "bg-surface-1 ring-1 ring-border/50" : "hover:bg-surface-1/50",
      )}
    >
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="text-[11px] font-medium text-annotation-comment">Comment</span>
        <span className="truncate text-[10px] text-muted-foreground/50">
          {formatTimestamp(annotation.created_at)}
        </span>
        <div className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          {!isEditing && (
            <button
              type="button"
              onClick={handleStartEdit}
              title="Edit annotation"
              className="relative rounded-md p-1.5 text-muted-foreground transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
            >
              <PencilIcon />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            title="Delete annotation"
            className="relative rounded-md p-1.5 text-muted-foreground transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:text-destructive"
          >
            <TrashIcon />
          </button>
        </div>
      </div>

      {annotation.visual_context?.crops[0]?.data_url ? (
        <img
          src={annotation.visual_context.crops[0].data_url}
          alt={`Captured region from page ${annotation.visual_context.crops[0].page}`}
          className="mb-2 max-h-28 w-full rounded-md border border-border/60 object-contain"
        />
      ) : null}
      <p className="mb-1.5 line-clamp-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-muted-foreground/80">
        {annotation.quote ? `"${annotation.quote}"` : "Visual region annotation"}
      </p>

      {isEditing ? (
        <div onClick={(e) => e.stopPropagation()}>
          <textarea
            ref={textareaRef}
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Add your comment..."
            aria-label="Annotation comment"
            className="w-full resize-none rounded-lg border border-border/50 bg-card px-2.5 py-2 text-base leading-relaxed text-foreground outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-primary/40 focus:ring-1 focus:ring-primary/20"
            style={{ fieldSizing: "content", minHeight: 44 } as React.CSSProperties}
          />
          <div className="mt-1.5 flex justify-end gap-1.5">
            <Button variant="ghost" size="xxs" onClick={handleCancelEdit}>
              Cancel
            </Button>
            <Button size="xxs" disabled={!editText.trim()} onClick={handleSaveEdit}>
              Save
            </Button>
          </div>
        </div>
      ) : (
        annotation.comment && (
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">
            {annotation.comment}
          </p>
        )
      )}
      {thread && onThreadMessage && onAskAgent && onThreadStatusChange ? (
        <AnnotationThread
          thread={thread}
          onAddMessage={onThreadMessage}
          onAskAgent={onAskAgent}
          onStatusChange={onThreadStatusChange}
          rebuildEvidence={rebuildEvidence}
        />
      ) : null}
    </div>
  );
}

export interface AnnotationPanelProps {
  annotations: AnnotationRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onDeleteAll?: () => void;
  onEdit: (id: string, comment: string) => void;
  threads?: Record<string, AnnotationThreadRecord>;
  onThreadMessage?: (annotationId: string, content: string) => void;
  onAskAgent?: (annotationId: string, content: string) => void;
  onThreadStatusChange?: (annotationId: string, status: AnnotationWorkflowStatus) => void;
  rebuildEvidence?: RebuildEvidence;
}

export function AnnotationPanel({ annotations, selectedId, onSelect, onDelete, onDeleteAll, onEdit, threads = {}, onThreadMessage, onAskAgent, onThreadStatusChange, rebuildEvidence }: AnnotationPanelProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [isConfirmingDeleteAll, setIsConfirmingDeleteAll] = useState(false);

  useEffect(() => {
    if (!selectedId || !listRef.current) return;
    const card = listRef.current.querySelector(`[data-annotation-id="${selectedId}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [selectedId]);

  return (
    <OverlayScrollArea className="min-h-0 flex-1">
      <div ref={listRef} className="flex flex-col gap-1.5 p-2">
        {annotations.length > 0 ? (
          <div className="border-b border-border/50 px-1 pb-2">
            {isConfirmingDeleteAll ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5" role="alertdialog" aria-label="Clear all annotations confirmation">
                <p className="text-xs font-medium text-foreground">Clear all annotations?</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">This removes all local annotations and cannot be undone.</p>
                <div className="mt-2 flex justify-end gap-1.5">
                  <Button variant="ghost" size="xxs" onClick={() => setIsConfirmingDeleteAll(false)}>Cancel</Button>
                  <Button variant="destructive" size="xxs" onClick={() => { onDeleteAll?.(); setIsConfirmingDeleteAll(false); }}>Clear all</Button>
                </div>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="xxs"
                className="w-full justify-center text-muted-foreground hover:text-destructive"
                onClick={() => setIsConfirmingDeleteAll(true)}
              >
                <TrashIcon />
                Clear all annotations
              </Button>
            )}
          </div>
        ) : null}
        {annotations.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-16 text-center">
            <p className="text-xs text-muted-foreground/60">No annotations yet</p>
            <p className="mt-1 text-[11px] text-muted-foreground/40">Select text to annotate</p>
          </div>
        ) : (
          [...annotations]
            .sort((a, b) => a.created_at.localeCompare(b.created_at))
            .map((annotation) => (
              <AnnotationCard
                key={annotation.id}
                annotation={annotation}
                isSelected={selectedId === annotation.id}
                onSelect={() => onSelect(annotation.id)}
                onDelete={() => onDelete(annotation.id)}
                onEdit={(comment) => onEdit(annotation.id, comment)}
                thread={threads[annotation.id] ?? { annotationId: annotation.id, status: "open", messages: [] }}
                onThreadMessage={onThreadMessage ? (content) => onThreadMessage(annotation.id, content) : undefined}
                onAskAgent={onAskAgent ? (content) => onAskAgent(annotation.id, content) : undefined}
                onThreadStatusChange={onThreadStatusChange ? (status) => onThreadStatusChange(annotation.id, status) : undefined}
                rebuildEvidence={rebuildEvidence}
              />
            ))
        )}
      </div>
    </OverlayScrollArea>
  );
}
