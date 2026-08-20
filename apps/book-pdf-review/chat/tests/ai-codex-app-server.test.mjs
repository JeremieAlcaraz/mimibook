import assert from "node:assert/strict";
import test from "node:test";

import { CodexSDKProvider, mapCodexEvent } from "../dist/server/ai/providers/codex-app-server.js";
import { createProvider } from "../dist/server/ai/provider.js";

test("provider exposes the expected name and capabilities (no custom tools in this cut)", () => {
  const provider = new CodexSDKProvider({ type: "codex-sdk" });
  assert.equal(provider.name, "codex-sdk");
  assert.deepEqual(provider.capabilities, { fork: false, resume: false, streaming: true, tools: false });
});

test("forkSession and resumeSession are explicitly unsupported", async () => {
  const provider = new CodexSDKProvider({ type: "codex-sdk" });
  await assert.rejects(() => provider.forkSession(), /not supported/);
  await assert.rejects(() => provider.resumeSession(), /not supported/);
});

test("registered under provider.ts's factory registry as codex-sdk", async () => {
  const provider = await createProvider({ type: "codex-sdk" });
  assert.equal(provider.name, "codex-sdk");
});

test("mapCodexEvent maps a completed agent_message item to text_delta", () => {
  const messages = mapCodexEvent(
    { type: "item.completed", item: { id: "1", type: "agent_message", text: "Bonjour." } },
    "thread-1",
  );
  assert.deepEqual(messages, [{ type: "text_delta", delta: "Bonjour." }]);
});

test("mapCodexEvent maps a completed error item to an error message", () => {
  const messages = mapCodexEvent(
    { type: "item.completed", item: { id: "1", type: "error", message: "boom" } },
    "thread-1",
  );
  assert.deepEqual(messages, [{ type: "error", error: "boom", code: "provider_error" }]);
});

test("mapCodexEvent ignores other item types (no custom tools to surface in this cut)", () => {
  const messages = mapCodexEvent(
    {
      type: "item.completed",
      item: { id: "1", type: "command_execution", command: "ls", aggregated_output: "", status: "completed" },
    },
    "thread-1",
  );
  assert.deepEqual(messages, []);
});

test("mapCodexEvent maps turn.completed to a result message carrying the session id", () => {
  const messages = mapCodexEvent(
    { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } },
    "thread-42",
  );
  assert.deepEqual(messages, [{ type: "result", sessionId: "thread-42", success: true }]);
});

test("mapCodexEvent maps turn.failed to an error message", () => {
  const messages = mapCodexEvent({ type: "turn.failed", error: { message: "network error" } }, "thread-1");
  assert.deepEqual(messages, [{ type: "error", error: "network error", code: "provider_error" }]);
});

test("mapCodexEvent maps a top-level stream error", () => {
  const messages = mapCodexEvent({ type: "error", message: "fatal" }, "thread-1");
  assert.deepEqual(messages, [{ type: "error", error: "fatal", code: "provider_error" }]);
});

test("mapCodexEvent ignores event types we don't render", () => {
  const messages = mapCodexEvent({ type: "thread.started", thread_id: "thread-1" }, "thread-1");
  assert.deepEqual(messages, []);
});
