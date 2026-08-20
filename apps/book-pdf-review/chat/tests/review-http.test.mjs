import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  ReviewCanonicalReferenceError,
  ReviewCanonicalUnavailableError,
  ReviewService,
  createReviewHttpApi,
  createUnavailableReviewHttpApi,
  openReviewStore,
} from "../dist/server/review/index.js";

const human = { type: "human", id: "local-reviewer" };
const agent = { type: "agent", id: "pi" };
const now = "2026-08-03T12:00:00Z";
const sessionId = "rev_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const annotationId = "ann_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const messageId = "msg_01ARZ3NDEKTSV4RRFFQ69G5FAX";

const evidence = {
  summary: "Adjusted the cited paragraph and rebuilt the review PDF.",
  changedFiles: ["book/manuscript/chapters/04.md"],
  tests: [{ command: "just review-check", status: "passed" }],
  build: { status: "passed", command: "just pdf", artifact: "build/book.pdf" },
  commit: "a".repeat(40),
};

const canonicalAnchors = {
  pdf: {
    path: "apps/book-pdf-review/public/book.pdf",
    sha256: "b".repeat(64),
    pageCount: 82,
    byteSize: 4_200_000,
  },
  source: {
    gitCommit: "c".repeat(40),
    sourceMapVersion: 3,
    sourceMapSha256: "d".repeat(64),
  },
};

function canonicalProvider() {
  return {
    async sessionAnchors(pageCount) {
      return { ...canonicalAnchors, pdf: { ...canonicalAnchors.pdf, pageCount } };
    },
    async sourceCandidate(reference) {
      if (reference.blockIds.includes("missing")) {
        throw new ReviewCanonicalReferenceError("A requested source block does not exist.");
      }
      return {
        file: "book/manuscript/chapters/04.md",
        lineStart: 120,
        lineEnd: 124,
        score: reference.score,
        matchType: reference.matchType,
        blockIds: reference.blockIds,
      };
    },
  };
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-http-"));
  const databasePath = join(directory, "review.sqlite");
  const store = openReviewStore({ databasePath });
  const service = new ReviewService({ store, now: () => now });
  const api = createReviewHttpApi({
    store,
    service,
    canonical: canonicalProvider(),
    actor: human,
    now: () => now,
    createSessionId: () => sessionId,
    createAnnotationId: () => annotationId,
    createMessageId: () => messageId,
  });
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, databasePath, store, service, api };
}

