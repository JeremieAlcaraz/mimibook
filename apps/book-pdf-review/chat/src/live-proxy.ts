import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createProxyServer } from "http-proxy-3";

export interface MimibookLiveTargets {
  backend: URL;
  review: URL;
  cover: URL;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function parsePort(value: string | undefined, fallback: number): number {
  const port = Number.parseInt(value ?? String(fallback), 10);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error(`Invalid live proxy port: ${value}`);
  return port;
}

function loopbackTarget(value: string, name: string): URL {
  const target = new URL(value);
  if (target.protocol !== "http:" || !LOOPBACK_HOSTS.has(target.hostname)) {
    throw new Error(`${name} must use an explicit loopback HTTP target.`);
  }
  return target;
}

export function liveTargets(env: NodeJS.ProcessEnv = process.env): MimibookLiveTargets {
  return {
    backend: loopbackTarget(env.MIMIBOOK_BACKEND_TARGET ?? "http://127.0.0.1:8766", "MIMIBOOK_BACKEND_TARGET"),
    review: loopbackTarget(env.MIMIBOOK_REVIEW_TARGET ?? "http://127.0.0.1:5173", "MIMIBOOK_REVIEW_TARGET"),
    cover: loopbackTarget(env.MIMIBOOK_COVER_TARGET ?? "http://127.0.0.1:5174", "MIMIBOOK_COVER_TARGET"),
  };
}

export function targetForPath(pathname: string, targets: MimibookLiveTargets): URL {
  if (pathname === "/review" || pathname.startsWith("/review/")) return targets.review;
  if (pathname === "/cover" || pathname.startsWith("/cover/")) return targets.cover;
  return targets.backend;
}

function redirectSlash(request: IncomingMessage, response: ServerResponse): boolean {
  const pathname = new URL(request.url ?? "/", "http://mimibook.local").pathname;
  if (pathname !== "/review" && pathname !== "/cover") return false;
  response.writeHead(307, { Location: `${pathname}/${new URL(request.url ?? pathname, "http://mimibook.local").search}` });
  response.end();
  return true;
}

export function startMimibookLiveProxy(env: NodeJS.ProcessEnv = process.env) {
  const host = env.HOST ?? "127.0.0.1";
  if (!LOOPBACK_HOSTS.has(host)) throw new Error("Mimibook live proxy must bind to an explicit loopback host.");
  const port = parsePort(env.PORT, 8765);
  const targets = liveTargets(env);
  const proxy = createProxyServer({ xfwd: true });

  proxy.on("error", (error, _request, response) => {
    console.error("Mimibook live proxy error:", error);
    if (response && "writeHead" in response && !response.headersSent) {
      response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Mimibook live target unavailable.\n");
    }
  });

  const server = createServer((request, response) => {
    if (redirectSlash(request, response)) return;
    const pathname = new URL(request.url ?? "/", "http://mimibook.local").pathname;
    proxy.web(request, response, { target: targetForPath(pathname, targets).href });
  });

  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url ?? "/", "http://mimibook.local").pathname;
    proxy.ws(request, socket, head, { target: targetForPath(pathname, targets).href });
  });

  server.listen(port, host, () => {
    console.log(`Mimibook live workspace listening on http://${host}:${port}`);
  });

  const shutdown = () => server.close(() => proxy.close());
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return server;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) startMimibookLiveProxy();
