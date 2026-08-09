/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/CommentPopover.tsx ("popover" mode only),
 * licensed MIT OR Apache-2.0. See ../../NOTICE.md.
 *
 * The floating comment composer that appears near a text selection —
 * Plannotator's real annotation-creation UI, not the legacy PDF Review
 * viewer's sidebar form (which just used a plain "Use selected text"
 * button + textarea). Per reviewer request: same UI as Plannotator, PDF
 * Review's own logic underneath (schema v2 selection metadata instead of
 * Plannotator's block-diff model).
 *
 * Trimmed from the source:
 * - No "dialog" expand mode, no drag-to-move, no offscreen "jump back"
 *   indicator, no image attachments — all real Plannotator features,
 *   deferred rather than dropped (no PDF Review need identified yet).
 * - Position tracks the anchor on scroll/resize exactly like the source's
 *   `computePosition`, but doesn't persist drafts across unmount
 *   (`draftStore`) since there's no save/list surface to resume into
 *   beyond `AnnotationPanel` (T10) already covering that need.
 *
 * Ask AI (T12, deferred from T09): same textarea doubles as a question
 * box, exactly like the source — `canAskAI` only requires typed text, no
 * fallback to `contextText`, matching `CommentPopover.tsx`'s own
 * `handleAskAI`. Clicking it sends the question through the same chat
 * client feeding the Chat tab and switches to it (`App.tsx`), instead of
 * saving a comment.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SparklesIcon } from "./ui/sparkles-icon";

const MAX_POPOVER_WIDTH = 384;
const GAP = 8;

export interface AnnotationDraftFormProps {
  /** Selection this draft is anchored to; re-measured on scroll/resize. */
  anchorRect: DOMRect;
  /** Truncated in the header, same 50-char cutoff as the source. */
  contextText: string;
  onSubmit: (comment: string) => void;
  /** When provided, shows an "Ask AI" action that sends the typed text as a chat question instead of saving it. */
  onAskAI?: ((question: string) => void) | undefined;
  onClose: () => void;
}

interface Position {
  top: number;
  left: number;
  flipAbove: boolean;
  width: number;
}

function computePosition(anchorRect: DOMRect): Position {
  const spaceBelow = window.innerHeight - anchorRect.bottom;
  const flipAbove = spaceBelow < 280;
  const width = Math.min(MAX_POPOVER_WIDTH, window.innerWidth - 32);

  const top = flipAbove ? anchorRect.top - GAP : anchorRect.bottom + GAP;

  let left = anchorRect.left + anchorRect.width / 2 - width / 2;
  left = Math.max(16, Math.min(left, window.innerWidth - width - 16));

  return { top, left, flipAbove, width };
}

const SUBMIT_HINT = /Mac/.test(navigator.userAgent) ? "⌘↵" : "Ctrl+Enter";

const CloseIcon = () => (
  <svg className="size-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
  </svg>
);

export function AnnotationDraftForm({
  anchorRect,
  contextText,
  onSubmit,
  onAskAI,
  onClose,
}: AnnotationDraftFormProps) {
  const [text, setText] = useState("");
  const [position, setPosition] = useState<Position | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const hasUnsavedContent = text.trim().length > 0;
  const hasUnsavedContentRef = useRef(hasUnsavedContent);
  hasUnsavedContentRef.current = hasUnsavedContent;

  useEffect(() => {
    const update = () => setPosition(computePosition(anchorRect));
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [anchorRect]);

  // Focuses the textarea once `position` has been measured and it actually
  // mounts — a ref callback rather than a mount effect, same reasoning as
  // the source: an effect keyed on mount alone can race the first render
  // that has no `position` yet.
  const focusOnMountRef = useCallback((el: HTMLTextAreaElement | null) => {
    textareaRef.current = el;
    if (!el) return;
    window.setTimeout(() => {
      if (!el.isConnected) return;
      el.focus();
    }, 0);
  }, []);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (hasUnsavedContentRef.current) return;
      onClose();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [onClose]);

  const handleSubmit = useCallback(() => {
    if (!hasUnsavedContent) return;
    onSubmit(text.trim());
  }, [hasUnsavedContent, onSubmit, text]);

  const canAskAI = !!onAskAI && text.trim().length > 0;
  const handleAskAI = useCallback(() => {
    const question = text.trim();
    if (!question || !onAskAI) return;
    onAskAI(question);
    onClose();
  }, [text, onAskAI, onClose]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const headerLabel = contextText
    ? `"${contextText.length > 50 ? `${contextText.slice(0, 50)}...` : contextText}"`
    : "Comment";

  if (!position) return null;

  return createPortal(
    <div
      ref={popoverRef}
      data-annotation-draft-form="true"
      role="dialog"
      aria-label="New annotation"
      className="fixed z-[100] flex flex-col rounded-xl border border-border bg-popover shadow-2xl"
      style={{
        top: position.top,
        left: position.left,
        width: position.width,
        ...(position.flipAbove ? { transform: "translateY(-100%)" } : {}),
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-border/50 px-3 py-2">
        <span className="truncate text-xs text-muted-foreground" style={{ maxWidth: 260 }}>
          {headerLabel}
        </span>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="px-3 py-2">
        <textarea
          ref={focusOnMountRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Add a comment..."
          className="max-h-64 min-h-[4.5rem] w-full resize-none bg-transparent px-1 py-0.5 text-sm placeholder:text-muted-foreground focus:outline-none"
        />
      </div>

      <div className="flex flex-row-reverse items-center justify-between border-t border-border/50 px-3 py-2">
        <div className="flex flex-row-reverse items-center gap-3">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!hasUnsavedContent}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save
          </button>
          <span className="text-[10px] text-muted-foreground">{SUBMIT_HINT}</span>
          {onAskAI ? (
            <button
              type="button"
              onClick={handleAskAI}
              disabled={!canAskAI}
              title={canAskAI ? "Ask AI this question" : "Type a question to ask AI"}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SparklesIcon className="size-3" />
              Ask AI
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
