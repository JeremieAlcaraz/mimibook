import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Isolated PDF Review webapp workspace (Plannotator-style UI, epic #87).
// Builds into ../public-webapp/ so the launcher can serve it separately from
// the legacy tools/pdf-review/public/index.html viewer during the migration.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5183,
  },
  build: {
    outDir: "../public-webapp",
    emptyOutDir: true,
    target: "esnext",
  },
});
