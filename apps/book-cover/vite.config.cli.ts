import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    lib: {
      entry: fileURLToPath(new URL("./src/cli.ts", import.meta.url)),
      formats: ["es"],
      fileName: () => "cli.js",
    },
    outDir: "dist-cli",
    emptyOutDir: true,
    rollupOptions: {
      external: [/^node:/, "pdf-lib", "@pdf-lib/fontkit"],
    },
  },
});
