import assert from "node:assert/strict";
import test from "node:test";

import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

import { createPdfReviewChatHandler } from "../dist/server/runtime.js";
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

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
};

function streamingModel() {
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "answer" },
          { type: "text-delta", id: "answer", delta: "Oui, avec une nuance." },
          { type: "text-end", id: "answer" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ],
      }),
    }),
  });
}

function request(body, signal) {
  return new Request("http://localhost/__chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": "issue-53" },
    body: JSON.stringify(body),
    signal,
  });
}

test("chat handler streams a published Chat SDK UI response", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const model = streamingModel();
  const handler = createPdfReviewChatHandler({ repoRoot, model });
  const response = await handler(request(validBody));
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.match(body, /Oui, avec une nuance/);
  assert.equal(response.headers.get("x-request-id"), "issue-53");
  assert.equal(model.doStreamCalls.length, 1);
  assert.equal(model.doStreamCalls[0].tools, undefined);
});

test("invalid and unknown resources fail before contacting the provider", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const model = streamingModel();
  const handler = createPdfReviewChatHandler({ repoRoot, model });
  const invalid = await handler(request({ ...validBody, resource: { ...validBody.resource, file: "/tmp/private.md" } }));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, "invalid_request");

  const unknown = await handler(request({ ...validBody, resource: { ...validBody.resource, sourceBlockIds: ["unknown-b0001"] } }));
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, "resource_not_found");
  assert.equal(model.doStreamCalls.length, 0);
});

test("provider startup failures are safe and request cancellation reaches the model", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const failing = new MockLanguageModelV3({ doStream: async () => { throw new Error("secret provider diagnostic"); } });
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const failed = await createPdfReviewChatHandler({ repoRoot, model: failing })(request(validBody));
    assert.equal(failed.status, 200);
    assert.doesNotMatch(await failed.text(), /secret provider diagnostic/);
  } finally {
    console.error = originalConsoleError;
  }

  let providerSignal;
  const cancellable = new MockLanguageModelV3({
    doStream: async (options) => {
      providerSignal = options.abortSignal;
      return { stream: new ReadableStream({ start() {} }) };
    },
  });
  const controller = new AbortController();
  const response = await createPdfReviewChatHandler({ repoRoot, model: cancellable })(request(validBody, controller.signal));
  assert.equal(response.status, 200);
  for (let attempt = 0; attempt < 20 && !providerSignal; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  assert.equal(providerSignal?.aborted, true);
  await response.body?.cancel();
});
