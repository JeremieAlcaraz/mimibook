import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  ReviewConflictError,
  ReviewPermissionError,
  ReviewService,
  createReviewAnnotationId,
  createReviewEventId,
  createReviewMessageId,
  createReviewSessionId,
  openReviewStore,
} from "../dist/server/review/index.js";

const sessionId = "rev_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const annotationId = "ann_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const human = { type: "human", id: "jeremie" };
const agent = { type: "agent", id: "pi" };
const secondAgent = { type: "agent", id: "codex" };
const assistant = { type: "assistant", id: "pdf-review-chat" };
const initialTime = "2026-08-03T12:00:00Z";

const evidence = {
  summary: "Adjusted the cited paragraph and rebuilt the review PDF.",
  changedFiles: ["book/manuscript/chapters/04.md"],
  tests: [{ command: "just review-check", status: "passed" }],
  build: { status: "passed", command: "just pdf", artifact: "build/book.pdf" },
  commit: "a".repeat(40),
};

const session = {
  schemaVersion: 1,
  id: sessionId,
  title: "Chapter 4 final review",
  status: "active",
  pdf: {
    path: "build/book.pdf",
    sha256: "b".repeat(64),
    pageCount: 82,
    byteSize: 4_200_000,
  },
  source: {
    gitCommit: "c".repeat(40),
    sourceMapVersion: 3,
    sourceMapSha256: "d".repeat(64),
  },
  createdBy: human,
  createdAt: initialTime,
  updatedAt: initialTime,
  closedAt: null,
};

const annotation = {
  schemaVersion: 1,
  id: annotationId,
  sessionId,
  target: {
    type: "text",
    quote: "The selected manuscript passage.",
    pages: [42],
    selectionRects: [{
      page: 42,
      region: { x: 0.1, y: 0.2, width: 0.6, height: 0.08 },
    }],
    source: {
      file: "book/manuscript/chapters/04.md",
      lineStart: 120,
      lineEnd: 124,
      score: 0.72,
      matchType: "single_block",
      blockIds: ["block-42"],
    },
  },
  comment: "Please clarify this sentence.",
  reliability: { status: "verify", score: 0.72, warnings: [] },
  workflow: { status: "draft", updatedAt: initialTime },
  createdBy: human,
  createdAt: initialTime,
  updatedAt: initialTime,
};

const message = {
  schemaVersion: 1,
  id: "msg_01ARZ3NDEKTSV4RRFFQ69G5FAX",
  sessionId,
  annotationId,
  author: assistant,
  content: "This sentence changes subject halfway through.",
  createdAt: initialTime,
};

const eventIds = [
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FAY",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FAZ",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FB0",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FB1",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FB2",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FB3",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FB4",
  "evt_01ARZ3NDEKTSV4RRFFQ69G5FB5",
];

