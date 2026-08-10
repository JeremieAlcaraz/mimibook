export type AnnotationWorkflowStatus = "open" | "agent_replied" | "human_verified";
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
}

export const ANNOTATION_THREADS_STORAGE_KEY = "pdf-review-webapp-annotation-threads";

export function readAnnotationThreads(): Record<string, AnnotationThread> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(ANNOTATION_THREADS_STORAGE_KEY) || "{}") as Record<string, AnnotationThread>;
  } catch {
    return {};
  }
}

export function writeAnnotationThreads(threads: Record<string, AnnotationThread>): void {
  window.localStorage.setItem(ANNOTATION_THREADS_STORAGE_KEY, JSON.stringify(threads));
}
