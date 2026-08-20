import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Hono } from "hono";

import { createApp } from "../dist/server/app.js";

async function fixture(t) {
  const repoRoot = await mkdtemp(join(tmpdir(), "pdf-review-gateway-"));
  const toolRoot = join(repoRoot, "apps", "book-pdf-review");
  await mkdir(join(toolRoot, "public"), { recursive: true });
  await mkdir(join(toolRoot, "_legacy"), { recursive: true });
  await writeFile(join(toolRoot, "_legacy", "index.html"), "<!doctype html><title>fixture</title>\n");
  await writeFile(join(toolRoot, "public", "asset.txt"), "public asset\n");
  await mkdir(join(toolRoot, "scripts"));
  await writeFile(join(toolRoot, "scripts", "private.py"), "do not serve\n");
  t.after(() => rm(repoRoot, { recursive: true, force: true }));
  return { repoRoot, toolRoot };
}

function workerResult(overrides = {}) {
  return {
    returncode: 0,
    stdout: '{"status":"ok","pdf":"public/book.pdf"}',
    stderr: "",
    elapsedMs: 12,
    aborted: false,
    timedOut: false,
    ...overrides,
  };
}

test("health and unknown routes are explicit", async (t) => {
  const paths = await fixture(t);
  const app = createApp(paths);
  const health = await app.request("http://localhost/__health");
  assert.deepEqual(await health.json(), { status: "ok", service: "pdf-review-gateway" });
  assert.equal((await app.request("http://localhost/__workspace-health")).status, 404);
  const unavailable = await app.request("http://localhost/__chat", { method: "POST" });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, "chat_unavailable");
});

test("review routes mount only when the typed Review API is configured", async (t) => {
  const paths = await fixture(t);
  assert.equal((await createApp(paths).request("http://localhost/__review/capabilities")).status, 404);

  const reviewApi = new Hono();
  reviewApi.get("/capabilities", (context) => context.json({ data: { schemaVersion: 1 } }));
  const response = await createApp({ ...paths, reviewApi })
    .request("http://localhost/__review/capabilities");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { data: { schemaVersion: 1 } });
});

test("chat capabilities keep visual input explicit and bounded", async (t) => {
  const paths = await fixture(t);
  const unavailable = await createApp(paths).request("http://localhost/__chat-capabilities");
  assert.deepEqual(await unavailable.json(), {
    chat: false,
    visual_input: false,
    visual_limits: {
      max_files: 1,
      max_bytes: 200000,
      max_width: 900,
      max_height: 1200,
      media_type: "image/webp",
    },
    providers: [],
  });

  const enabled = await createApp({
    ...paths,
    chatHandler: async () => new Response("stream"),
    chatVisualInput: true,
    chatCapabilities: { providers: [{ id: "pi-coding-agent", label: "Pi", models: [] }] },
  }).request("http://localhost/__chat-capabilities");
  const enabledPayload = await enabled.json();
  assert.equal(enabledPayload.visual_input, true);
  assert.deepEqual(enabledPayload.providers, [{ id: "pi-coding-agent", label: "Pi", models: [] }]);
});

test("chat route delegates the untouched Web request to the portable handler", async (t) => {
  const paths = await fixture(t);
  let received;
  const app = createApp({
    ...paths,
    chatHandler: async (request) => {
      received = request;
      return new Response("stream", { headers: { "content-type": "text/event-stream" } });
    },
  });
  const response = await app.request("http://localhost/__chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": "review-53" },
    body: JSON.stringify({ resource: {}, messages: [] }),
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "stream");
  assert.equal(received.headers.get("x-request-id"), "review-53");
});

test("gateway shutdown cancellation reaches the chat handler", async (t) => {
  const paths = await fixture(t);
  const shutdown = new AbortController();
  let receivedSignal;
  const app = createApp({
    ...paths,
    shutdownSignal: shutdown.signal,
    chatHandler: async (request) => {
      receivedSignal = request.signal;
      return new Response("stream");
    },
  });
  const response = await app.request("http://localhost/__chat", { method: "POST" });
  assert.equal(response.status, 200);
  shutdown.abort();
  assert.equal(receivedSignal.aborted, true);
});

test("static serving is limited to public assets and ignores cache-busting queries", async (t) => {
  const paths = await fixture(t);
  const app = createApp(paths);
  const index = await app.request("http://localhost/legacy/index.html?pdfBust=123");
  assert.equal(index.status, 200);
  assert.match(index.headers.get("content-type") ?? "", /^text\/html/);
  assert.match(await index.text(), /fixture/);
  const publicAsset = await app.request("http://localhost/public/asset.txt?revision=current");
  assert.equal(publicAsset.status, 200);
  assert.equal(publicAsset.headers.get("cache-control"), "no-store");
  assert.equal((await app.request("http://localhost/public/missing.txt")).status, 404);
  assert.equal((await app.request("http://localhost/scripts/private.py")).status, 404);
  assert.equal((await app.request("http://localhost/public/../scripts/private.py")).status, 404);
});

