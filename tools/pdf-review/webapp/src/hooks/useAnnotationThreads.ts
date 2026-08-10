import { useCallback, useState } from "react";
import {
  readAnnotationThreads,
  writeAnnotationThreads,
  type AnnotationMessageAuthor,
  type AnnotationThread,
  type AnnotationWorkflowStatus,
} from "../lib/annotationThreads";

function ensureThread(annotationId: string, threads: Record<string, AnnotationThread>): AnnotationThread {
  return threads[annotationId] ?? { annotationId, status: "open", messages: [] };
}

export function useAnnotationThreads() {
  const [threads, setThreads] = useState<Record<string, AnnotationThread>>(readAnnotationThreads);

  const persist = useCallback((next: Record<string, AnnotationThread>) => {
    setThreads(next);
    writeAnnotationThreads(next);
  }, []);

  const addMessage = useCallback((annotationId: string, author: AnnotationMessageAuthor, content: string) => {
    const normalized = content.trim();
    if (!normalized) return;
    const current = readAnnotationThreads();
    const thread = ensureThread(annotationId, current);
    persist({
      ...current,
      [annotationId]: {
        ...thread,
        messages: [...thread.messages, { id: `msg-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`, author, content: normalized, createdAt: new Date().toISOString() }],
      },
    });
  }, [persist]);

  const setStatus = useCallback((annotationId: string, status: AnnotationWorkflowStatus) => {
    const current = readAnnotationThreads();
    const thread = ensureThread(annotationId, current);
    persist({ ...current, [annotationId]: { ...thread, status } });
  }, [persist]);

  const setRebuildEvidence = useCallback((annotationId: string, rebuild: AnnotationThread["rebuild"]) => {
    const current = readAnnotationThreads();
    const thread = ensureThread(annotationId, current);
    persist({ ...current, [annotationId]: { ...thread, rebuild } });
  }, [persist]);

  const remove = useCallback((annotationId: string) => {
    const current = readAnnotationThreads();
    delete current[annotationId];
    persist(current);
  }, [persist]);

  return { threads, addMessage, setStatus, setRebuildEvidence, remove };
}
