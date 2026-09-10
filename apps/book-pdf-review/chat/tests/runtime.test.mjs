import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { prepareChatRequest } from "@jeremie/chat-core";

import { createPdfReviewChatHandler, createPdfReviewRuntime } from "../dist/server/runtime.js";
import { fakeProvider } from "./fixtures/fake-ai-provider.mjs";
import { createReviewRepo, TEST_SOURCE_BLOCK_ID } from "./fixtures/review-repo.mjs";

function requestBody(overrides = {}) {
  return {
    resource: {
      pageNumber: 1,
      visibleText: "Le monde va vite, pas nous",
      selectedText: "Le monde va vite",
      sourceBlockIds: [TEST_SOURCE_BLOCK_ID],
    },
    messages: [{ id: "question-1", role: "user", parts: [{ type: "text", text: "Ce passage est-il clair ?" }] }],
    ...overrides,
  };
}

async function readSseChunks(response) {
  const text = await response.text();
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => block.replace(/^data: /, ""))
    .filter((line) => line !== "[DONE]")
    .map((line) => JSON.parse(line));
}

test("review runtime builds an honest agentic system prompt (no more 'no tools' claim)", async (t) => {
  const runtime = createPdfReviewRuntime(await createReviewRepo(t));
  const prepared = await prepareChatRequest(runtime, {
    actor: { id: "local-reviewer" },
    resource: {
      pageNumber: 1,
      visibleText: "Le monde va vite, pas nous",
      selectedText: "Le monde va vite",
      sourceBlockIds: [TEST_SOURCE_BLOCK_ID],
      visualContext: undefined,
    },
    messages: [],
  });
  assert.match(prepared.systemPrompt, /book\/manuscript\/chapters\/\*\.md/);
  assert.match(prepared.systemPrompt, /book\/publication\/reader\.typ/);
  assert.match(prepared.systemPrompt, /demande explicite/);
  assert.match(prepared.systemPrompt, /Tu ne commits et ne publies jamais rien/);
  assert.doesNotMatch(prepared.systemPrompt, /Tu ne modifies aucun fichier/);
  assert.doesNotMatch(prepared.systemPrompt, /Aucun outil d'écriture/);
  assert.match(prepared.systemPrompt, new RegExp(TEST_SOURCE_BLOCK_ID));
});

test("chat controls select provider, model, and reasoning per request", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const pi = fakeProvider([{ type: "text_delta", delta: "Pi" }]);
  const codex = fakeProvider([{ type: "text_delta", delta: "Codex" }]);
  const handler = createPdfReviewChatHandler({
    repoRoot,
    providers: { pi, codex },
    defaultProviderId: "pi",
  });
  const response = await handler(new Request("http://localhost/__chat", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-pdf-review-provider": "codex",
      "x-pdf-review-model": "gpt-5.6-sol",
      "x-pdf-review-reasoning": "high",
    },
    body: JSON.stringify(requestBody()),
  }));
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(pi.sessions.length, 0);
  assert.equal(codex.sessions.length, 1);
  assert.equal(codex.sessions[0].options.model, "gpt-5.6-sol");
  assert.equal(codex.sessions[0].options.reasoningEffort, "high");
});

test("hosted workspace mode refuses chat without a proposal context", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([{ type: "text_delta", delta: "unsafe" }]);
  const proposalCoordinator = { begin: async () => { throw new Error("begin must not run"); } };
  const handler = createPdfReviewChatHandler({ repoRoot, provider, proposalCoordinator, bookId: "fixture-book" });
  const response = await handler(new Request("http://localhost/__chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(requestBody()),
  }));
  assert.notEqual(response.status, 200);
  assert.equal(provider.sessions.length, 0);
});

test("hosted workspace mode binds the provider and tools to the resolved proposal roots", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([{ type: "text_delta", delta: "isolated" }]);
  const calls = [];
  let released = false;
  const proposalCoordinator = {
    begin: async (proposalId, selectedBookId) => {
      calls.push({ proposalId, selectedBookId });
      return {
        workspace: { proposalId, repoRoot, bookRoot: join(repoRoot, "book") },
        lifecycle: {
          authorizeEdit: async () => {},
          recordEdit: async () => {},
          startRebuild: async () => {},
          finishRebuild: async () => {},
        },
        release: () => { released = true; },
      };
    },
  };
  const handler = createPdfReviewChatHandler({ repoRoot: "/runtime/mirror", provider, proposalCoordinator, bookId: "fixture-book", publicRoot: join(repoRoot, "apps", "book-pdf-review", "public") });
  const response = await handler(new Request("http://localhost/__chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-mimibook-proposal-id": "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV" },
    body: JSON.stringify(requestBody()),
  }));
  assert.equal(response.status, 200);
  await response.text();
  assert.deepEqual(calls, [{ proposalId: "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV", selectedBookId: "fixture-book" }]);
  assert.equal(provider.sessions[0].options.cwd, repoRoot);
  assert.equal(provider.sessions[0].options.toolContext.repoRoot, repoRoot);
  assert.equal(provider.sessions[0].options.toolContext.bookRoot, join(repoRoot, "book"));
  assert.equal(released, true);
});

