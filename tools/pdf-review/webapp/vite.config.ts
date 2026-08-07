import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REAL_BOOK_DIR = resolve(__dirname, "../public");

/**
 * Dev-only: serves the real, already-built book.pdf/source-map.json
 * (`tools/pdf-review/public/`, produced by `just pdf-review-build`) at
 * `/real-book/*`, alongside the bundled test fixtures. A stopgap ahead of
 * T14's full launcher wiring (webapp/legacy toggle, healthcheck) — just
 * enough to view the real content instead of the tiny fixture PDF while
 * that's still in progress. Not part of the production build.
 */
function serveRealBook(): Plugin {
  return {
    name: "serve-real-book",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/real-book/")) return next();
        const filePath = resolve(REAL_BOOK_DIR, req.url.slice("/real-book/".length));
        if (!filePath.startsWith(REAL_BOOK_DIR) || !existsSync(filePath)) return next();
        res.setHeader("Content-Type", filePath.endsWith(".pdf") ? "application/pdf" : "application/json");
        res.end(readFileSync(filePath));
      });
    },
  };
}

// Isolated PDF Review webapp workspace (Plannotator-style UI, epic #87).
// Builds into ../public-webapp/ so the launcher can serve it separately from
// the legacy tools/pdf-review/public/index.html viewer during the migration.
export default defineConfig({
  plugins: [react(), tailwindcss(), serveRealBook()],
  server: {
    port: 5183,
  },
  build: {
    outDir: "../public-webapp",
    emptyOutDir: true,
    target: "esnext",
  },
});
