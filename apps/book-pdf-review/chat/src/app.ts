import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { serveStatic } from "@hono/node-server/serve-static";
import { createHonoChatHandler } from "@jeremie/chat-hono";
import type { ChatHttpHandler } from "@jeremie/chat-http";
import { Hono } from "hono";

import {
  defaultRebuildCommand,
  runWorkerProcess,
  type WorkerRunOptions,
  type WorkerRunResult,
} from "./python-worker.js";
import { VISUAL_INPUT_LIMITS } from "./visual-context.js";

export interface GatewayOptions {
  repoRoot: string;
  toolRoot: string;
  /** Isolated generated assets for the active book project. */
  publicRoot?: string;
  workerTimeoutMs?: number;
  shutdownSignal?: AbortSignal;
  runWorker?: (options: WorkerRunOptions) => Promise<WorkerRunResult>;
  chatHandler?: ChatHttpHandler;
  chatVisualInput?: boolean;
  chatCapabilities?: { providers: unknown[] };
  reviewApi?: Hono;
  /**
   * Absolute path to the built Plannotator-style webapp (T14's `--ui webapp`
   * mode; `apps/book-pdf-review/webapp`'s Vite `outDir`). When set, its
   * `index.html` is served at `/` and its bundle at `/assets/*`, alongside
   * the existing `/public/*` route the webapp also uses for book.pdf/
   * source-map.json. When absent, `/` is unrouted, matching today's legacy
   * behavior (the legacy viewer is opened directly at `/legacy/index.html`).
   */
  webappRoot?: string;
}

function jsonResponse(payload: object, status = 200): Response {
  return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function combinedSignal(first: AbortSignal, second?: AbortSignal): AbortSignal {
  return second ? AbortSignal.any([first, second]) : first;
}

export function createApp(options: GatewayOptions): Hono {
  const app = new Hono();
  const publicRoot = options.publicRoot ?? join(options.toolRoot, "public");
  const statusPath = join(publicRoot, "build-status.json");
  const runner = options.runWorker ?? runWorkerProcess;
  const chatHandler = options.chatHandler && options.shutdownSignal
    ? (request: Request) => options.chatHandler!(new Request(request, {
        signal: combinedSignal(request.signal, options.shutdownSignal),
      }))
    : options.chatHandler;

  app.get("/__health", (context) =>
    context.json({
      status: "ok",
      service: "pdf-review-gateway",
    }),
  );

  app.get("/__chat-capabilities", (context) =>
    context.json({
      chat: chatHandler !== undefined,
      visual_input: chatHandler !== undefined && options.chatVisualInput === true,
      visual_limits: {
        max_files: VISUAL_INPUT_LIMITS.maxFiles,
        max_bytes: VISUAL_INPUT_LIMITS.maxBytes,
        max_width: VISUAL_INPUT_LIMITS.maxWidth,
        max_height: VISUAL_INPUT_LIMITS.maxHeight,
        media_type: VISUAL_INPUT_LIMITS.mediaType,
      },
      providers: options.chatCapabilities?.providers ?? [],
    }),
  );

  app.get("/__build-status", async () => {
    try {
      const payload = JSON.parse(await readFile(statusPath, "utf8")) as object;
      return jsonResponse(payload);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return jsonResponse({ status: "unknown", message: "No rebuild has run yet." });
      }
      return jsonResponse({ status: "failed", message: "Build status is unreadable." }, 500);
    }
  });

  app.post(
    "/__chat",
    chatHandler
      ? createHonoChatHandler(chatHandler)
      : (context) => context.json({ error: { code: "chat_unavailable", message: "The review chat is not configured." } }, 503),
  );

  if (options.reviewApi) app.route("/__review", options.reviewApi);

  app.post("/__rebuild", async (context) => {
    let result: WorkerRunResult;
    try {
      result = await runner({
        command: defaultRebuildCommand(),
        cwd: options.repoRoot,
        signal: combinedSignal(context.req.raw.signal, options.shutdownSignal),
        ...(options.workerTimeoutMs === undefined ? {} : { timeoutMs: options.workerTimeoutMs }),
      });
    } catch {
      return jsonResponse(
        {
          status: "failed",
          returncode: 1,
          stdout: "",
          stderr: "The rebuild worker could not be started.",
          error: "worker_start_failed",
        },
        500,
      );
    }

    if (result.aborted) {
      return jsonResponse({ status: "cancelled", elapsed_ms: result.elapsedMs }, 499);
    }
    if (result.timedOut) {
      return jsonResponse(
        {
          status: "failed",
          elapsed_ms: result.elapsedMs,
          returncode: result.returncode,
          stdout: result.stdout.slice(-4_000),
          stderr: result.stderr.slice(-4_000),
          error: "worker_timeout",
        },
        504,
      );
    }
    if (result.returncode === 0) {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(result.stdout) as Record<string, unknown>;
      } catch {
        payload = { status: "ok", stdout: result.stdout };
      }
      payload.elapsed_ms = result.elapsedMs;
      return jsonResponse(payload);
    }
    return jsonResponse(
      {
        status: "failed",
        elapsed_ms: result.elapsedMs,
        returncode: result.returncode,
        stdout: result.stdout.slice(-4_000),
        stderr: result.stderr.slice(-4_000),
      },
      500,
    );
  });

  app.use("/public/*", async (context, next) => {
    context.header("Cache-Control", "no-store");
    await next();
  });
  app.use("/public/*", serveStatic({
    root: publicRoot,
    rewriteRequestPath: (path) => path.replace(/^\/public/, ""),
  }));
  app.use("/legacy/*", serveStatic({
    root: join(options.toolRoot, "_legacy"),
    rewriteRequestPath: (path) => path.replace(/^\/legacy/, ""),
  }));

  if (options.webappRoot) {
    const webappRoot = options.webappRoot;
    app.use("/assets/*", serveStatic({ root: webappRoot }));
    app.get("/", async (context) => {
      try {
        const html = await readFile(join(webappRoot, "index.html"), "utf8");
        return context.html(html);
      } catch {
        return context.text("Not Found", 404);
      }
    });
  }

  return app;
}