function jsonRequest(api, path, method, body) {
  return api.request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function createSession(api) {
  const response = await jsonRequest(api, "/sessions", "POST", { title: "Chapter 4 review", pageCount: 82 });
  assert.equal(response.status, 201);
  return (await response.json()).data.record;
}

async function createTextAnnotation(api) {
  const response = await jsonRequest(api, "/annotations", "POST", {
    sessionId,
    target: {
      type: "text",
      quote: "The selected manuscript passage.",
      pages: [42],
      selectionRects: [{ page: 42, region: { x: 0.1, y: 0.2, width: 0.6, height: 0.08 } }],
      source: { score: 0.72, matchType: "single_block", blockIds: ["block-42"] },
    },
    comment: "Please clarify this sentence.",
    reliability: { status: "verify", score: 0.72, warnings: [] },
  });
  assert.equal(response.status, 201);
  return (await response.json()).data.record;
}

test("creates canonical sessions without trusting browser anchors or actors", async (t) => {
  const { api } = await fixture(t);
  const capabilities = await api.request("http://localhost/capabilities");
  assert.deepEqual(await capabilities.json(), {
    data: { schemaVersion: 1, actor: human, maxBodyBytes: 262144 },
  });

  const session = await createSession(api);
  assert.equal(session.id, sessionId);
  assert.deepEqual(session.pdf, canonicalAnchors.pdf);
  assert.deepEqual(session.source, canonicalAnchors.source);
  assert.deepEqual(session.createdBy, human);

  const spoofed = await jsonRequest(api, "/sessions", "POST", {
    title: "Spoofed",
    pageCount: 82,
    actor: { type: "human", id: "attacker" },
    pdf: { path: "/etc/passwd" },
  });
  assert.equal(spoofed.status, 400);
  assert.equal((await spoofed.json()).error.code, "validation_error");
});

test("exposes current anchors and audited human session controls", async (t) => {
  const { api } = await fixture(t);
  const inputs = await api.request("http://localhost/inputs?pageCount=82");
  assert.equal(inputs.status, 200);
  assert.deepEqual((await inputs.json()).data, canonicalAnchors);
  assert.equal((await api.request("http://localhost/inputs?pageCount=0")).status, 400);

  await createSession(api);
  const closed = await jsonRequest(api, `/sessions/${sessionId}/actions`, "POST", { action: "close" });
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).data.session.status, "closed");

  const replay = await jsonRequest(api, `/sessions/${sessionId}/actions`, "POST", { action: "close" });
  assert.equal((await replay.json()).data.replayed, true);

  const resumed = await jsonRequest(api, `/sessions/${sessionId}/actions`, "POST", { action: "resume" });
  assert.equal(resumed.status, 200);
  assert.equal((await resumed.json()).data.session.status, "active");
  assert.deepEqual(
    (await (await api.request(`http://localhost/sessions/${sessionId}/events`)).json()).data.map(({ type }) => type),
    ["session.created", "session.closed", "session.resumed"],
  );

  assert.equal((await jsonRequest(api, `/sessions/${sessionId}/actions`, "POST", { action: "archive" })).status, 400);
});

test("creates text annotations from canonical source block references", async (t) => {
  const { api } = await fixture(t);
  await createSession(api);
  const text = await createTextAnnotation(api);
  assert.equal(text.workflow.status, "draft");
  assert.deepEqual(text.target.source, {
    file: "book/manuscript/chapters/04.md",
    lineStart: 120,
    lineEnd: 124,
    score: 0.72,
    matchType: "single_block",
    blockIds: ["block-42"],
  });

  const invalidPath = await jsonRequest(api, "/annotations", "POST", {
    sessionId,
    target: {
      type: "text",
      quote: "Quote",
      pages: [1],
      selectionRects: [],
      source: {
        file: "/tmp/manuscript.md",
        score: 1,
        matchType: "single_block",
        blockIds: ["block-42"],
      },
    },
    comment: "Attempt to inject a path.",
    reliability: { status: "reliable", score: 1, warnings: [] },
  });
  assert.equal(invalidPath.status, 400);

  const unknownBlock = await jsonRequest(api, "/annotations", "POST", {
    sessionId,
    target: {
      type: "layout",
      page: 2,
      region: { x: 0.1, y: 0.1, width: 0.5, height: 0.2 },
      category: "spacing",
      nearbyText: "Nearby text",
      sourceCandidates: [{ score: 1, matchType: "single_block", blockIds: ["missing"] }],
    },
    comment: "Layout issue.",
    reliability: { status: "verify", score: 0.5, warnings: [] },
  });
  assert.equal(unknownBlock.status, 400);
  assert.equal((await unknownBlock.json()).error.code, "invalid_source_reference");
});

test("creates layout annotations with canonical source candidates", async (t) => {
  const { api } = await fixture(t);
  await createSession(api);
  const response = await jsonRequest(api, "/annotations", "POST", {
    sessionId,
    target: {
      type: "layout",
      page: 2,
      region: { x: 0.1, y: 0.1, width: 0.5, height: 0.2 },
      category: "spacing",
      nearbyText: "Nearby text",
      sourceCandidates: [{ score: 0.8, matchType: "single_block", blockIds: ["block-layout"] }],
    },
    comment: "The vertical spacing is inconsistent.",
    reliability: { status: "verify", score: 0.8, warnings: [] },
  });
  assert.equal(response.status, 201);
  const created = (await response.json()).data.record;
  assert.equal(created.target.type, "layout");
  assert.equal(created.target.sourceCandidates[0].file, "book/manuscript/chapters/04.md");
});

