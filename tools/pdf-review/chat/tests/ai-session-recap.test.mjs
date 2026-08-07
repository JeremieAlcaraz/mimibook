import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { writeSessionRecap } from "../dist/server/ai/session-recap.js";

async function tempRepo(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-recap-"));
  t.after(() => rm(repoRoot, { recursive: true, force: true }));
  return repoRoot;
}

test("writes a recap file under book/editorial/chat-sessions with the expected content", async (t) => {
  const repoRoot = await tempRepo(t);
  const filePath = await writeSessionRecap({
    repoRoot,
    request: "Augmente la police de 11pt à 12pt",
    editedPaths: ["book/manuscript/chapters/01-intro.md", "book/publication/reader.typ"],
    rebuildResult: "Rebuild succeeded (return code 0, 42ms).\n",
    now: new Date("2026-08-07T10:00:00.000Z"),
  });

  const dir = join(repoRoot, "book", "editorial", "chat-sessions");
  const files = await readdir(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^2026-08-07-augmente-la-police-de-11pt-a-12pt/);
  assert.equal(filePath, join(dir, files[0]));

  const content = await readFile(filePath, "utf8");
  assert.match(content, /Augmente la police de 11pt à 12pt/);
  assert.match(content, /book\/manuscript\/chapters\/01-intro\.md/);
  assert.match(content, /book\/publication\/reader\.typ/);
  assert.match(content, /Rebuild succeeded/);
});

test("lists no files when nothing was edited", async (t) => {
  const repoRoot = await tempRepo(t);
  const filePath = await writeSessionRecap({
    repoRoot,
    request: "Est-ce clair ?",
    editedPaths: [],
    rebuildResult: "Rebuild succeeded (return code 0, 10ms).\n",
    now: new Date("2026-08-07T10:00:00.000Z"),
  });
  const content = await readFile(filePath, "utf8");
  assert.match(content, /Aucun fichier édité/);
});

test("two recaps on the same day with the same request get distinct filenames", async (t) => {
  const repoRoot = await tempRepo(t);
  const now = new Date("2026-08-07T10:00:00.000Z");
  const first = await writeSessionRecap({ repoRoot, request: "Corrige la faute", editedPaths: [], rebuildResult: "Rebuild succeeded (return code 0, 1ms).\n", now });
  const second = await writeSessionRecap({
    repoRoot,
    request: "Corrige la faute",
    editedPaths: [],
    rebuildResult: "Rebuild succeeded (return code 0, 1ms).\n",
    now: new Date(now.getTime() + 1),
  });
  assert.notEqual(first, second);
});
