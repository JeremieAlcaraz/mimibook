import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REAL_BOOK_DIR = resolve(__dirname, "../public");
const API_TARGET = process.env.PDF_REVIEW_API_TARGET ?? "http://127.0.0.1:8766";
const LIVE_MODE = process.env.MIMIBOOK_LIVE === "true";
const CANONICAL_HOST = process.env.MIMIBOOK_CANONICAL_HOST?.trim();

/**
 * Dev-only: serves the real, already-built book.pdf/source-map.json
 * (`apps/book-pdf-review/public/`, produced by `just pdf-review-build`) at
 * `/public/*` — the same path the production Hono gateway serves them at
 * (T14), so `App.tsx` uses one path in both dev and production. Not part
 * of the production build (the built webapp is served by the Hono gateway
 * itself, which already has its own `/public/*` static route).
 */
function serveRealBook(): Plugin {
  return {
    name: "serve-real-book",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/public/")) return next();
        const pathname = new URL(req.url, "http://pdf-review.local").pathname;
        const filePath = resolve(REAL_BOOK_DIR, pathname.slice("/public/".length));
        if (!filePath.startsWith(REAL_BOOK_DIR) || !existsSync(filePath)) return next();
        res.setHeader("Content-Type", filePath.endsWith(".pdf") ? "application/pdf" : "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(readFileSync(filePath));
      });
    },
  };
}

// Isolated PDF Review webapp workspace (Plannotator-style UI, epic #87).
// Builds into ../public-webapp/ so the launcher can serve it separately from
// the legacy apps/book-pdf-review/_legacy/index.html viewer during the migration.
export default defineConfig({
  base: LIVE_MODE ? "/review/" : "/",
  plugins: [react(), tailwindcss(), serveRealBook()],
  server: {
    host: "127.0.0.1",
    allowedHosts: CANONICAL_HOST ? [CANONICAL_HOST] : [],
    port: Number(process.env.PDF_REVIEW_VITE_PORT ?? 8765),
    strictPort: true,
    proxy: {
      "/__health": API_TARGET,
      "/__chat": API_TARGET,
      "/__chat-capabilities": API_TARGET,
      "/__build-status": API_TARGET,
      "/__rebuild": API_TARGET,
      "/__review": API_TARGET,
      "/public": API_TARGET,
    },
  },
  build: {
    outDir: "../public-webapp",
    emptyOutDir: true,
    target: "esnext",
  },
});
