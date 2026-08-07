import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { gitDiffTool, gitLogTool, ScopedToolError } from "../dist/server/ai/tools.js";

function git(repoRoot, args) {
  return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" });
}

async function makeGitRepo(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-git-tools-"));
  t.after(() => rm(repoRoot, { recursive: true, force: true }));

  const chaptersDir = join(repoRoot, "book", "manuscript", "chapters");
  const publicationDir = join(repoRoot, "book", "publication");
  await mkdir(chaptersDir, { recursive: true });
  await mkdir(publicationDir, { recursive: true });
  const chapterPath = join(chaptersDir, "01-intro.md");
  await writeFile(chapterPath, "# Intro\n\nHello world.\n", "utf8");
  await writeFile(join(publicationDir, "reader.typ"), "#set text(size: 11pt)\n", "utf8");
  await writeFile(join(repoRoot, "book", "manuscript", "chapters.txt"), "01-intro.md\n", "utf8");

  git(repoRoot, ["init", "-q"]);
  git(repoRoot, ["config", "user.email", "test@example.com"]);
  git(repoRoot, ["config", "user.name", "Test"]);
  git(repoRoot, ["add", "-A"]);
  git(repoRoot, ["commit", "-q", "-m", "premiere edition"]);

  await writeFile(join(repoRoot, "book", "manuscript", "chapters.txt"), "01-intro.md\n02-suite.md\n", "utf8");
  git(repoRoot, ["add", "-A"]);
  git(repoRoot, ["commit", "-q", "-m", "hors scope: mise a jour du sommaire"]);

  await writeFile(chapterPath, "# Intro\n\nHello world, encore.\n", "utf8");
  git(repoRoot, ["add", "-A"]);
  git(repoRoot, ["commit", "-q", "-m", "deuxieme edition"]);
  const secondCommitHash = git(repoRoot, ["rev-parse", "HEAD"]).trim();

  return { repoRoot, chapterPath, secondCommitHash };
}

test("gitLogTool only returns commits that touch the allowed scope", async (t) => {
  const { repoRoot } = await makeGitRepo(t);
  const { entries } = await gitLogTool({}, { repoRoot });
  assert.equal(entries.length, 2);
  assert.match(entries[0].subject, /deuxieme edition/);
  assert.match(entries[1].subject, /premiere edition/);
  assert.ok(entries.every((entry) => !/hors scope/.test(entry.subject)));
});

test("gitLogTool respects maxCount", async (t) => {
  const { repoRoot } = await makeGitRepo(t);
  const { entries } = await gitLogTool({ maxCount: 1 }, { repoRoot });
  assert.equal(entries.length, 1);
  assert.match(entries[0].subject, /deuxieme edition/);
});

test("gitDiffTool with no ref shows the current uncommitted diff, scoped to the allowlist", async (t) => {
  const { repoRoot, chapterPath } = await makeGitRepo(t);
  await writeFile(chapterPath, "# Intro\n\nHello world, encore, et encore.\n", "utf8");
  const { diff } = await gitDiffTool({}, { repoRoot });
  assert.match(diff, /encore, et encore/);
});

test("gitDiffTool with a ref shows that commit's diff, scoped to the allowlist", async (t) => {
  const { repoRoot, secondCommitHash } = await makeGitRepo(t);
  const { diff } = await gitDiffTool({ ref: secondCommitHash }, { repoRoot });
  assert.match(diff, /Hello world, encore\./);
  assert.doesNotMatch(diff, /02-suite\.md/);
});

test("gitDiffTool rejects a ref that looks like a git flag", async (t) => {
  const { repoRoot } = await makeGitRepo(t);
  await assert.rejects(() => gitDiffTool({ ref: "--output=/tmp/x" }, { repoRoot }), ScopedToolError);
});

test("gitDiffTool rejects a path outside the allowed scope", async (t) => {
  const { repoRoot } = await makeGitRepo(t);
  await assert.rejects(
    () => gitDiffTool({ path: "book/manuscript/chapters.txt" }, { repoRoot }),
    ScopedToolError,
  );
});

test("gitDiffTool restricted to a single allowed path only shows that file's changes", async (t) => {
  const { repoRoot, chapterPath } = await makeGitRepo(t);
  await writeFile(chapterPath, "# Intro\n\nHello world, encore, et encore.\n", "utf8");
  await writeFile(join(repoRoot, "book", "publication", "reader.typ"), "#set text(size: 12pt)\n", "utf8");
  const { diff } = await gitDiffTool({ path: "book/manuscript/chapters/01-intro.md" }, { repoRoot });
  assert.match(diff, /encore, et encore/);
  assert.doesNotMatch(diff, /12pt/);
});

test("git tools fail loudly (not silently) outside a git repository", async (t) => {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-not-git-"));
  t.after(() => rm(repoRoot, { recursive: true, force: true }));
  await assert.rejects(() => gitLogTool({}, { repoRoot }), ScopedToolError);
});
