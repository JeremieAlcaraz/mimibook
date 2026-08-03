import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizedRegionSchema,
  reviewAnnotationSchema,
  reviewEventSchema,
  reviewResolutionEvidenceSchema,
  reviewSessionSchema,
  reviewThreadMessageSchema,
  reviewTransitionRequestSchema,
} from "../dist/server/review/schema.js";

const now = "2026-08-03T12:00:00Z";
const sessionId = "rev_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const annotationId = "ann_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const messageId = "msg_01ARZ3NDEKTSV4RRFFQ69G5FAX";
const eventId = "evt_01ARZ3NDEKTSV4RRFFQ69G5FAY";
const actor = { type: "human", id: "jeremie" };

const evidence = {
  summary: "Adjusted the cited paragraph and rebuilt the review PDF.",
  changedFiles: ["book/manuscript/chapters/04.md"],
  tests: [{ command: "just review-check", status: "passed" }],
  build: {
    status: "passed",
    command: "just pdf",
    artifact: "build/book.pdf",
  },
  commit: "a".repeat(40),
  pullRequestUrl: "https://host.tailnet.example/jeremiealcaraz/book-generator/pulls/60",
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
  createdBy: actor,
  createdAt: now,
  updatedAt: now,
  closedAt: null,
};

const textAnnotation = {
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
  reliability: {
    status: "verify",
    score: 0.72,
    warnings: ["Verify the adjacent paragraph."],
  },
  workflow: {
    status: "ready",
    updatedAt: now,
  },
  createdBy: actor,
  createdAt: now,
  updatedAt: now,
};

test("accepts a versioned review session anchored to PDF and source inputs", () => {
  assert.equal(reviewSessionSchema.parse(session).id, sessionId);
});

test("rejects unknown schema versions and unsafe repository paths", () => {
  assert.equal(reviewSessionSchema.safeParse({ ...session, schemaVersion: 2 }).success, false);
  assert.equal(reviewSessionSchema.safeParse({ ...session, pdf: { ...session.pdf, path: "../secret.pdf" } }).success, false);
  assert.equal(reviewSessionSchema.safeParse({ ...session, pdf: { ...session.pdf, path: "/tmp/book.pdf" } }).success, false);
});

test("keeps mapping reliability separate from workflow status", () => {
  const parsed = reviewAnnotationSchema.parse(textAnnotation);
  assert.equal(parsed.reliability.status, "verify");
  assert.equal(parsed.workflow.status, "ready");
});

test("accepts layout annotations with normalized page coordinates", () => {
  const layoutAnnotation = {
    ...textAnnotation,
    target: {
      type: "layout",
      page: 17,
      region: { x: 0.15, y: 0.25, width: 0.7, height: 0.2 },
      category: "page-break",
      nearbyText: "Heading followed by an unexpected page break.",
      sourceCandidates: [],
    },
  };
  assert.equal(reviewAnnotationSchema.parse(layoutAnnotation).target.type, "layout");
});

test("rejects normalized regions that extend beyond the page", () => {
  assert.equal(normalizedRegionSchema.safeParse({ x: 0.8, y: 0.2, width: 0.3, height: 0.2 }).success, false);
  assert.equal(normalizedRegionSchema.safeParse({ x: 0.2, y: 0.9, width: 0.2, height: 0.2 }).success, false);
  assert.equal(normalizedRegionSchema.safeParse({ x: -0.1, y: 0.2, width: 0.2, height: 0.2 }).success, false);
});

test("requires reasons and evidence for terminal workflow records", () => {
  assert.equal(reviewAnnotationSchema.safeParse({
    ...textAnnotation,
    workflow: { status: "dismissed", updatedAt: now },
  }).success, false);

  assert.equal(reviewAnnotationSchema.safeParse({
    ...textAnnotation,
    workflow: { status: "agent_resolved", updatedAt: now },
  }).success, false);

  assert.equal(reviewAnnotationSchema.safeParse({
    ...textAnnotation,
    workflow: { status: "agent_resolved", updatedAt: now, evidence },
  }).success, true);
});

test("rejects malformed evidence and path traversal", () => {
  assert.equal(reviewResolutionEvidenceSchema.safeParse(evidence).success, true);
  assert.equal(reviewResolutionEvidenceSchema.safeParse({
    ...evidence,
    changedFiles: ["../../private.md"],
  }).success, false);
  assert.equal(reviewResolutionEvidenceSchema.safeParse({
    ...evidence,
    commit: "short-hash",
  }).success, false);
});

test("accepts thread messages and rejects crossed identifier types", () => {
  const message = {
    schemaVersion: 1,
    id: messageId,
    sessionId,
    annotationId,
    author: { type: "assistant", id: "pdf-review-chat" },
    content: "This wording is ambiguous because the subject changes.",
    createdAt: now,
  };
  assert.equal(reviewThreadMessageSchema.safeParse(message).success, true);
  assert.equal(reviewThreadMessageSchema.safeParse({ ...message, annotationId: sessionId }).success, false);
});

test("validates immutable event envelopes and bounds metadata", () => {
  const event = {
    schemaVersion: 1,
    id: eventId,
    type: "annotation.workflow_changed",
    sessionId,
    annotationId,
    actor: { type: "agent", id: "pi" },
    occurredAt: now,
    metadata: { from: "in_progress", to: "agent_resolved" },
  };
  assert.equal(reviewEventSchema.safeParse(event).success, true);
  assert.equal(reviewEventSchema.safeParse({
    ...event,
    metadata: Object.fromEntries(Array.from({ length: 51 }, (_, index) => [`key-${index}`, "value"])),
  }).success, false);
});

test("defines transition commands without implementing transition policy", () => {
  assert.equal(reviewTransitionRequestSchema.safeParse({
    action: "mark_agent_resolved",
    actor: { type: "agent", id: "pi" },
    evidence,
  }).success, true);
  assert.equal(reviewTransitionRequestSchema.safeParse({
    action: "dismiss",
    actor,
  }).success, false);
});
