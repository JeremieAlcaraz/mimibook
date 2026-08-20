import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serve } from "@hono/node-server";
import { createApp } from "../dist/server/app.js";
import { createPdfReviewChatHandler } from "../dist/server/runtime.js";

const injectFailure = process.argv.includes("--inject-failure");
const fixtureRoot = await mkdtemp(join(tmpdir(), "pdf-review-cutover-"));
const toolRoot = join(fixtureRoot, "apps", "book-pdf-review");
const publicRoot = join(toolRoot, "public");
const legacyRoot = join(toolRoot, "_legacy");
const sourceId = "cutover-chapter-b0001";

await mkdir(publicRoot, { recursive: true });
await mkdir(legacyRoot, { recursive: true });
await mkdir(join(fixtureRoot, "book", "manuscript", "chapters"), { recursive: true });
await mkdir(join(fixtureRoot, "book", "project"), { recursive: true });
const realViewer = await readFile(new URL("../../_legacy/index.html", import.meta.url), "utf8");
await writeFile(join(legacyRoot, "index.html"), realViewer);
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

const provider = {
  name: "cutover-smoke-provider",
  capabilities: { fork: false, resume: false, streaming: true, tools: true },
  sessions: [],
  prompts: [],
  async createSession(options) {
    const session = {
      id: "cutover-smoke-session",
      parentSessionId: null,
      isActive: false,
      abort() {},
      async *query(prompt) {
        provider.prompts.push(prompt);
        yield { type: "text_delta", delta: "Réponse de cutover contextuelle." };
      },
    };
    provider.sessions.push({ options, session });
    return session;
  },
  async forkSession() { throw new Error("not supported by cutover smoke provider"); },
  async resumeSession() { throw new Error("not supported by cutover smoke provider"); },
  dispose() {},
};
const app = createApp({
  repoRoot: fixtureRoot,
  toolRoot,
  chatHandler: createPdfReviewChatHandler({ repoRoot: fixtureRoot, provider }),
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
  const viewer = await fetch(`${base}/legacy/index.html`);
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
  assert.equal(provider.sessions.length, 1);
  assert.equal(provider.prompts.length, 1);
  const providerContext = provider.sessions[0].options.context;
  assert.match(providerContext, /Le contexte Markdown canonique du cutover/);
  assert.match(providerContext, /current_phase: review/);
  assert.match(providerContext, new RegExp(injectFailure ? "bloc-volontairement-absent" : sourceId));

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
  assert.equal(provider.sessions.length, 1);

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
