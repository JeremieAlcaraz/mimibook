import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const LIVE_MODE = process.env.MIMIBOOK_LIVE === "true";
const CANONICAL_HOST = process.env.MIMIBOOK_CANONICAL_HOST?.trim();
const API_TARGET = process.env.PDF_REVIEW_API_TARGET ?? "http://127.0.0.1:8766";

export default defineConfig({
  base: LIVE_MODE ? "/cover/" : process.env.MIMIBOOK_LAUNCHPAD === "true" ? "/cover-assets/" : "/",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.BOOK_COVER_VITE_PORT ?? 5174),
    strictPort: true,
    allowedHosts: CANONICAL_HOST ? [CANONICAL_HOST] : [],
    proxy: {
      "/__cover-context": API_TARGET,
    },
  },
  test: {
    environment: "node",
    environmentOptions: {
      jsdom: { url: "http://book-cover.test/" },
    },
    setupFiles: ["./src/test/setup.ts"],
  },
});
