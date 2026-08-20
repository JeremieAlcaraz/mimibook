import { mkdir, writeFile } from "node:fs/promises";

import { build } from "esbuild";

const workspaceRoot = new URL("../", import.meta.url);
const outputFile = new URL("../../_legacy/chat-client.js", import.meta.url);
const metadataFile = new URL("../dist/meta/client-meta.json", import.meta.url);

await mkdir(new URL("../dist/meta/", import.meta.url), { recursive: true });

const result = await build({
  entryPoints: [new URL("../src/client.ts", import.meta.url).pathname],
  outfile: outputFile.pathname,
  absWorkingDir: workspaceRoot.pathname,
  bundle: true,
  format: "iife",
  globalName: "PDFReviewChatBundle",
  platform: "browser",
  target: ["es2022"],
  sourcemap: false,
  minify: false,
  minifyWhitespace: true,
  legalComments: "none",
  metafile: true,
  logLevel: "info",
});

await writeFile(metadataFile, `${JSON.stringify(result.metafile, null, 2)}\n`, "utf8");
