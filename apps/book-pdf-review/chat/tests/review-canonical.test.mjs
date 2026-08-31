import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

import {
  ReviewCanonicalReferenceError,
  createReviewCanonicalProvider,
} from "../dist/server/review/index.js";

const execFileAsync = promisify(execFile);

async function canonicalFixture(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-canonical-"));
  const publicRoot = join(repoRoot, "apps", "book-pdf-review", "public");
  const chaptersRoot = join(repoRoot, "book", "manuscript", "chapters");
  await mkdir(publicRoot, { recursive: true });
  await mkdir(chaptersRoot, { recursive: true });
  const pdf = Buffer.from("canonical pdf bytes");
  const chapter = "# Chapter\n\nFirst paragraph.\n\nSecond paragraph.\n";
  const sourceMap = {
    version: 3,
    repo_root: "/untrusted/local/path",
    blocks: [
      { id: "block-1", file: "book/manuscript/chapters/01.md", line_start: 1, line_end: 1 },
      { id: "block-2", file: "book/manuscript/chapters/01.md", line_start: 3, line_end: 5 },
    ],
  };
  await writeFile(join(publicRoot, "book.pdf"), pdf);
  const sourceMapBytes = Buffer.from(`${JSON.stringify(sourceMap)}\n`);
  await writeFile(join(publicRoot, "source-map.json"), sourceMapBytes);
  await writeFile(join(chaptersRoot, "01.md"), chapter);
  await execFileAsync("git", ["init", "-q"], { cwd: repoRoot });
  await execFileAsync("git", ["config", "user.email", "test@example.invalid"], { cwd: repoRoot });
  await execFileAsync("git", ["config", "user.name", "Review Test"], { cwd: repoRoot });
  await execFileAsync("git", ["add", "."], { cwd: repoRoot });
  await execFileAsync("git", ["commit", "-qm", "fixture"], { cwd: repoRoot });
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  t.after(() => rm(repoRoot, { recursive: true, force: true }));
  return { repoRoot, pdf, sourceMapBytes, gitCommit: stdout.trim() };
}

test("derives session anchors only from canonical server inputs", async (t) => {
  const fixture = await canonicalFixture(t);
  const provider = createReviewCanonicalProvider(fixture.repoRoot);
  const anchors = await provider.sessionAnchors(12);
  assert.deepEqual(anchors, {
    pdf: {
      path: "apps/book-pdf-review/public/book.pdf",
      sha256: createHash("sha256").update(fixture.pdf).digest("hex"),
      pageCount: 12,
      byteSize: fixture.pdf.length,
    },
    source: {
      gitCommit: fixture.gitCommit,
      sourceMapVersion: 3,
      sourceMapSha256: createHash("sha256").update(fixture.sourceMapBytes).digest("hex"),
    },
  });
});

test("accepts an explicit source commit when the runtime mirror has no Git metadata", async (t) => {
  const fixture = await canonicalFixture(t);
  await rm(join(fixture.repoRoot, ".git"), { recursive: true, force: true });
  const sourceCommit = "a".repeat(40);
  const provider = createReviewCanonicalProvider(fixture.repoRoot, undefined, undefined, sourceCommit);
  const anchors = await provider.sessionAnchors(12);
  assert.equal(anchors.source.gitCommit, sourceCommit);
});

test("reconstructs source files and lines from canonical block IDs", async (t) => {
  const fixture = await canonicalFixture(t);
  const provider = createReviewCanonicalProvider(fixture.repoRoot);
  assert.deepEqual(await provider.sourceCandidate({
    score: 0.91,
    matchType: "multi_block",
    blockIds: ["block-1", "block-2"],
  }), {
    file: "book/manuscript/chapters/01.md",
    lineStart: 1,
    lineEnd: 5,
    score: 0.91,
    matchType: "multi_block",
    blockIds: ["block-1", "block-2"],
  });
  await assert.rejects(() => provider.sourceCandidate({
    score: 1,
    matchType: "single_block",
    blockIds: ["unknown-block"],
  }), ReviewCanonicalReferenceError);
});

test("rejects canonical source-map paths outside manuscript chapters", async (t) => {
  const fixture = await canonicalFixture(t);
  const sourceMapPath = join(fixture.repoRoot, "apps", "book-pdf-review", "public", "source-map.json");
  await writeFile(sourceMapPath, JSON.stringify({
    version: 3,
    blocks: [{ id: "escape", file: "book/project/workflows.md", line_start: 1, line_end: 1 }],
  }));
  const provider = createReviewCanonicalProvider(fixture.repoRoot);
  await assert.rejects(() => provider.sourceCandidate({
    score: 1,
    matchType: "single_block",
    blockIds: ["escape"],
  }), ReviewCanonicalReferenceError);
});