test("lists sessions, annotations, messages, claims, and ordered events", async (t) => {
  const { api } = await fixture(t);
  await createSession(api);
  await createTextAnnotation(api);

  const messageResponse = await jsonRequest(api, `/annotations/${annotationId}/messages`, "POST", {
    content: "The subject changes halfway through the sentence.",
  });
  assert.equal(messageResponse.status, 201);
  assert.equal((await messageResponse.json()).data.record.id, messageId);

  assert.equal((await (await api.request("http://localhost/sessions")).json()).data.length, 1);
  assert.equal((await (await api.request(`http://localhost/sessions/${sessionId}`)).json()).data.id, sessionId);
  assert.equal((await (await api.request(`http://localhost/sessions/${sessionId}/annotations`)).json()).data.length, 1);
  assert.equal((await (await api.request(`http://localhost/annotations/${annotationId}`)).json()).data.id, annotationId);
  assert.equal((await (await api.request(`http://localhost/annotations/${annotationId}/messages`)).json()).data.length, 1);
  assert.equal((await (await api.request(`http://localhost/annotations/${annotationId}/claim`)).json()).data, null);
  assert.deepEqual(
    (await (await api.request(`http://localhost/sessions/${sessionId}/events`)).json()).data.map(({ type }) => type),
    ["session.created", "annotation.created", "annotation.message_added"],
  );
});

test("routes human and agent transitions through the same permission service", async (t) => {
  const { store, service, api } = await fixture(t);
  await createSession(api);
  await createTextAnnotation(api);
  const agentApi = createReviewHttpApi({
    store,
    service,
    canonical: canonicalProvider(),
    actor: agent,
    now: () => now,
  });

  const ready = await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", {
    action: "mark_ready",
    idempotencyKey: "http-ready",
  });
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).data.annotation.workflow.status, "ready");

  const humanClaim = await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", {
    action: "acknowledge",
    idempotencyKey: "human-claim",
  });
  assert.equal(humanClaim.status, 403);

  for (const [action, key, extra] of [
    ["acknowledge", "agent-claim", {}],
    ["start", "agent-start", {}],
    ["mark_agent_resolved", "agent-resolve", { evidence }],
  ]) {
    const response = await jsonRequest(agentApi, `/annotations/${annotationId}/transitions`, "POST", {
      action,
      idempotencyKey: key,
      ...extra,
    });
    assert.equal(response.status, 200, action);
  }

  const verified = await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", {
    action: "verify_human",
    evidence: { ...evidence, summary: "Human checked the rebuilt PDF." },
    idempotencyKey: "human-verify",
  });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).data.annotation.workflow.status, "human_verified");
});

test("releases an agent claim through the typed API", async (t) => {
  const { store, service, api } = await fixture(t);
  await createSession(api);
  await createTextAnnotation(api);
  const agentApi = createReviewHttpApi({
    store,
    service,
    canonical: canonicalProvider(),
    actor: agent,
    now: () => now,
  });
  await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", {
    action: "mark_ready",
    idempotencyKey: "release-ready",
  });
  await jsonRequest(agentApi, `/annotations/${annotationId}/transitions`, "POST", {
    action: "acknowledge",
    idempotencyKey: "release-claim",
  });
  const released = await jsonRequest(agentApi, `/annotations/${annotationId}/release`, "POST", {
    reason: "Returning this annotation to the shared queue.",
    idempotencyKey: "release-command",
  });
  assert.equal(released.status, 200);
  assert.equal((await released.json()).data.annotation.workflow.status, "ready");
  assert.equal((await (await agentApi.request(`http://localhost/annotations/${annotationId}/claim`)).json()).data, null);
});

