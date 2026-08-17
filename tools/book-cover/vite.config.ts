import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    environmentOptions: {
      jsdom: { url: "http://book-cover.test/" },
    },
    setupFiles: ["./src/test/setup.ts"],
  },
});
