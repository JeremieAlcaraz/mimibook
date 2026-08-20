import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  defaultReviewDatabasePath,
  exportLegacyReviewHandoff,
  openReviewStore,
} from "../dist/server/review/index.js";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const bookRoot = process.env.PDF_REVIEW_BOOK_ROOT
  ? resolve(repoRoot, process.env.PDF_REVIEW_BOOK_ROOT)
  : resolve(repoRoot, "books/le-monde-va-vite-pas-nous");
const args = process.argv.slice(2);
const sessionId = args.shift();
const output = args.shift();
if (!sessionId || !output) {
  console.error("Usage: export-review-handoff.mjs <session-id> <pending-json-path> [--database <path>]");
  process.exit(2);
}
let databasePath = process.env.PDF_REVIEW_DATABASE_PATH
  ? resolve(repoRoot, process.env.PDF_REVIEW_DATABASE_PATH)
  : defaultReviewDatabasePath(repoRoot, bookRoot.split("/").at(-1));
while (args.length > 0) {
  const option = args.shift();
  const value = args.shift();
  if (option !== "--database" || !value) {
    console.error(`Unknown or incomplete option: ${option ?? ""}`);
    process.exit(2);
  }
  databasePath = resolve(repoRoot, value);
}

let store;
try {
  store = openReviewStore({ databasePath });
  const path = await exportLegacyReviewHandoff({
    store,
    sessionId,
    repoRoot,
    bookRoot,
    outputPath: resolve(repoRoot, output),
  });
  console.log(path);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Review handoff export failed.");
  process.exitCode = 1;
} finally {
  store?.close();
}
