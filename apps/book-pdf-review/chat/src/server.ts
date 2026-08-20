import { existsSync, readFileSync } from "node:fs";
import { access } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serve } from "@hono/node-server";

import { createApp } from "./app.js";
import {
  ReviewService,
  createReviewCanonicalProvider,
  createReviewHttpApi,
  createUnavailableReviewHttpApi,
  defaultReviewDatabasePath,
  openReviewStore,
} from "./review/index.js";
import { createDefaultPdfReviewProviders, describePdfReviewProviders, createPdfReviewChatHandler } from "./runtime.js";

function findRepoRoot(start: string): string {
  let candidate = resolve(start);
  while (true) {
    if (existsSync(join(candidate, "apps", "book-pdf-review", "_legacy", "index.html"))) return candidate;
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
const toolRoot = join(repoRoot, "apps", "book-pdf-review");
const bookRoot = resolve(process.env.PDF_REVIEW_BOOK_ROOT ?? join(repoRoot, "books", "le-monde-va-vite-pas-nous"));
const requestedBookId = process.env.PDF_REVIEW_BOOK_ID ?? basename(bookRoot);
const bookDescriptor = JSON.parse(readFileSync(join(repoRoot, "build", requestedBookId, "book.registry.json"), "utf8")) as { book: { id: string; title: string } };
const bookId = bookDescriptor.book.id;
const publicRoot = process.env.PDF_REVIEW_PUBLIC_ROOT
  ? resolve(repoRoot, process.env.PDF_REVIEW_PUBLIC_ROOT)
  : join(toolRoot, "public", bookId);
const workerTimeoutMs = process.env.PDF_REVIEW_WORKER_TIMEOUT_MS
  ? Number.parseInt(process.env.PDF_REVIEW_WORKER_TIMEOUT_MS, 10)
  : undefined;
const chatEnabled = !["0", "false", "off"].includes(
  (process.env.PDF_REVIEW_CHAT_ENABLED ?? "true").trim().toLowerCase(),
);
const providers = chatEnabled ? createDefaultPdfReviewProviders(repoRoot, bookRoot) : {};
const chatHandler = chatEnabled
  ? createPdfReviewChatHandler({
      providers,
      defaultProviderId: process.env.PDF_REVIEW_DEFAULT_PROVIDER ?? "pi-coding-agent",
      repoRoot,
      bookRoot,
      bookTitle: bookDescriptor.book.title,
      publicRoot,
    })
  : undefined;

// T14: which front the gateway serves at "/". Defaults to "legacy" here (not
// "webapp") so starting server.ts directly — as existing tests/scripts do,
// without going through launch.py — keeps today's behavior; `just pdf-review`
// explicitly sets PDF_REVIEW_UI=webapp, `just pdf-review-legacy` sets "legacy".
const uiMode = (process.env.PDF_REVIEW_UI ?? "legacy").trim().toLowerCase();
if (uiMode !== "webapp" && uiMode !== "legacy") {
  throw new Error(`Invalid PDF_REVIEW_UI: "${process.env.PDF_REVIEW_UI}" (expected "webapp" or "legacy").`);
}
const webappRoot = uiMode === "webapp" ? join(toolRoot, "public-webapp") : undefined;

if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) {
  throw new Error(`Invalid PORT: ${process.env.PORT ?? "8766"}`);
}
if (workerTimeoutMs !== undefined && (!Number.isSafeInteger(workerTimeoutMs) || workerTimeoutMs <= 0)) {
  throw new Error(`Invalid PDF_REVIEW_WORKER_TIMEOUT_MS: ${process.env.PDF_REVIEW_WORKER_TIMEOUT_MS}`);
}

await access(join(toolRoot, "_legacy", "index.html"));
await access(join(bookRoot, "book.yaml"));
await access(join(repoRoot, "apps", "book-pdf-review", "scripts", "rebuild_pdf.py"));
if (webappRoot) await access(join(webappRoot, "index.html"));

const databasePath = process.env.PDF_REVIEW_DATABASE_PATH
  ? resolve(repoRoot, process.env.PDF_REVIEW_DATABASE_PATH)
  : defaultReviewDatabasePath(repoRoot, bookId);
let reviewStore: ReturnType<typeof openReviewStore> | undefined;
let reviewApi: ReturnType<typeof createReviewHttpApi>;
try {
  reviewStore = openReviewStore({ databasePath });
  const reviewService = new ReviewService({ store: reviewStore });
  reviewApi = createReviewHttpApi({
    store: reviewStore,
    service: reviewService,
    canonical: createReviewCanonicalProvider(repoRoot, bookRoot, publicRoot),
    actor: {
      type: "human",
      id: (process.env.PDF_REVIEW_HUMAN_ID ?? "local-reviewer").trim() || "local-reviewer",
    },
  });
} catch {
  console.error("Review Core persistence is unavailable; continuing with Chat, rebuild, and static routes only.");
  reviewApi = createUnavailableReviewHttpApi();
}

const providerCatalog = chatEnabled ? await describePdfReviewProviders(providers) : [];
const shutdownController = new AbortController();
const server = serve(
  {
    fetch: createApp({
      repoRoot,
      toolRoot,
      publicRoot,
      shutdownSignal: shutdownController.signal,
      ...(workerTimeoutMs === undefined ? {} : { workerTimeoutMs }),
      ...(chatHandler === undefined ? {} : { chatHandler }),
      ...(webappRoot === undefined ? {} : { webappRoot }),
      chatCapabilities: { providers: providerCatalog },
      reviewApi,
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
    reviewStore?.close();
    if (error) {
      console.error(`Failed to stop after ${signal}:`, error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
