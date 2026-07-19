import assert from "node:assert/strict";
import test from "node:test";

import { prepareAiSdkChat } from "@jeremie/chat-ai-sdk";

import { createPdfReviewRuntime } from "../dist/server/runtime.js";
import { createReviewRepo, TEST_SOURCE_BLOCK_ID } from "./fixtures/review-repo.mjs";

test("review runtime prepares canonical read-only context without tools", async (t) => {
  const runtime = createPdfReviewRuntime(await createReviewRepo(t));
  const prepared = await prepareAiSdkChat({
    runtime,
    request: {
      actor: { id: "local-reviewer" },
      resource: {
        pageNumber: 1,
        visibleText: "Le monde va vite, pas nous",
        selectedText: "Le monde va vite",
        sourceBlockIds: [TEST_SOURCE_BLOCK_ID],
      },
      messages: [{ id: "question-1", role: "user", parts: [{ type: "text", text: "Ce passage est-il clair ?" }] }],
    },
  });
  assert.deepEqual(prepared.tools, {});
  assert.deepEqual(prepared.prepared.tools, {});
  assert.match(prepared.prepared.systemPrompt, /phase active est review/);
  assert.match(prepared.prepared.systemPrompt, /Tu ne modifies aucun fichier/);
  assert.match(prepared.prepared.systemPrompt, new RegExp(TEST_SOURCE_BLOCK_ID));
  assert.match(prepared.prepared.systemPrompt, /Texte Markdown canonique/);
  assert.doesNotMatch(prepared.prepared.systemPrompt, /book\/manuscript\/chapters/);
});
