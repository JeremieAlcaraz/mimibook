/**
 * React port of the legacy viewer's session-state machine
 * (`createReviewSessionsController`, `_legacy/review-sessions.js`): load
 * sessions + current inputs, remember the active selection across reloads
 * (localStorage, same key), create/close/resume. The DOM-manipulating
 * controller becomes state a component renders instead, but the request
 * sequencing and remembered-selection fallback order are kept identical.
 */
import { useCallback, useEffect, useState } from "react";
import {
  createReviewCoreClient,
  type ReviewCoreClient,
  type ReviewCurrentInputs,
  type ReviewSession,
} from "../lib/reviewCoreClient";

const STORAGE_KEY = "pdf-review-active-session-id-v1";

export interface UseReviewSessionsResult {
  sessions: ReviewSession[];
  counts: Map<string, number>;
  currentInputs: ReviewCurrentInputs | null;
  activeSessionId: string | null;
  activeSession: ReviewSession | null;
  available: boolean;
  loading: boolean;
  status: { message: string; tone: "" | "ok" | "danger" };
  selectSession: (id: string | null) => void;
  createSession: (title: string) => Promise<void>;
  transition: (action: "close" | "resume") => Promise<void>;
  reload: () => Promise<void>;
}

function readRemembered(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberSelection(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Session selection remains usable when browser storage is unavailable.
  }
}

export function useReviewSessions(pageCount: number, client?: ReviewCoreClient): UseReviewSessionsResult {
  const [reviewClient] = useState(() => client ?? createReviewCoreClient());
  const [sessions, setSessions] = useState<ReviewSession[]>([]);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [currentInputs, setCurrentInputs] = useState<ReviewCurrentInputs | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<UseReviewSessionsResult["status"]>({ message: "", tone: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setStatus({ message: "Chargement des sessions…", tone: "" });
    try {
      const [inputs, loadedSessions] = await Promise.all([
        reviewClient.getInputs(pageCount),
        reviewClient.listSessions(),
      ]);
      const sorted = [...loadedSessions].sort(
        (left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id),
      );
      const annotationLists = await Promise.all(sorted.map((s) => reviewClient.listAnnotations(s.id)));
      const nextCounts = new Map(sorted.map((s, index) => [s.id, annotationLists[index]?.length ?? 0]));

      const remembered = readRemembered();
      setActiveSessionId((previous) => {
        const next = sorted.some((s) => s.id === remembered)
          ? remembered
          : sorted.some((s) => s.id === previous)
            ? previous
            : (sorted.find((s) => s.status === "active")?.id ?? sorted[0]?.id ?? null);
        rememberSelection(next);
        return next;
      });

      setSessions(sorted);
      setCounts(nextCounts);
      setCurrentInputs(inputs);
      setAvailable(true);
      setStatus({
        message: sorted.length ? "Sessions synchronisées." : "Aucune session enregistrée.",
        tone: "ok",
      });
    } catch (err) {
      const status_ = err instanceof Error && "status" in err ? (err as { status?: number }).status : undefined;
      setAvailable(false);
      setSessions([]);
      setCounts(new Map());
      setCurrentInputs(null);
      setActiveSessionId(null);
      setStatus({
        message:
          status_ === 404 || status_ === 503
            ? "Review Core indisponible — vos brouillons locaux sont conservés."
            : "Impossible de charger les sessions de revue.",
        tone: "danger",
      });
    } finally {
      setLoading(false);
    }
  }, [reviewClient, pageCount]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectSession = useCallback((id: string | null) => {
    setActiveSessionId(id);
    rememberSelection(id);
  }, []);

  const createSession = useCallback(
    async (title: string) => {
      const normalized = title.trim();
      if (!normalized) return;
      setLoading(true);
      setStatus({ message: "Création de la session…", tone: "" });
      try {
        const outcome = await reviewClient.createSession(normalized, pageCount);
        setActiveSessionId(outcome.record.id);
        rememberSelection(outcome.record.id);
        await load();
      } catch (err) {
        setStatus({
          message: err instanceof Error ? err.message : "La session n'a pas pu être créée.",
          tone: "danger",
        });
        setLoading(false);
      }
    },
    [reviewClient, pageCount, load],
  );

  const transition = useCallback(
    async (action: "close" | "resume") => {
      if (!activeSessionId) return;
      setLoading(true);
      setStatus({
        message: action === "close" ? "Fermeture de la session…" : "Reprise de la session…",
        tone: "",
      });
      try {
        await reviewClient.transition(activeSessionId, action);
        await load();
      } catch (err) {
        setStatus({
          message: err instanceof Error ? err.message : "La session n'a pas pu être mise à jour.",
          tone: "danger",
        });
        setLoading(false);
      }
    },
    [reviewClient, activeSessionId, load],
  );

  return {
    sessions,
    counts,
    currentInputs,
    activeSessionId,
    activeSession: sessions.find((s) => s.id === activeSessionId) ?? null,
    available,
    loading,
    status,
    selectSession,
    createSession,
    transition,
    reload: load,
  };
}
