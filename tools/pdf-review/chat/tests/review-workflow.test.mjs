import assert from "node:assert/strict";
import test from "node:test";

import {
  getRequiredWorkflowActor,
  getWorkflowTransitionTarget,
} from "../dist/server/review/index.js";

const statuses = [
  "draft",
  "ready",
  "acknowledged",
  "in_progress",
  "needs_clarification",
  "dismissed",
  "agent_resolved",
  "human_verified",
];

const expectedTargets = {
  mark_ready: {
    draft: "ready",
    needs_clarification: "ready",
  },
  acknowledge: {
    ready: "acknowledged",
    acknowledged: "acknowledged",
    in_progress: "in_progress",
  },
  start: {
    acknowledged: "in_progress",
  },
  request_clarification: {
    acknowledged: "needs_clarification",
    in_progress: "needs_clarification",
  },
  dismiss: {
    draft: "dismissed",
    ready: "dismissed",
    acknowledged: "dismissed",
    in_progress: "dismissed",
    needs_clarification: "dismissed",
    agent_resolved: "dismissed",
  },
  mark_agent_resolved: {
    in_progress: "agent_resolved",
  },
  verify_human: {
    agent_resolved: "human_verified",
  },
  reopen: {
    dismissed: "ready",
    agent_resolved: "ready",
    human_verified: "ready",
  },
  release: {
    acknowledged: "ready",
    in_progress: "ready",
  },
};

const expectedActors = {
  mark_ready: "human",
  acknowledge: "agent",
  start: "agent",
  request_clarification: "agent",
  dismiss: "human",
  mark_agent_resolved: "agent",
  verify_human: "human",
  reopen: "human",
  release: "agent",
};

test("declares the complete allowed and forbidden transition matrix", () => {
  for (const [action, targets] of Object.entries(expectedTargets)) {
    for (const status of statuses) {
      assert.equal(
        getWorkflowTransitionTarget(action, status),
        targets[status] ?? null,
        `${action} from ${status}`,
      );
    }
  }
});

test("declares the actor boundary for every workflow action", () => {
  for (const [action, actorType] of Object.entries(expectedActors)) {
    assert.equal(getRequiredWorkflowActor(action), actorType, action);
  }
});
