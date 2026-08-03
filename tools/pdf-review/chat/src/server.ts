import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serve } from "@hono/node-server";

import { createApp } from "./app.js";
import { createConfiguredOpenAiModel } from "./provider.js";
import { createPdfReviewChatHandler } from "./runtime.js";

function findRepoRoot(start: string): string {
  let candidate = resolve(start);
  while (true) {
    if (existsSync(join(candidate, "tools", "pdf-review", "public", "index.html"))) return candidate;
    const parent = dirname(candidate);
    if (parent === candidate) throw new Error(`Could not find the PDF Review repository root from ${start}`);
    candidate = parent;
  }
}

const host = process.env.HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.PORT ?? "8766", 10);
const repoRoot = process.env.PDF_REVIEW_REPO_ROOT
  ? resolve(process.env.PDF_REVIEW_REPO_ROOT)
  : findRepoRoot(dirname(fileURLToPath(import.meta.url)));
const toolRoot = join(repoRoot, "tools", "pdf-review");
const workerTimeoutMs = process.env.PDF_REVIEW_WORKER_TIMEOUT_MS
  ? Number.parseInt(process.env.PDF_REVIEW_WORKER_TIMEOUT_MS, 10)
  : undefined;
const chatModel = createConfiguredOpenAiModel();
const chatVisualInput = chatModel !== undefined && !["0", "false", "off"].includes(
  (process.env.PDF_REVIEW_VISUAL_INPUT ?? "true").trim().toLowerCase(),
);
const chatHandler = chatModel
  ? createPdfReviewChatHandler({ repoRoot, model: chatModel, visualInputEnabled: chatVisualInput })
  : undefined;

if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) {
  throw new Error(`Invalid PORT: ${process.env.PORT ?? "8766"}`);
}
if (workerTimeoutMs !== undefined && (!Number.isSafeInteger(workerTimeoutMs) || workerTimeoutMs <= 0)) {
  throw new Error(`Invalid PDF_REVIEW_WORKER_TIMEOUT_MS: ${process.env.PDF_REVIEW_WORKER_TIMEOUT_MS}`);
}

await access(join(toolRoot, "public", "index.html"));
await access(join(repoRoot, "tools", "pdf-review", "scripts", "rebuild_pdf.py"));

const shutdownController = new AbortController();
const server = serve(
  {
    fetch: createApp({
      repoRoot,
      toolRoot,
      shutdownSignal: shutdownController.signal,
      ...(workerTimeoutMs === undefined ? {} : { workerTimeoutMs }),
      ...(chatHandler === undefined ? {} : { chatHandler, chatVisualInput }),
    }).fetch,
    hostname: host,
    port,
  },
  ({ port: boundPort }) => {
    console.log(`PDF Review Hono gateway listening on http://${host}:${boundPort}`);
  },
);

function shutdown(signal: string): void {
  shutdownController.abort(new Error(`Gateway stopped by ${signal}`));
  server.close((error) => {
    if (error) {
      console.error(`Failed to stop after ${signal}:`, error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
