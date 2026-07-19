import assert from "node:assert/strict";
import test from "node:test";

import { prepareAiSdkChat } from "@jeremie/chat-ai-sdk";

import { createPdfReviewRuntime } from "../dist/server/runtime.js";

const repoRoot = new URL("../../../..", import.meta.url).pathname.replace(/\/$/, "");

test("review runtime prepares canonical read-only context without tools", async () => {
  const runtime = createPdfReviewRuntime(repoRoot);
  const prepared = await prepareAiSdkChat({
    runtime,
    request: {
      actor: { id: "local-reviewer" },
      resource: {
        pageNumber: 1,
        visibleText: "Le monde va vite, pas nous",
        selectedText: "Le monde va vite",
        sourceBlockIds: ["00-avant-propos-remerciements-b0001"],
      },
      messages: [{ id: "question-1", role: "user", parts: [{ type: "text", text: "Ce passage est-il clair ?" }] }],
    },
  });
  assert.deepEqual(prepared.tools, {});
  assert.deepEqual(prepared.prepared.tools, {});
  assert.match(prepared.prepared.systemPrompt, /phase active est review/);
  assert.match(prepared.prepared.systemPrompt, /Tu ne modifies aucun fichier/);
  assert.match(prepared.prepared.systemPrompt, /00-avant-propos-remerciements-b0001/);
  assert.match(prepared.prepared.systemPrompt, /# Remerciements/);
  assert.doesNotMatch(prepared.prepared.systemPrompt, /book\/manuscript\/chapters/);
});
