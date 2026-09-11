import { existsSync, readFileSync, readdirSync } from "node:fs";
import { access } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serve } from "@hono/node-server";
import type { ChatHttpHandler } from "@jeremie/chat-http";

import { createApp } from "./app.js";
import { createMimibookLaunchpad, type MimibookRuntime } from "./launchpad.js";
import {
  ProposalExecutionCoordinator,
  ProposalPublicationCoordinator,
  ProposalPreviewService,
  ProposalService,
  UnixProposalWorkspace,
} from "./proposals/index.js";
import {
  ReviewMigrationError,
  ReviewService,
  ReviewStoreCorruptionError,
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

function enabled(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "on", "yes"].includes(value.trim().toLowerCase());
}

const host = process.env.HOST ?? "127.0.0.1";
const port = Number.parseInt(process.env.PORT ?? "8766", 10);
const repoRoot = process.env.PDF_REVIEW_REPO_ROOT
  ? resolve(process.env.PDF_REVIEW_REPO_ROOT)
  : findRepoRoot(dirname(fileURLToPath(import.meta.url)));
const toolRoot = join(repoRoot, "apps", "book-pdf-review");
const reviewWebappRoot = join(toolRoot, "public-webapp");
const coverWebappRoot = join(repoRoot, "apps", "book-cover", "dist");
const workerTimeoutMs = process.env.PDF_REVIEW_WORKER_TIMEOUT_MS
  ? Number.parseInt(process.env.PDF_REVIEW_WORKER_TIMEOUT_MS, 10)
  : undefined;
const chatEnabled = !["0", "false", "off"].includes((process.env.PDF_REVIEW_CHAT_ENABLED ?? "true").trim().toLowerCase());
const uiMode = (process.env.PDF_REVIEW_UI ?? "legacy").trim().toLowerCase();
const launchpadEnabled = enabled(process.env.MIMIBOOK_LAUNCHPAD);
const liveMode = enabled(process.env.MIMIBOOK_LIVE);

if (uiMode !== "webapp" && uiMode !== "legacy") {
  throw new Error(`Invalid PDF_REVIEW_UI: "${process.env.PDF_REVIEW_UI}" (expected "webapp" or "legacy").`);
}
if (liveMode && !launchpadEnabled) throw new Error("MIMIBOOK_LIVE requires MIMIBOOK_LAUNCHPAD=true.");
if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) throw new Error(`Invalid PORT: ${process.env.PORT ?? "8766"}`);
if (workerTimeoutMs !== undefined && (!Number.isSafeInteger(workerTimeoutMs) || workerTimeoutMs <= 0)) {
  throw new Error(`Invalid PDF_REVIEW_WORKER_TIMEOUT_MS: ${process.env.PDF_REVIEW_WORKER_TIMEOUT_MS}`);
}

await access(join(toolRoot, "_legacy", "index.html"));
if (!liveMode && (uiMode === "webapp" || launchpadEnabled)) await access(join(reviewWebappRoot, "index.html"));
if (!liveMode && launchpadEnabled) await access(join(coverWebappRoot, "index.html"));

const shutdownController = new AbortController();
const reviewStores: ReturnType<typeof openReviewStore>[] = [];

type BookDescriptor = { book: { id: string; title: string } };

function persistenceFailureSummary(error: unknown): string {
  if (error instanceof ReviewMigrationError || error instanceof ReviewStoreCorruptionError) {
    return `kind=${error.name} reason=${JSON.stringify(error.message)}`;
  }

  const details: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current instanceof Error; depth += 1) {
    const code = typeof current === "object" && "code" in current
      ? String((current as { code?: unknown }).code ?? "")
      : "";
    details.push(`kind=${current.name || "Error"}${code ? ` code=${code}` : ""}`);
    current = "cause" in current ? current.cause : undefined;
  }
  return details.length ? details.join(" cause=") : "kind=UnknownError";
}

