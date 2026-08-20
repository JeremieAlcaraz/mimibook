import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ReviewService,
  archiveReviewSession,
  defaultReviewDatabasePath,
  openReviewStore,
} from "../dist/server/review/index.js";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const bookRoot = process.env.PDF_REVIEW_BOOK_ROOT
  ? resolve(repoRoot, process.env.PDF_REVIEW_BOOK_ROOT)
  : resolve(repoRoot, "books/le-monde-va-vite-pas-nous");
const args = process.argv.slice(2);
const sessionId = args.shift();
if (!sessionId) {
  console.error("Usage: archive-review-session.mjs <session-id> [--slug <slug>] [--database <path>]");
  process.exit(2);
}
let slug;
let databasePath = process.env.PDF_REVIEW_DATABASE_PATH
  ? resolve(repoRoot, process.env.PDF_REVIEW_DATABASE_PATH)
  : defaultReviewDatabasePath(repoRoot, bookRoot.split("/").at(-1));
while (args.length > 0) {
  const option = args.shift();
  const value = args.shift();
  if (!value || !["--slug", "--database"].includes(option)) {
    console.error(`Unknown or incomplete option: ${option ?? ""}`);
    process.exit(2);
  }
  if (option === "--slug") slug = value;
  if (option === "--database") databasePath = resolve(repoRoot, value);
}

let store;
try {
  store = openReviewStore({ databasePath });
  const service = new ReviewService({ store });
  const result = await archiveReviewSession({
    store,
    service,
    actor: { type: "human", id: (process.env.PDF_REVIEW_HUMAN_ID ?? "local-reviewer").trim() || "local-reviewer" },
    sessionId,
    repoRoot,
    archiveRoot: resolve(bookRoot, "editorial", "review-sessions"),
    ...(slug === undefined ? {} : { slug }),
  });
  console.log(result.directory);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Review session archival failed.");
  process.exitCode = 1;
} finally {
  store?.close();
}
