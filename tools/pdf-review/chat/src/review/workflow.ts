import type { ReviewActor, ReviewWorkflow } from "./schema.js";

export type ReviewWorkflowAction =
  | "mark_ready"
  | "acknowledge"
  | "start"
  | "request_clarification"
  | "dismiss"
  | "mark_agent_resolved"
  | "verify_human"
  | "reopen"
  | "release";

const TARGETS: Readonly<Record<
  ReviewWorkflowAction,
  Readonly<Partial<Record<ReviewWorkflow["status"], ReviewWorkflow["status"]>>>
>> = Object.freeze({
  mark_ready: Object.freeze({ draft: "ready", needs_clarification: "ready" }),
  acknowledge: Object.freeze({
    ready: "acknowledged",
    acknowledged: "acknowledged",
    in_progress: "in_progress",
  }),
  start: Object.freeze({ acknowledged: "in_progress" }),
  request_clarification: Object.freeze({
    acknowledged: "needs_clarification",
    in_progress: "needs_clarification",
  }),
  dismiss: Object.freeze({
    draft: "dismissed",
    ready: "dismissed",
    acknowledged: "dismissed",
    in_progress: "dismissed",
    needs_clarification: "dismissed",
    agent_resolved: "dismissed",
  }),
  mark_agent_resolved: Object.freeze({ in_progress: "agent_resolved" }),
  verify_human: Object.freeze({ agent_resolved: "human_verified" }),
  reopen: Object.freeze({
    dismissed: "ready",
    agent_resolved: "ready",
    human_verified: "ready",
  }),
  release: Object.freeze({ acknowledged: "ready", in_progress: "ready" }),
});

const REQUIRED_ACTORS: Readonly<Record<ReviewWorkflowAction, ReviewActor["type"]>> = Object.freeze({
  mark_ready: "human",
  acknowledge: "agent",
  start: "agent",
  request_clarification: "agent",
  dismiss: "human",
  mark_agent_resolved: "agent",
  verify_human: "human",
  reopen: "human",
  release: "agent",
});

export function getWorkflowTransitionTarget(
  action: ReviewWorkflowAction,
  currentStatus: ReviewWorkflow["status"],
): ReviewWorkflow["status"] | null {
  return TARGETS[action][currentStatus] ?? null;
}

export function getRequiredWorkflowActor(action: ReviewWorkflowAction): ReviewActor["type"] {
  return REQUIRED_ACTORS[action];
}
