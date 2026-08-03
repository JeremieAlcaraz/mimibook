import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serve } from "@hono/node-server";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

import { createApp } from "../dist/server/app.js";
import { createPdfReviewChatHandler } from "../dist/server/runtime.js";

const injectFailure = process.argv.includes("--inject-failure");
const fixtureRoot = await mkdtemp(join(tmpdir(), "pdf-review-cutover-"));
const toolRoot = join(fixtureRoot, "tools", "pdf-review");
const publicRoot = join(toolRoot, "public");
const sourceId = "cutover-chapter-b0001";

await mkdir(publicRoot, { recursive: true });
await mkdir(join(fixtureRoot, "book", "manuscript", "chapters"), { recursive: true });
await mkdir(join(fixtureRoot, "book", "project"), { recursive: true });
const realViewer = await readFile(new URL("../../public/index.html", import.meta.url), "utf8");
await writeFile(join(publicRoot, "index.html"), realViewer);
await writeFile(join(fixtureRoot, "book", "manuscript", "chapters", "chapter.md"), "# Fixture\n\nLe contexte Markdown canonique du cutover.\n");
await writeFile(join(fixtureRoot, "book", "project", "workflows.md"), "---\ncurrent_phase: review\n---\n\n## Phase active : review\n\nL'humain garde la validation finale.\n\n## Suite\n");
await writeFile(join(fixtureRoot, "book", "project", "voice.md"), "# book/project/voice.md — Voix\n\nDirecte et tendre.\n");
await writeFile(join(publicRoot, "source-map.json"), JSON.stringify({
  blocks: [{
    id: sourceId,
    file: "book/manuscript/chapters/chapter.md",
    line_start: 3,
    line_end: 3,
  }],
}));

const usage = {
  inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 4, text: 4, reasoning: 0 },
};
const model = new MockLanguageModelV3({
  doStream: async () => ({
    stream: simulateReadableStream({ chunks: [
      { type: "stream-start", warnings: [] },
      { type: "text-start", id: "answer" },
      { type: "text-delta", id: "answer", delta: "Réponse de cutover contextuelle." },
      { type: "text-end", id: "answer" },
      { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
    ] }),
  }),
});
const app = createApp({
  repoRoot: fixtureRoot,
  toolRoot,
  chatHandler: createPdfReviewChatHandler({ repoRoot: fixtureRoot, model }),
  runWorker: async () => ({
    returncode: 0,
    stdout: JSON.stringify({ status: "ok", pdf: "public/book.pdf", source_map: "public/source-map.json" }),
    stderr: "",
    elapsedMs: 3,
    aborted: false,
    timedOut: false,
  }),
});

let server;
try {
  const listeningPort = await new Promise((resolve) => {
    server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, ({ port }) => resolve(port));
  });
  const base = `http://127.0.0.1:${listeningPort}`;
  const viewer = await fetch(`${base}/public/index.html`);
  const viewerHtml = await viewer.text();
  assert.equal(viewer.status, 200);
  assert.match(viewerHtml, /id="annotationTab"/);
  assert.match(viewerHtml, /id="chatTab"/);

  const chat = await fetch(`${base}/__chat`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": "cutover-smoke" },
    body: JSON.stringify({
      resource: {
        pageNumber: 7,
        visibleText: "Contexte PDF borné.",
        selectedText: "passage sélectionné",
        sourceBlockIds: [sourceId],
      },
      messages: [{ id: "question", role: "user", parts: [{ type: "text", text: "Ce passage est-il clair ?" }] }],
    }),
  });
  const stream = await chat.text();
  assert.equal(chat.status, 200);
  assert.match(stream, /Réponse de cutover contextuelle/);
  assert.equal(chat.headers.get("x-request-id"), "cutover-smoke");
  assert.equal(model.doStreamCalls.length, 1);
  assert.equal(model.doStreamCalls[0].tools, undefined);
  const providerPrompt = JSON.stringify(model.doStreamCalls[0].prompt);
  assert.match(providerPrompt, /Le contexte Markdown canonique du cutover/);
  assert.match(providerPrompt, /current_phase: review/);
  assert.match(providerPrompt, new RegExp(injectFailure ? "bloc-volontairement-absent" : sourceId));

  const unknown = await fetch(`${base}/__chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      resource: { pageNumber: 7, visibleText: "x", selectedText: "", sourceBlockIds: ["unknown-b0001"] },
      messages: [{ id: "question-2", role: "user", parts: [{ type: "text", text: "Question" }] }],
    }),
  });
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, "resource_not_found");
  assert.equal(model.doStreamCalls.length, 1);

  const rebuild = await fetch(`${base}/__rebuild`, { method: "POST" });
  assert.equal(rebuild.status, 200);
  assert.equal((await rebuild.json()).status, "ok");

  console.log("PASS Hono cutover contextual smoke");
  console.log("✓ integrated viewer served Annotation and Chat modes");
  console.log("✓ bounded page context resolved to canonical Markdown before streaming");
  console.log("✓ read-only model call exposed no tools");
  console.log("✓ unknown source IDs failed before a second provider call");
  console.log("✓ rebuild remained available on the unified gateway");
} finally {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(fixtureRoot, { recursive: true, force: true });
}