test("T14: '/' is unrouted when webappRoot is absent (today's legacy default)", async (t) => {
  const paths = await fixture(t);
  const app = createApp(paths);
  assert.equal((await app.request("http://localhost/")).status, 404);
  assert.equal((await app.request("http://localhost/assets/index.js")).status, 404);
});

test("T14: webappRoot serves the built webapp's index.html at '/' and its bundle at /assets/*", async (t) => {
  const paths = await fixture(t);
  const webappRoot = join(paths.repoRoot, "apps", "book-pdf-review", "public-webapp");
  await mkdir(join(webappRoot, "assets"), { recursive: true });
  await writeFile(join(webappRoot, "index.html"), "<!doctype html><title>webapp</title>\n");
  await writeFile(join(webappRoot, "assets", "index.js"), "console.log('webapp bundle');\n");

  const app = createApp({ ...paths, webappRoot });
  const index = await app.request("http://localhost/");
  assert.equal(index.status, 200);
  assert.match(index.headers.get("content-type") ?? "", /^text\/html/);
  assert.match(await index.text(), /webapp/);

  const asset = await app.request("http://localhost/assets/index.js");
  assert.equal(asset.status, 200);
  assert.match(await asset.text(), /webapp bundle/);

  // The archived legacy route is separate from the shared /public/* assets.
  assert.equal((await app.request("http://localhost/legacy/index.html")).status, 200);
});

test("build status matches the Python fallback shape", async (t) => {
  const paths = await fixture(t);
  const app = createApp(paths);
  const unknown = await app.request("http://localhost/__build-status?poll=1");
  assert.equal(unknown.status, 200);
  assert.deepEqual(await unknown.json(), { status: "unknown", message: "No rebuild has run yet." });

  const expected = { status: "running", output: "book.pdf" };
  await writeFile(join(paths.toolRoot, "public", "build-status.json"), JSON.stringify(expected));
  const persisted = await app.request("http://localhost/__build-status");
  assert.equal(persisted.status, 200);
  assert.deepEqual(await persisted.json(), expected);
});

test("successful rebuild JSON preserves fields and replaces elapsed_ms", async (t) => {
  const paths = await fixture(t);
  let received;
  const app = createApp({
    ...paths,
    runWorker: async (options) => {
      received = options;
      return workerResult();
    },
  });
  const response = await app.request("http://localhost/__rebuild?source=viewer", { method: "POST", body: "ignored" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", pdf: "public/book.pdf", elapsed_ms: 12 });
  assert.equal(received.cwd, paths.repoRoot);
  assert.equal(received.command.args[0], "apps/book-pdf-review/scripts/rebuild_pdf.py");
});

test("successful non-JSON output uses the legacy fallback shape", async (t) => {
  const paths = await fixture(t);
  const app = createApp({ ...paths, runWorker: async () => workerResult({ stdout: "legacy output\n" }) });
  const response = await app.request("http://localhost/__rebuild", { method: "POST" });
  assert.deepEqual(await response.json(), { status: "ok", stdout: "legacy output\n", elapsed_ms: 12 });
});

test("failed workers return bounded diagnostics", async (t) => {
  const paths = await fixture(t);
  const app = createApp({
    ...paths,
    runWorker: async () => workerResult({ returncode: 7, stdout: "x".repeat(4500), stderr: "y".repeat(4500) }),
  });
  const response = await app.request("http://localhost/__rebuild", { method: "POST" });
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.equal(payload.returncode, 7);
  assert.equal(payload.stdout, "x".repeat(4000));
  assert.equal(payload.stderr, "y".repeat(4000));
});

test("gateway shutdown cancellation reaches the active worker", async (t) => {
  const paths = await fixture(t);
  const shutdown = new AbortController();
  const app = createApp({
    ...paths,
    shutdownSignal: shutdown.signal,
    runWorker: async ({ signal }) =>
      await new Promise((resolve) => {
        signal.addEventListener(
          "abort",
          () => resolve(workerResult({ returncode: 143, aborted: true })),
          { once: true },
        );
      }),
  });
  const responsePromise = app.request("http://localhost/__rebuild", { method: "POST" });
  shutdown.abort();
  const response = await responsePromise;
  assert.equal(response.status, 499);
  assert.equal((await response.json()).status, "cancelled");
});

test("worker startup errors do not expose internal exception details", async (t) => {
  const paths = await fixture(t);
  const app = createApp({
    ...paths,
    runWorker: async () => {
      throw new Error("sensitive executable path");
    },
  });
  const response = await app.request("http://localhost/__rebuild", { method: "POST" });
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.equal(payload.error, "worker_start_failed");
  assert.doesNotMatch(JSON.stringify(payload), /sensitive executable path/);
});

test("timeouts have an explicit safe response", async (t) => {
  const paths = await fixture(t);
  const app = createApp({
    ...paths,
    workerTimeoutMs: 20,
    runWorker: async () => workerResult({ returncode: 143, timedOut: true }),
  });
  const response = await app.request("http://localhost/__rebuild", { method: "POST" });
  assert.equal(response.status, 504);
  assert.equal((await response.json()).error, "worker_timeout");
});