test("end-to-end: a question streams text, then an edit_file + rebuild round trip, then finishes", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([
    { type: "text_delta", delta: "Je vais " },
    { type: "text_delta", delta: "augmenter la police." },
    { type: "tool_use", toolName: "edit_file", toolInput: { path: "book/manuscript/chapters/chapter.md" }, toolUseId: "call-1" },
    { type: "tool_result", toolUseId: "call-1", result: "Edited book/manuscript/chapters/chapter.md." },
    { type: "tool_use", toolName: "rebuild", toolInput: {}, toolUseId: "call-2" },
    { type: "tool_result", toolUseId: "call-2", result: "Rebuild succeeded." },
    { type: "result", sessionId: "fake-session-1", success: true },
  ]);
  const handler = createPdfReviewChatHandler({ repoRoot, provider });

  const response = await handler(
    new Request("http://localhost/__chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    }),
  );

  assert.equal(response.status, 200);
  const chunks = await readSseChunks(response);
  assert.equal(chunks[0].type, "start");
  assert.deepEqual(chunks.at(-1), { type: "finish" });
  assert.ok(chunks.some((chunk) => chunk.type === "text-delta" && chunk.delta === "Je vais "));
  assert.ok(
    chunks.some(
      (chunk) => chunk.type === "tool-input-available" && chunk.toolName === "edit_file" && chunk.toolCallId === "call-1",
    ),
  );
  assert.ok(
    chunks.some(
      (chunk) =>
        chunk.type === "tool-output-available" &&
        chunk.toolCallId === "call-1" &&
        chunk.output === "Edited book/manuscript/chapters/chapter.md.",
    ),
  );
  assert.ok(chunks.some((chunk) => chunk.type === "tool-input-available" && chunk.toolName === "rebuild"));
  assert.ok(chunks.some(
    (chunk) => chunk.type === "text-delta" && chunk.delta.includes("Reconstruction du PDF terminée avec succès"),
  ));
  assert.ok(chunks.some(
    (chunk) => chunk.type === "text-delta" && chunk.delta.includes("book/manuscript/chapters/chapter.md"),
  ));

  const session = provider.sessions[0];
  assert.equal(session.options.cwd, repoRoot);
  assert.match(session.options.context, /book\/manuscript\/chapters\/\*\.md/);

  const recapDir = join(repoRoot, "book", "editorial", "chat-sessions");
  const recapFiles = await readdir(recapDir);
  assert.equal(recapFiles.length, 1);
  const recap = await readFile(join(recapDir, recapFiles[0]), "utf8");
  assert.match(recap, /Ce passage est-il clair \?/);
  assert.match(recap, /book\/manuscript\/chapters\/chapter\.md/);
  assert.match(recap, /Rebuild succeeded/);
});

test("a failed rebuild does not produce a session recap file", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([
    { type: "tool_use", toolName: "edit_file", toolInput: { path: "book/manuscript/chapters/chapter.md" }, toolUseId: "call-1" },
    { type: "tool_result", toolUseId: "call-1", result: "Edited book/manuscript/chapters/chapter.md." },
    { type: "tool_use", toolName: "rebuild", toolInput: {}, toolUseId: "call-2" },
    { type: "tool_result", toolUseId: "call-2", result: "Rebuild failed (return code 1, 12ms).\nsyntax error" },
    { type: "result", sessionId: "fake-session-1", success: false },
  ]);
  const handler = createPdfReviewChatHandler({ repoRoot, provider });

  const response = await handler(
    new Request("http://localhost/__chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    }),
  );
  await response.text();

  await assert.rejects(() => readdir(join(repoRoot, "book", "editorial", "chat-sessions")));
});

test("a provider error mid-stream surfaces as an error chunk, not a crashed response", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([{ type: "error", error: "Pi process exited unexpectedly.", code: "pi_process_exit" }]);
  const handler = createPdfReviewChatHandler({ repoRoot, provider });

  const response = await handler(
    new Request("http://localhost/__chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody()),
    }),
  );

  assert.equal(response.status, 200);
  const chunks = await readSseChunks(response);
  assert.ok(chunks.some((chunk) => chunk.type === "error" && chunk.errorText === "Pi process exited unexpectedly."));
});

test("a visual attachment is rejected: the agentic runtime doesn't forward images to Pi", async (t) => {
  const repoRoot = await createReviewRepo(t);
  const provider = fakeProvider([{ type: "text_delta", delta: "..." }]);
  const handler = createPdfReviewChatHandler({ repoRoot, provider });

  const response = await handler(
    new Request("http://localhost/__chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        requestBody({
          resource: {
            pageNumber: 1,
            visibleText: "Le monde va vite, pas nous",
            selectedText: "",
            sourceBlockIds: [TEST_SOURCE_BLOCK_ID],
            visualContext: {
              enabled: true,
              pages: [{
                pageNumber: 1,
                mediaType: "image/webp",
                filename: "pdf-review-page-1.webp",
                width: 10,
                height: 10,
                bytes: 100,
              }],
            },
          },
        }),
      ),
    }),
  );

  assert.equal(response.status, 400);
  assert.equal(provider.sessions.length, 0);
});
