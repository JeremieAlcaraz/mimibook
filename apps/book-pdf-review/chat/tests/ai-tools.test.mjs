import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { editFileTool, readFileTool, rebuildTool, ScopedToolError } from "../dist/server/ai/tools.js";

async function makeScopedRepo(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-tools-"));
  t.after(() => import("node:fs/promises").then(({ rm }) => rm(repoRoot, { recursive: true, force: true })));

  const chaptersDir = join(repoRoot, "book", "manuscript", "chapters");
  const publicationDir = join(repoRoot, "book", "publication");
  await mkdir(chaptersDir, { recursive: true });
  await mkdir(publicationDir, { recursive: true });
  await writeFile(join(chaptersDir, "01-intro.md"), "# Intro\n\nHello world.\n", "utf8");
  await writeFile(join(publicationDir, "reader.typ"), "#set text(size: 11pt)\n", "utf8");
  await mkdir(join(repoRoot, "book", "manuscript"), { recursive: true });
  await writeFile(join(repoRoot, "book", "manuscript", "chapters.txt"), "01-intro.md\n", "utf8");

  return repoRoot;
}

const nodeCommand = (source) => ({ executable: process.execPath, args: ["-e", source] });

test("readFileTool reads a file inside the allowed chapters scope", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const { content } = await readFileTool({ path: "book/manuscript/chapters/01-intro.md" }, { repoRoot });
  assert.match(content, /Hello world\./);
});

test("readFileTool reads the allowed reader.typ file", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const { content } = await readFileTool({ path: "book/publication/reader.typ" }, { repoRoot });
  assert.match(content, /#set text/);
});

test("rejects a traversal attempt that escapes the repo root", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  await assert.rejects(
    () => readFileTool({ path: "book/manuscript/chapters/../../../../etc/passwd" }, { repoRoot }),
    ScopedToolError,
  );
});

test("rejects an absolute path", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  await assert.rejects(() => readFileTool({ path: "/etc/passwd" }, { repoRoot }), ScopedToolError);
});

test("rejects a symlink inside the chapter allowlist before reading or writing its target", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const outside = join(repoRoot, "outside.md");
  await writeFile(outside, "protected\n", "utf8");
  const link = join(repoRoot, "book", "manuscript", "chapters", "linked.md");
  await symlink(outside, link);
  await assert.rejects(() => readFileTool({ path: "book/manuscript/chapters/linked.md" }, { repoRoot }), ScopedToolError);
  await assert.rejects(
    () => editFileTool({ path: "book/manuscript/chapters/linked.md", oldString: "protected", newString: "changed" }, { repoRoot }),
    ScopedToolError,
  );
  assert.equal(await readFile(outside, "utf8"), "protected\n");
});

test("rejects editing a file outside the allowlist even though it is inside the repo", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  await assert.rejects(
    () => editFileTool({ path: "book/manuscript/chapters.txt", oldString: "01-intro.md", newString: "x" }, { repoRoot }),
    ScopedToolError,
  );
  const untouched = await readFile(join(repoRoot, "book", "manuscript", "chapters.txt"), "utf8");
  assert.equal(untouched, "01-intro.md\n");
});

test("edit_file fails loudly when oldString is not found", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  await assert.rejects(
    () =>
      editFileTool(
        { path: "book/manuscript/chapters/01-intro.md", oldString: "does not exist", newString: "x" },
        { repoRoot },
      ),
    (error) => {
      assert.ok(error instanceof ScopedToolError);
      assert.match(error.message, /was not found/);
      return true;
    },
  );
});

test("edit_file fails loudly when oldString is ambiguous, and applies no change", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const path = join(repoRoot, "book", "manuscript", "chapters", "01-intro.md");
  await writeFile(path, "Hello world. Hello world.\n", "utf8");

  await assert.rejects(
    () =>
      editFileTool(
        { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Hi." },
        { repoRoot },
      ),
    (error) => {
      assert.ok(error instanceof ScopedToolError);
      assert.match(error.message, /ambiguous/);
      return true;
    },
  );
  const untouched = await readFile(path, "utf8");
  assert.equal(untouched, "Hello world. Hello world.\n");
});

test("edit_file applies a valid, unique replacement exactly", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const path = join(repoRoot, "book", "manuscript", "chapters", "01-intro.md");

  const result = await editFileTool(
    { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Bonjour le monde." },
    { repoRoot },
  );

  assert.deepEqual(result, { path: "book/manuscript/chapters/01-intro.md" });
  const updated = await readFile(path, "utf8");
  assert.equal(updated, "# Intro\n\nBonjour le monde.\n");
});

test("edit_file records proposal evidence only after a successful write", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  await editFileTool(
    { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "Isolated revision." },
    {
      repoRoot,
      proposalLifecycle: {
        authorizeEdit: async () => { events.push("authorize"); },
        recordEdit: async () => { events.push("edit"); },
        startRebuild: async () => {},
        finishRebuild: async () => {},
      },
    },
  );
  assert.deepEqual(events, ["authorize", "edit"]);
});

test("edit_file cannot write after proposal authorization is refused", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  await assert.rejects(
    () => editFileTool(
      { path: "book/manuscript/chapters/01-intro.md", oldString: "Hello world.", newString: "forbidden" },
      {
        repoRoot,
        proposalLifecycle: {
          authorizeEdit: async () => { throw new Error("proposal is not editable"); },
          recordEdit: async () => { throw new Error("must not run"); },
          startRebuild: async () => {},
          finishRebuild: async () => {},
        },
      },
    ),
    /not editable/,
  );
  assert.match(await readFile(join(repoRoot, "book", "manuscript", "chapters", "01-intro.md"), "utf8"), /Hello world/);
});

test("rebuild brackets the worker with proposal lifecycle evidence", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  const result = await rebuildTool(
    { command: nodeCommand('console.log("rebuilt")') },
    {
      repoRoot,
      proposalLifecycle: {
        authorizeEdit: async () => {},
        recordEdit: async () => {},
        startRebuild: async () => { events.push("start"); },
        finishRebuild: async (worker) => { events.push(`finish:${worker.returncode}`); },
      },
    },
  );
  assert.equal(result.returncode, 0);
  assert.deepEqual(events, ["start", "finish:0"]);
});

test("rebuild records a failed proposal when the worker cannot start", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const events = [];
  await assert.rejects(
    () => rebuildTool(
      { command: { executable: join(repoRoot, "missing-worker"), args: [] } },
      {
        repoRoot,
        proposalLifecycle: {
          authorizeEdit: async () => {},
          recordEdit: async () => {},
          startRebuild: async () => { events.push("start"); },
          finishRebuild: async (result) => { events.push(`finish:${result.returncode}`); },
        },
      },
    ),
  );
  assert.deepEqual(events, ["start", "finish:1"]);
});

test("rebuild reports the result of the underlying worker process", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const result = await rebuildTool(
    { command: nodeCommand('console.log("rebuilt"); console.error("warn")') },
    { repoRoot },
  );
  assert.equal(result.returncode, 0);
  assert.equal(result.stdout, "rebuilt\n");
  assert.equal(result.stderr, "warn\n");
  assert.equal(result.timedOut, false);
});

test("rebuild reports a non-zero return code without throwing", async (t) => {
  const repoRoot = await makeScopedRepo(t);
  const result = await rebuildTool(
    { command: nodeCommand("process.exit(2)") },
    { repoRoot },
  );
  assert.equal(result.returncode, 2);
});