test("keeps transition retries idempotent over HTTP", async (t) => {
  const { api } = await fixture(t);
  await createSession(api);
  await createTextAnnotation(api);
  const request = {
    action: "mark_ready",
    idempotencyKey: "same-http-request",
  };
  const first = await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", request);
  const replay = await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", request);
  assert.equal(first.status, 200);
  assert.equal(replay.status, 200);
  assert.equal((await first.json()).data.replayed, false);
  assert.equal((await replay.json()).data.replayed, true);

  const conflict = await jsonRequest(api, `/annotations/${annotationId}/transitions`, "POST", {
    action: "dismiss",
    reason: "Different request.",
    idempotencyKey: "same-http-request",
  });
  assert.equal(conflict.status, 409);
});

test("maps malformed, oversized, unavailable, and unexpected failures safely", async (t) => {
  const { store, service, api } = await fixture(t);
  const invalidJson = await api.request("http://localhost/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(invalidJson.status, 400);
  assert.equal((await invalidJson.json()).error.code, "invalid_json");

  const wrongMediaType = await api.request("http://localhost/sessions", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  assert.equal(wrongMediaType.status, 415);

  const oversized = await jsonRequest(api, "/sessions", "POST", {
    title: "x".repeat(300_000),
    pageCount: 1,
  });
  assert.equal(oversized.status, 413);

  const unavailableApi = createReviewHttpApi({
    store,
    service,
    actor: human,
    canonical: {
      async sessionAnchors() {
        throw new ReviewCanonicalUnavailableError("Secret path: /Users/private/book.pdf");
      },
      async sourceCandidate(reference) { return canonicalProvider().sourceCandidate(reference); },
    },
  });
  const unavailable = await jsonRequest(unavailableApi, "/sessions", "POST", { title: "Review", pageCount: 1 });
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(JSON.stringify(await unavailable.json()), /Users|private|book\.pdf/);

  const unexpectedApi = createReviewHttpApi({
    store,
    service,
    actor: human,
    canonical: {
      async sessionAnchors() { throw new Error("Secret path: /Users/private/book.pdf"); },
      async sourceCandidate(reference) { return canonicalProvider().sourceCandidate(reference); },
    },
  });
  const unexpected = await jsonRequest(unexpectedApi, "/sessions", "POST", { title: "Review", pageCount: 1 });
  assert.equal(unexpected.status, 500);
  assert.deepEqual(await unexpected.json(), {
    error: { code: "internal_error", message: "The review operation failed unexpectedly." },
  });
});

test("keeps the gateway boundary available when Review persistence cannot start", async () => {
  const unavailableApi = createUnavailableReviewHttpApi();
  for (const path of ["/capabilities", "/sessions", `/annotations/${annotationId}`]) {
    const response = await unavailableApi.request(`http://localhost${path}`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: { code: "review_unavailable", message: "The Review Core API is temporarily unavailable." },
    });
  }
});

test("returns validation and not-found errors without internal paths", async (t) => {
  const { api } = await fixture(t);
  const invalidId = await api.request("http://localhost/sessions/not-an-id");
  assert.equal(invalidId.status, 400);
  const missing = await api.request("http://localhost/sessions/rev_01ARZ3NDEKTSV4RRFFQ69G5FAZ");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, "not_found");
});

test("persists API-created state across store and gateway recreation", async (t) => {
  const { databasePath, store, api } = await fixture(t);
  await createSession(api);
  await createTextAnnotation(api);
  store.close();

  const reopenedStore = openReviewStore({ databasePath });
  const reopenedService = new ReviewService({ store: reopenedStore, now: () => now });
  const reopenedApi = createReviewHttpApi({
    store: reopenedStore,
    service: reopenedService,
    canonical: canonicalProvider(),
    actor: human,
  });
  try {
    const response = await reopenedApi.request(`http://localhost/annotations/${annotationId}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.comment, "Please clarify this sentence.");
  } finally {
    reopenedStore.close();
  }
});
