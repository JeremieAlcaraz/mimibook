/**
 * Review session card — pinned above the Annotation list, ported from the
 * legacy viewer's `<section id="reviewSessionControls">`
 * (`_legacy/index.html`, driven by `_legacy/review-sessions.js`). No
 * Plannotator source: Plannotator has no concept of a review session
 * anchored to a PDF/source-map/Git commit, so this is entirely PDF
 * Review's own feature, built on the primitives already ported (T04) and
 * styled to match the Annotation panel it sits above (T10).
 */
import { useState } from "react";
import { Button } from "./ui/button";
import { reviewSessionStaleReasons } from "../lib/reviewCoreClient";
import type { UseReviewSessionsResult } from "../hooks/useReviewSessions";

function shortHash(value: string): string {
  return value.length >= 8 ? value.slice(0, 8) : "inconnu";
}

const STATUS_LABEL: Record<string, string> = {
  active: "active",
  closed: "fermée",
  archived: "archivée",
};

export function ReviewSessionControls({
  sessions,
  counts,
  currentInputs,
  activeSession,
  available,
  loading,
  status,
  selectSession,
  createSession,
  transition,
}: UseReviewSessionsResult) {
  const [isCreating, setIsCreating] = useState(false);
  const [title, setTitle] = useState("");

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    void createSession(title).then(() => {
      setTitle("");
      setIsCreating(false);
    });
  };

  const staleReasons = reviewSessionStaleReasons(activeSession, currentInputs);

  return (
    <div className="space-y-2 border-b border-border/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <select
          aria-label="Review session"
          value={activeSessionId(activeSession)}
          onChange={(e) => selectSession(e.target.value || null)}
          disabled={loading || !available || sessions.length === 0}
          className="min-w-0 flex-1 rounded-md border border-border/50 bg-card px-2 py-1 text-xs text-foreground disabled:opacity-50"
        >
          {sessions.length === 0 ? (
            <option value="">Aucune session</option>
          ) : (
            sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title} · {STATUS_LABEL[session.status] ?? session.status} ·{" "}
                {counts.get(session.id) ?? 0} annotation(s)
              </option>
            ))
          )}
        </select>
        <Button
          type="button"
          variant="outline"
          size="xxs"
          disabled={loading || !available}
          onClick={() => setIsCreating((v) => !v)}
        >
          + Session
        </Button>
      </div>

      {isCreating ? (
        <form onSubmit={handleCreate} className="flex items-center gap-1.5">
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Session title"
            disabled={loading}
            className="min-w-0 flex-1 rounded-md border border-border/50 bg-card px-2 py-1 text-xs text-foreground outline-none focus:border-primary/40 focus:ring-1 focus:ring-primary/20"
          />
          <Button type="button" variant="ghost" size="xxs" onClick={() => setIsCreating(false)}>
            Cancel
          </Button>
          <Button type="submit" size="xxs" disabled={!title.trim() || loading}>
            Create
          </Button>
        </form>
      ) : null}

      {activeSession ? (
        <div className="space-y-1">
          <p className="text-[11px] text-muted-foreground">
            {[
              `${STATUS_LABEL[activeSession.status] ?? activeSession.status} · ${counts.get(activeSession.id) ?? 0} annotation(s)`,
              `PDF ${shortHash(activeSession.pdf.sha256)} · ${activeSession.pdf.pageCount} pages`,
              `source map v${activeSession.source.sourceMapVersion} ${shortHash(activeSession.source.sourceMapSha256)}`,
              `commit ${shortHash(activeSession.source.gitCommit)}`,
            ].join(" · ")}
          </p>
          {staleReasons.length > 0 ? (
            <p className="text-[11px] text-warning">{staleReasons.join(" ")}</p>
          ) : null}
          {activeSession.status !== "archived" ? (
            <Button
              type="button"
              variant="outline"
              size="xxs"
              disabled={loading || !available}
              onClick={() => void transition(activeSession.status === "closed" ? "resume" : "close")}
            >
              {activeSession.status === "closed" ? "Reprendre" : "Fermer"}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {available
            ? "Créez une session pour rattacher la revue au PDF et aux sources courantes."
            : "Le Review Core est indisponible. Annotation et Chat restent utilisables."}
        </p>
      )}

      {status.message ? (
        <p
          role="status"
          className={
            status.tone === "danger"
              ? "text-[11px] text-destructive"
              : status.tone === "ok"
                ? "text-[11px] text-success"
                : "text-[11px] text-muted-foreground"
          }
        >
          {status.message}
        </p>
      ) : null}
    </div>
  );
}

function activeSessionId(session: UseReviewSessionsResult["activeSession"]): string {
  return session?.id ?? "";
}