function configuredBookIds(): string[] {
  const explicit = process.env.MIMIBOOK_BOOK_IDS?.split(",").map((id) => id.trim()).filter(Boolean);
  if (explicit?.length) return [...new Set(explicit)];
  if (!launchpadEnabled) {
    const root = resolve(process.env.PDF_REVIEW_BOOK_ROOT ?? join(repoRoot, "books", "le-monde-va-vite-pas-nous"));
    return [process.env.PDF_REVIEW_BOOK_ID ?? basename(root)];
  }
  const buildRoot = join(repoRoot, "build");
  return readdirSync(buildRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((id) => existsSync(join(buildRoot, id, "book.registry.json")) && existsSync(join(repoRoot, "books", id, "book.yaml")))
    .sort();
}

async function createBookRuntime(bookId: string): Promise<MimibookRuntime> {
  const explicitSingleRoot = launchpadEnabled ? undefined : process.env.PDF_REVIEW_BOOK_ROOT;
  const bookRoot = resolve(explicitSingleRoot ?? join(repoRoot, "books", bookId));
  const descriptor = JSON.parse(readFileSync(join(repoRoot, "build", bookId, "book.registry.json"), "utf8")) as BookDescriptor;
  if (descriptor.book.id !== bookId) throw new Error(`Book registry id mismatch for ${bookId}.`);
  const publicRoot = !launchpadEnabled && process.env.PDF_REVIEW_PUBLIC_ROOT
    ? resolve(repoRoot, process.env.PDF_REVIEW_PUBLIC_ROOT)
    : join(toolRoot, "public", bookId);
  await access(join(bookRoot, "book.yaml"));
  await access(join(repoRoot, "apps", "book-pdf-review", "scripts", "rebuild_pdf.py"));

  const providers = chatEnabled ? createDefaultPdfReviewProviders(repoRoot, bookRoot) : {};
  let chatHandler: ChatHttpHandler | undefined;

  const databasePath = launchpadEnabled && process.env.MIMIBOOK_DATA_ROOT
    ? resolve(process.env.MIMIBOOK_DATA_ROOT, `${bookId}.sqlite`)
    : !launchpadEnabled && process.env.PDF_REVIEW_DATABASE_PATH
      ? resolve(repoRoot, process.env.PDF_REVIEW_DATABASE_PATH)
      : defaultReviewDatabasePath(repoRoot, bookId);
  let reviewApi: ReturnType<typeof createReviewHttpApi>;
  try {
    const reviewStore = openReviewStore({ databasePath });
    reviewStores.push(reviewStore);
    const reviewService = new ReviewService({ store: reviewStore });
    const proposalService = new ProposalService({ store: reviewStore });
    const proposalWorkspace = liveMode
      ? new UnixProposalWorkspace({
          socketPath: process.env.MIMIBOOK_WORKSPACE_SOCKET ?? "/run/mimibook-workspaces/controller.sock",
          workspaceRoot: process.env.MIMIBOOK_WORKSPACE_ROOT ?? "/srv/mimibook/workspaces",
          runtimeMirror: repoRoot,
        })
      : undefined;
    const proposalCoordinator = chatEnabled && proposalWorkspace
      ? new ProposalExecutionCoordinator({
          store: reviewStore,
          service: proposalService,
          workspace: proposalWorkspace,
        })
      : undefined;
    const proposalPreviewService = proposalWorkspace
      ? new ProposalPreviewService({ store: reviewStore, workspace: proposalWorkspace })
      : undefined;
    const proposalPublicationCoordinator = proposalWorkspace && proposalPreviewService
      ? new ProposalPublicationCoordinator({
          store: reviewStore,
          service: proposalService,
          workspace: proposalWorkspace,
          preview: proposalPreviewService,
          repositoryUrl: process.env.MIMIBOOK_GITEA_REPOSITORY_URL
            ?? "https://host.tailnet.example/jeremiealcaraz/mimibook",
        })
      : undefined;
    chatHandler = chatEnabled
      ? createPdfReviewChatHandler({
          providers,
          defaultProviderId: process.env.PDF_REVIEW_DEFAULT_PROVIDER ?? "pi-coding-agent",
          repoRoot,
          bookRoot,
          bookId,
          bookTitle: descriptor.book.title,
          publicRoot,
          ...(proposalCoordinator ? { proposalCoordinator } : {}),
        })
      : undefined;
    reviewApi = createReviewHttpApi({
      store: reviewStore,
      service: reviewService,
      proposalService,
      ...(proposalPreviewService ? { proposalPreviewService } : {}),
      ...(proposalPublicationCoordinator ? { proposalPublicationCoordinator } : {}),
      proposalBookId: bookId,
      canonical: createReviewCanonicalProvider(repoRoot, bookRoot, publicRoot),
      actor: {
        type: "human",
        id: (process.env.PDF_REVIEW_HUMAN_ID ?? "local-reviewer").trim() || "local-reviewer",
      },
    });
  } catch (error) {
    // Keep the HTTP response generic, but retain a path-free cause chain in
    // service logs so a persistent-store failure is diagnosable on the host.
    console.error(
      `Review Core persistence is unavailable for ${bookId}; ${persistenceFailureSummary(error)}; continuing without persisted sessions.`,
    );
    reviewApi = createUnavailableReviewHttpApi();
  }

  const providerCatalog = chatEnabled ? await describePdfReviewProviders(providers) : [];
  const review = createApp({
    repoRoot,
    toolRoot,
    publicRoot,
    shutdownSignal: shutdownController.signal,
    ...(workerTimeoutMs === undefined ? {} : { workerTimeoutMs }),
    ...(chatHandler === undefined ? {} : { chatHandler }),
    ...(uiMode === "webapp" || launchpadEnabled ? { webappRoot: reviewWebappRoot } : {}),
    chatCapabilities: { providers: providerCatalog },
    reviewApi,
  });
  return {
    id: bookId,
    title: descriptor.book.title,
    review,
    coverContextPath: join(repoRoot, "build", bookId, "book-cover-context.json"),
  };
}

const runtimes = await Promise.all(configuredBookIds().map(createBookRuntime));
const app = launchpadEnabled
  ? createMimibookLaunchpad({ runtimes, reviewWebappRoot, coverWebappRoot, liveMode })
  : runtimes[0]!.review;

const server = serve({ fetch: app.fetch, hostname: host, port }, ({ port: boundPort }) => {
  const service = launchpadEnabled
    ? `Mimibook ${liveMode ? "live backend" : "static runtime"} (${runtimes.length} book${runtimes.length === 1 ? "" : "s"})`
    : "PDF Review Hono gateway";
  console.log(`${service} listening on http://${host}:${boundPort}`);
});

function shutdown(signal: string): void {
  shutdownController.abort(new Error(`Gateway stopped by ${signal}`));
  server.close((error) => {
    for (const store of reviewStores) store.close();
    if (error) {
      console.error(`Failed to stop after ${signal}:`, error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
