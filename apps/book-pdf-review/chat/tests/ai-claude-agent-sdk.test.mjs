import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildClaudeTools, ClaudeAgentSDKProvider } from "../dist/server/ai/providers/claude-agent-sdk.js";
import { createProvider } from "../dist/server/ai/provider.js";

async function makeScopedRepo(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-claude-"));
  t.after(() => import("node:fs/promises").then(({ rm }) => rm(repoRoot, { recursive: true, force: true })));
  const chaptersDir = join(repoRoot, "book", "manuscript", "chapters");
  await mkdir(chaptersDir, { recursive: true });
  await writeFile(join(chaptersDir, "01-intro.md"), "# Intro\n\nHello world.\n", "utf8");
  return repoRoot;
}

test("provider exposes the expected name and capabilities", () => {
  const provider = new ClaudeAgentSDKProvider({ type: "claude-agent-sdk" });
  assert.equal(provider.name, "claude-agent-sdk");
  assert.deepEqual(provider.capabilities, { fork: false, resume: false, streaming: true, tools: true });
});

test("forkSession and resumeSession are explicitly unsupported", async () => {
  const provider = new ClaudeAgentSDKProvider({ type: "claude-agent-sdk" });
  await assert.rejects(() => provider.forkSession(), /not supported/);
  await assert.rejects(() => provider.resumeSession(), /not supported/);
});

test("registered under provider.ts's factory registry as claude-agent-sdk", async () => {
  const provider = await createProvider({ type: "claude-agent-sdk" });
  assert.equal(provider.name, "claude-agent-sdk");
});

test("buildClaudeTools exposes exactly read_file, edit_file, rebuild, git_log, git_diff", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildClaudeTools(repoRoot, () => {});
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ["edit_file", "git_diff", "git_log", "read_file", "rebuild"],
  );
});

test("the read_file tool delegates to T03's scoped read_file and emits tool_use/tool_result", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  const tools = buildClaudeTools(repoRoot, (event) => events.push(event));
  const readFileTool = tools.find((tool) => tool.name === "read_file");

  const result = await readFileTool.handler({ path: "book/manuscript/chapters/01-intro.md" }, undefined);
  assert.match(result.content[0].text, /Hello world\./);
  assert.equal(events.length, 2);
  assert.equal(events[0].type, "tool_use");
  assert.equal(events[0].toolName, "read_file");
  assert.equal(events[1].type, "tool_result");
  assert.equal(events[1].toolUseId, events[0].toolUseId);
  assert.match(events[1].result, /Hello world\./);
});

test("the edit_file tool enforces T03's allowlist, not just Claude's own judgment", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  const tools = buildClaudeTools(repoRoot, (event) => events.push(event));
  const editFileTool = tools.find((tool) => tool.name === "edit_file");

  const outsideScope = await editFileTool.handler({ path: "../../etc/passwd", oldString: "root", newString: "x" }, undefined);
  assert.equal(outsideScope.isError, true);
  assert.match(outsideScope.content[0].text, /escapes the repository root|outside the allowed scope/);
  assert.equal(events.at(-1).result.startsWith("[Error]"), true);

  const result = await editFileTool.handler(
    { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Bonjour." },
    undefined,
  );
  assert.match(result.content[0].text, /Edited book\/manuscript\/chapters\/01-intro\.md/);
  const updated = await readFile(join(repoRoot, "book", "manuscript", "chapters", "01-intro.md"), "utf8");
  assert.equal(updated, "# Intro\n\nBonjour.\n");
});

test("the edit_file MCP tool forwards proposal lifecycle guards", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  const tools = buildClaudeTools(repoRoot, () => {}, {
    repoRoot,
    proposalLifecycle: {
      authorizeEdit: async () => { events.push("authorize"); },
      recordEdit: async () => { events.push("record"); },
      startRebuild: async () => {},
      finishRebuild: async () => {},
    },
  });
  const edit = tools.find((tool) => tool.name === "edit_file");
  await edit.handler({ path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Scoped." }, undefined);
  assert.deepEqual(events, ["authorize", "record"]);
});

test("the rebuild tool reports the underlying worker result", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildClaudeTools(repoRoot, () => {});
  const rebuildTool = tools.find((tool) => tool.name === "rebuild");

  const result = await rebuildTool.handler({}, undefined);
  assert.match(result.content[0].text, /Rebuild (succeeded|failed) \(return code -?\d+, \d+ms\)\./);
});

test("git_log and git_diff are read-only and restricted to the allowed scope", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const tools = buildClaudeTools(repoRoot, () => {});
  const gitLogTool = tools.find((tool) => tool.name === "git_log");
  const gitDiffTool = tools.find((tool) => tool.name === "git_diff");

  const outsideScope = await gitDiffTool.handler({ path: "../../etc/passwd" }, undefined);
  assert.equal(outsideScope.isError, true);

  // Not a git repository yet: fails loudly, not silently.
  const log = await gitLogTool.handler({}, undefined);
  assert.equal(log.isError, true);
});
