import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildCustomTools, mapPiCodingAgentEvent, PiCodingAgentProvider } from "../dist/server/ai/providers/pi-coding-agent.js";
import { createProvider, registerProviderFactory } from "../dist/server/ai/provider.js";

async function makeScopedRepo(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-pi-"));
  t.after(() => import("node:fs/promises").then(({ rm }) => rm(repoRoot, { recursive: true, force: true })));
  const chaptersDir = join(repoRoot, "book", "manuscript", "chapters");
  await mkdir(chaptersDir, { recursive: true });
  await writeFile(join(chaptersDir, "01-intro.md"), "# Intro\n\nHello world.\n", "utf8");
  return repoRoot;
}

const dummyCtx = {};

test("provider exposes the expected name and capabilities", () => {
  const provider = new PiCodingAgentProvider({ type: "pi-coding-agent" });
  assert.equal(provider.name, "pi-coding-agent");
  assert.deepEqual(provider.capabilities, { fork: false, resume: false, streaming: true, tools: true });
});

test("forkSession and resumeSession are explicitly unsupported", async () => {
  const provider = new PiCodingAgentProvider({ type: "pi-coding-agent" });
  await assert.rejects(() => provider.forkSession(), /does not support session forking/);
  await assert.rejects(() => provider.resumeSession(), /does not support session resuming/);
});

test("registered under provider.ts's factory registry as pi-coding-agent", async () => {
  // Importing pi-coding-agent.js runs its module-level registerProviderFactory call.
  const provider = await createProvider({ type: "pi-coding-agent" });
  assert.equal(provider.name, "pi-coding-agent");
});

test("buildCustomTools exposes exactly read_file, edit_file, rebuild, git_log, git_diff", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildCustomTools(repoRoot);
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ["edit_file", "git_diff", "git_log", "read_file", "rebuild"],
  );
});

test("the read_file custom tool delegates to T03's scoped read_file", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildCustomTools(repoRoot);
  const readFileTool = tools.find((tool) => tool.name === "read_file");

  const result = await readFileTool.execute("call-1", { path: "book/manuscript/chapters/01-intro.md" }, undefined, undefined, dummyCtx);
  assert.match(result.content[0].text, /Hello world\./);
});

test("the edit_file custom tool enforces T03's allowlist, not just Pi's own judgment", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildCustomTools(repoRoot);
  const editFileTool = tools.find((tool) => tool.name === "edit_file");

  await assert.rejects(() =>
    editFileTool.execute(
      "call-1",
      { path: "../../etc/passwd", oldString: "root", newString: "x" },
      undefined,
      undefined,
      dummyCtx,
    ),
  );

  const result = await editFileTool.execute(
    "call-2",
    { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Bonjour." },
    undefined,
    undefined,
    dummyCtx,
  );
  assert.match(result.content[0].text, /Edited book\/manuscript\/chapters\/01-intro\.md/);
  const updated = await readFile(join(repoRoot, "book", "manuscript", "chapters", "01-intro.md"), "utf8");
  assert.equal(updated, "# Intro\n\nBonjour.\n");
});

test("the edit_file custom tool forwards proposal lifecycle guards", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  const lifecycle = {
    authorizeEdit: async () => { events.push("authorize"); },
    recordEdit: async () => { events.push("record"); },
    startRebuild: async () => {},
    finishRebuild: async () => {},
  };
  const edit = buildCustomTools(repoRoot, undefined, lifecycle).find((tool) => tool.name === "edit_file");
  await edit.execute("call", { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Scoped." }, undefined, undefined, dummyCtx);
  assert.deepEqual(events, ["authorize", "record"]);
});

test("the rebuild custom tool reports the underlying worker result", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildCustomTools(repoRoot);
  const rebuildTool = tools.find((tool) => tool.name === "rebuild");

  const result = await rebuildTool.execute(
    "call-1",
    {},
    undefined,
    undefined,
    dummyCtx,
    // Note: rebuild always runs the real default rebuild command in this
    // wrapper; this test only checks the shape of a (likely failing, in a
    // throwaway repoRoot with no Python worker) result, not a successful
    // rebuild.
  );
  assert.match(result.content[0].text, /Rebuild (succeeded|failed) \(return code -?\d+, \d+ms\)\./);
});

test("mapPiCodingAgentEvent maps text_delta from message_update", () => {
  const messages = mapPiCodingAgentEvent(
    { type: "message_update", message: {}, assistantMessageEvent: { type: "text_delta", delta: "hi" } },
    "session-1",
  );
  assert.deepEqual(messages, [{ type: "text_delta", delta: "hi" }]);
});

test("mapPiCodingAgentEvent maps tool_execution_start to tool_use", () => {
  const messages = mapPiCodingAgentEvent(
    { type: "tool_execution_start", toolCallId: "call-1", toolName: "edit_file", args: { path: "x" } },
    "session-1",
  );
  assert.deepEqual(messages, [{ type: "tool_use", toolName: "edit_file", toolInput: { path: "x" }, toolUseId: "call-1" }]);
});

test("mapPiCodingAgentEvent extracts our AgentToolResult's text content on tool_execution_end", () => {
  const messages = mapPiCodingAgentEvent(
    {
      type: "tool_execution_end",
      toolCallId: "call-1",
      toolName: "read_file",
      result: { content: [{ type: "text", text: "file contents" }], details: undefined },
      isError: false,
    },
    "session-1",
  );
  assert.deepEqual(messages, [{ type: "tool_result", toolUseId: "call-1", result: "file contents" }]);
});

test("mapPiCodingAgentEvent marks a failing tool_execution_end as an error", () => {
  const messages = mapPiCodingAgentEvent(
    {
      type: "tool_execution_end",
      toolCallId: "call-1",
      toolName: "edit_file",
      result: { content: [{ type: "text", text: "oldString was not found" }], details: undefined },
      isError: true,
    },
    "session-1",
  );
  assert.deepEqual(messages, [{ type: "tool_result", toolUseId: "call-1", result: "[Error] oldString was not found" }]);
});

test("mapPiCodingAgentEvent surfaces provider errors instead of returning a blank answer", () => {
  const messages = mapPiCodingAgentEvent({
    type: "message_end",
    message: { role: "assistant", content: [], stopReason: "error", errorMessage: "401 authentication failed" },
  }, "session-42");
  assert.deepEqual(messages, [{ type: "error", error: "401 authentication failed", code: "provider_error" }]);
});

test("mapPiCodingAgentEvent maps agent_end to a result message carrying the session id", () => {
  const messages = mapPiCodingAgentEvent({ type: "agent_end", messages: [], willRetry: false }, "session-42");
  assert.deepEqual(messages, [{ type: "result", sessionId: "session-42", success: true }]);
});

test("mapPiCodingAgentEvent ignores event types we don't render", () => {
  const messages = mapPiCodingAgentEvent({ type: "agent_start" }, "session-1");
  assert.deepEqual(messages, []);
});
