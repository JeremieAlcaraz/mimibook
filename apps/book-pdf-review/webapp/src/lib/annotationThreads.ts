export type AnnotationWorkflowStatus = "open" | "agent_resolved" | "human_verified" | "needs_review";
export type AnnotationMessageAuthor = "human" | "agent";

export interface AnnotationThreadMessage {
  id: string;
  author: AnnotationMessageAuthor;
  content: string;
  createdAt: string;
}

export interface AnnotationThread {
  annotationId: string;
  status: AnnotationWorkflowStatus;
  messages: AnnotationThreadMessage[];
  rebuild?: RebuildEvidence;
}

export interface RebuildEvidence {
  status: "ok" | "error";
  at: string;
  message: string;
  pdfPath?: string;
}

export const ANNOTATION_THREADS_STORAGE_KEY = "pdf-review-webapp-annotation-threads";

export function readAnnotationThreads(): Record<string, AnnotationThread> {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(ANNOTATION_THREADS_STORAGE_KEY) || "{}") as Record<string, AnnotationThread>;
    return Object.fromEntries(Object.entries(parsed).map(([id, thread]) => [id, {
      ...thread,
      status: (thread.status as string) === "agent_replied" ? "agent_resolved" : thread.status,
    }]));
  } catch {
    return {};
  }
}

export function writeAnnotationThreads(threads: Record<string, AnnotationThread>): void {
  window.localStorage.setItem(ANNOTATION_THREADS_STORAGE_KEY, JSON.stringify(threads));
}