async function withReviewService(run, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-service-"));
  const databasePath = join(directory, "review.sqlite");
  const store = openReviewStore({ databasePath });
  store.createSession(session);
  store.createAnnotation(annotation);
  let eventIndex = 0;
  let currentTime = initialTime;
  const service = new ReviewService({
    store,
    now: () => currentTime,
    createEventId: () => eventIds[eventIndex++],
    claimDurationMs: options.claimDurationMs ?? 60_000,
  });
  try {
    await run({
      databasePath,
      store,
      service,
      setTime(value) { currentTime = value; },
    });
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
}

function markReady(service, key = "ready-1") {
  return service.transitionAnnotation(annotationId, { action: "mark_ready", actor: human }, key);
}

function claimAnnotation(service, actorValue = agent, key = "claim-1") {
  return service.transitionAnnotation(annotationId, { action: "acknowledge", actor: actorValue }, key);
}

function startAnnotation(service, actorValue = agent, key = "start-1") {
  return service.transitionAnnotation(annotationId, { action: "start", actor: actorValue }, key);
}

test("closes and resumes sessions through human-only audited transitions", async () => {
  await withReviewService(({ store, service, setTime }) => {
    setTime("2026-08-03T12:05:00Z");
    const closed = service.transitionSession(sessionId, "close", human);
    assert.equal(closed.session.status, "closed");
    assert.equal(closed.session.closedAt, "2026-08-03T12:05:00Z");
    assert.equal(closed.event.type, "session.closed");
    assert.equal(service.transitionSession(sessionId, "close", human).replayed, true);

    setTime("2026-08-03T12:10:00Z");
    const resumed = service.transitionSession(sessionId, "resume", human);
    assert.equal(resumed.session.status, "active");
    assert.equal(resumed.session.closedAt, null);
    assert.equal(resumed.event.type, "session.resumed");
    assert.equal(service.transitionSession(sessionId, "resume", human).replayed, true);
    assert.deepEqual(store.listEvents(sessionId).map(({ type }) => type), ["session.closed", "session.resumed"]);

    assert.throws(() => service.transitionSession(sessionId, "close", agent), ReviewPermissionError);
    assert.throws(() => service.transitionSession(sessionId, "archive", human));
    store.updateSession({
      ...store.getSession(sessionId),
      status: "archived",
      closedAt: "2026-08-03T12:15:00Z",
      updatedAt: "2026-08-03T12:15:00Z",
    });
    assert.throws(() => service.transitionSession(sessionId, "resume", human), ReviewConflictError);
  });
});

test("creates sessions, draft annotations, and thread messages through one audited service", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-service-create-"));
  const databasePath = join(directory, "review.sqlite");
  const store = openReviewStore({ databasePath });
  let eventIndex = 0;
  const creationEventIds = [eventIds[2], eventIds[1], eventIds[0]];
  const service = new ReviewService({
    store,
    createEventId: () => creationEventIds[eventIndex++],
  });
  try {
    assert.deepEqual(service.createSession(session).record, session);
    assert.deepEqual(service.createAnnotation(annotation).record, annotation);
    assert.deepEqual(service.appendMessage(message).record, message);
    assert.deepEqual(store.getSession(sessionId), session);
    assert.deepEqual(store.getAnnotation(annotationId), annotation);
    assert.deepEqual(store.getMessage(message.id), message);
    assert.deepEqual(store.listEvents(sessionId).map(({ type }) => type), [
      "session.created",
      "annotation.created",
      "annotation.message_added",
    ]);
    assert.throws(() => service.createAnnotation({
      ...annotation,
      id: createReviewAnnotationId(Date.parse(initialTime) + 1),
      createdBy: assistant,
    }), ReviewPermissionError);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("runs the complete agent-resolved to human-verified lifecycle with audit evidence", async () => {
  await withReviewService(({ store, service, setTime }) => {
    assert.equal(markReady(service).annotation.workflow.status, "ready");
    setTime("2026-08-03T12:01:00Z");
    const claimed = claimAnnotation(service);
    assert.equal(claimed.annotation.workflow.status, "acknowledged");
    assert.equal(claimed.claim.actor.id, "pi");

    setTime("2026-08-03T12:01:30Z");
    assert.equal(startAnnotation(service).annotation.workflow.status, "in_progress");
    setTime("2026-08-03T12:01:45Z");
    const resolved = service.transitionAnnotation(annotationId, {
      action: "mark_agent_resolved",
      actor: agent,
      evidence,
    }, "resolve-1");
    assert.equal(resolved.annotation.workflow.status, "agent_resolved");
    assert.equal(store.getClaim(annotationId), null);

    setTime("2026-08-03T12:02:00Z");
    const verified = service.transitionAnnotation(annotationId, {
      action: "verify_human",
      actor: human,
      evidence: { ...evidence, summary: "Human visually checked the rebuilt PDF." },
    }, "verify-1");
    assert.equal(verified.annotation.workflow.status, "human_verified");

    const transitions = store.listTransitions(annotationId);
    assert.deepEqual(transitions.map(({ previousStatus, nextStatus }) => [previousStatus, nextStatus]), [
      ["draft", "ready"],
      ["ready", "acknowledged"],
      ["acknowledged", "in_progress"],
      ["in_progress", "agent_resolved"],
      ["agent_resolved", "human_verified"],
    ]);
    assert.equal(transitions[3].evidence.summary, evidence.summary);
    assert.deepEqual(store.listEvents(sessionId).map(({ actor }) => actor.type), [
      "human", "agent", "agent", "agent", "human",
    ]);
  });
});

test("rejects forbidden transitions and actor permissions", async () => {
  await withReviewService(({ service }) => {
    assert.throws(() => service.transitionAnnotation(annotationId, {
      action: "verify_human",
      actor: human,
      evidence,
    }, "invalid-state"), ReviewConflictError);
    assert.throws(() => service.transitionAnnotation(annotationId, {
      action: "mark_ready",
      actor: agent,
    }, "invalid-agent"), ReviewPermissionError);
    assert.throws(() => service.transitionAnnotation(annotationId, {
      action: "mark_ready",
      actor: assistant,
    }, "invalid-assistant"), ReviewPermissionError);
    assert.throws(() => claimAnnotation(service, human, "invalid-human-claim"), ReviewPermissionError);
  });
});

test("requires claim ownership for agent work and human identity for verification", async () => {
  await withReviewService(({ service }) => {
    markReady(service);
    claimAnnotation(service);
    assert.throws(() => startAnnotation(service, secondAgent, "wrong-agent-start"), ReviewPermissionError);
    startAnnotation(service);
    assert.throws(() => service.transitionAnnotation(annotationId, {
      action: "verify_human",
      actor: agent,
      evidence,
    }, "agent-verification"), ReviewPermissionError);
  });
});

test("returns an idempotent replay without duplicate transitions or events", async () => {
  await withReviewService(({ store, service }) => {
    const first = markReady(service, "same-ready");
    const replay = markReady(service, "same-ready");
    assert.equal(first.replayed, false);
    assert.equal(replay.replayed, true);
    assert.equal(replay.transition.sequence, first.transition.sequence);
    assert.equal(replay.event.id, first.event.id);
    assert.equal(store.listTransitions(annotationId).length, 1);
    assert.equal(store.listEvents(sessionId).length, 1);

    assert.throws(() => service.transitionAnnotation(annotationId, {
      action: "dismiss",
      actor: human,
      reason: "Different command using the same key.",
    }, "same-ready"), ReviewConflictError);
  });
});

test("preserves idempotency across store and service restarts", async () => {
  await withReviewService(({ databasePath, store, service }) => {
    const first = markReady(service, "restart-ready");
    store.close();
    const reopenedStore = openReviewStore({ databasePath });
    const reopenedService = new ReviewService({
      store: reopenedStore,
      now: () => initialTime,
      createEventId: () => eventIds[7],
    });
    try {
      const replay = markReady(reopenedService, "restart-ready");
      assert.equal(replay.replayed, true);
      assert.equal(replay.event.id, first.event.id);
    } finally {
      reopenedStore.close();
    }
  });
});

test("allows one claim and atomically replaces it only after expiry", async () => {
  await withReviewService(({ store, service, setTime }) => {
    markReady(service);
    setTime("2026-08-03T12:00:10Z");
    claimAnnotation(service, agent, "first-claim");
    assert.throws(() => claimAnnotation(service, secondAgent, "early-takeover"), ReviewConflictError);

    setTime("2026-08-03T12:02:00Z");
    const takeover = claimAnnotation(service, secondAgent, "expired-takeover");
    assert.equal(takeover.annotation.workflow.status, "acknowledged");
    assert.equal(takeover.annotation.workflow.assignedTo.id, "codex");
    assert.equal(takeover.event.metadata.replacedExpiredClaim, "true");
    assert.equal(store.getClaim(annotationId).actor.id, "codex");
  }, { claimDurationMs: 60_000 });
});

test("releases an owned claim to ready and rejects another agent", async () => {
  await withReviewService(({ store, service }) => {
    markReady(service);
    claimAnnotation(service);
    assert.throws(() => service.releaseAnnotationClaim(
      annotationId,
      secondAgent,
      "I cannot continue this work.",
      "wrong-release",
    ), ReviewPermissionError);
    const released = service.releaseAnnotationClaim(
      annotationId,
      agent,
      "Returning the annotation to the ready queue.",
      "release-1",
    );
    assert.equal(released.annotation.workflow.status, "ready");
    assert.equal(released.event.type, "annotation.released");
    assert.equal(store.getClaim(annotationId), null);
  });
});

test("clarification releases the claim and a human can return the annotation to ready", async () => {
  await withReviewService(({ store, service }) => {
    markReady(service);
    claimAnnotation(service);
    startAnnotation(service);
    const clarification = service.transitionAnnotation(annotationId, {
      action: "request_clarification",
      actor: agent,
      reason: "Which example should remain in this paragraph?",
    }, "clarify-1");
    assert.equal(clarification.annotation.workflow.status, "needs_clarification");
    assert.equal(store.getClaim(annotationId), null);
    const readyAgain = service.transitionAnnotation(annotationId, {
      action: "mark_ready",
      actor: human,
    }, "ready-again");
    assert.equal(readyAgain.annotation.workflow.status, "ready");
  });
});

test("human dismissal and reopen remain explicit audited actions", async () => {
  await withReviewService(({ store, service }) => {
    markReady(service);
    const dismissed = service.transitionAnnotation(annotationId, {
      action: "dismiss",
      actor: human,
      reason: "The annotation is no longer relevant.",
    }, "dismiss-1");
    assert.equal(dismissed.annotation.workflow.status, "dismissed");
    const reopened = service.transitionAnnotation(annotationId, {
      action: "reopen",
      actor: human,
      reason: "The issue reappeared after the latest rebuild.",
    }, "reopen-1");
    assert.equal(reopened.annotation.workflow.status, "ready");
    assert.deepEqual(store.listTransitions(annotationId).map(({ action }) => action), [
      "mark_ready", "dismiss", "reopen",
    ]);
  });
});

test("rolls back annotation, claim, and transition when audit event insertion fails", async () => {
  await withReviewService(({ store, setTime }) => {
    const duplicateEventId = eventIds[0];
    const service = new ReviewService({
      store,
      now: () => initialTime,
      createEventId: () => duplicateEventId,
      claimDurationMs: 60_000,
    });
    markReady(service, "ready-before-audit-failure");
    setTime("2026-08-03T12:00:10Z");
    assert.throws(() => claimAnnotation(service, agent, "claim-audit-failure"), /UNIQUE constraint failed/);
    assert.equal(store.getAnnotation(annotationId).workflow.status, "ready");
    assert.equal(store.getClaim(annotationId), null);
    assert.equal(store.listTransitions(annotationId).length, 1);
    assert.equal(store.listEvents(sessionId).length, 1);
  });
});

test("generates schema-valid time-sortable prefixed ULIDs", () => {
  const timestamp = Date.parse(initialTime);
  assert.match(createReviewSessionId(timestamp), /^rev_[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.match(createReviewAnnotationId(timestamp), /^ann_[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.match(createReviewMessageId(timestamp), /^msg_[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.match(createReviewEventId(timestamp), /^evt_[0-9A-HJKMNP-TV-Z]{26}$/);
});
