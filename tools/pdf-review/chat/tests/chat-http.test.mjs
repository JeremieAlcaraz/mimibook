import assert from "node:assert/strict";
import test from "node:test";

import { createPdfReviewChatHandler } from "../dist/server/runtime.js";
import { fakeProvider } from "./fixtures/fake-ai-provider.mjs";
import { createReviewRepo, TEST_SOURCE_BLOCK_ID } from "./fixtures/review-repo.mjs";

const validBody = {
  resource: {
    pageNumber: 1,
    visibleText: "Le monde va vite, pas nous",
    selectedText: "Le monde va vite",
    sourceBlockIds: [TEST_SOURCE_BLOCK_ID],
  },
  messages: [{ id: "question-1", role: "user", parts: [{ type: "text", text: "Est-ce clair ?" }] }],
};

function request(body, signal) {
  return new Request("http://localhost/__chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": "issue-53" },
    body: JSON.stringify(body),
    signal,
  });
}

test("chat handler streams a published UI message response", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([
    { type: "text_delta", delta: "Oui, avec une nuance." },
    { type: "result", sessionId: "fake-session-1", success: true },
  ]);
  const handler = createPdfReviewChatHandler({ repoRoot, provider });
  const response = await handler(request(validBody));
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.match(body, /Oui, avec une nuance/);
  assert.equal(response.headers.get("x-request-id"), "issue-53");
  assert.equal(provider.sessions.length, 1);
});

test("invalid and unknown resources fail before a Pi session is ever created", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([{ type: "text_delta", delta: "..." }]);
  const handler = createPdfReviewChatHandler({ repoRoot, provider });
  const invalid = await handler(request({ ...validBody, resource: { ...validBody.resource, file: "/tmp/private.md" } }));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, "invalid_request");

  const unknown = await handler(request({ ...validBody, resource: { ...validBody.resource, sourceBlockIds: ["unknown-b0001"] } }));
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, "resource_not_found");
  assert.equal(provider.sessions.length, 0);
});

test("a session-startup failure returns a safe, generic error without leaking diagnostics", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = {
    name: "failing-provider",
    capabilities: { fork: false, resume: false, streaming: true, tools: true },
    async createSession() {
      throw new Error("secret provider diagnostic");
    },
    async forkSession() {
      throw new Error("n/a");
    },
    async resumeSession() {
      throw new Error("n/a");
    },
    dispose() {},
  };
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const response = await createPdfReviewChatHandler({ repoRoot, provider })(request(validBody));
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /secret provider diagnostic/);
  } finally {
    console.error = originalConsoleError;
  }
});

test("aborting the HTTP request reaches the Pi session's abort()", async (t) => {
  const repoRoot = await createReviewRepo(t);
  let sessionAborted = false;
  let firstChunkSent = false;
  const provider = {
    name: "slow-provider",
    capabilities: { fork: false, resume: false, streaming: true, tools: true },
    async createSession() {
      return {
        id: "slow-session",
        parentSessionId: null,
        isActive: true,
        abort: () => {
          sessionAborted = true;
        },
        async *query() {
          yield { type: "text_delta", delta: "..." };
          firstChunkSent = true;
          await new Promise(() => {});
        },
      };
    },
    async forkSession() {
      throw new Error("n/a");
    },
    async resumeSession() {
      throw new Error("n/a");
    },
    dispose() {},
  };

  const controller = new AbortController();
  const response = await createPdfReviewChatHandler({ repoRoot, provider })(request(validBody, controller.signal));
  assert.equal(response.status, 200);

  for (let attempt = 0; attempt < 40 && !firstChunkSent; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(firstChunkSent, true);

  controller.abort();
  for (let attempt = 0; attempt < 40 && !sessionAborted; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(sessionAborted, true);
  await response.body?.cancel();
});
