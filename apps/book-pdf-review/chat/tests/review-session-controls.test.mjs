import assert from "node:assert/strict";
import test from "node:test";

import { reviewSessionStaleReasons } from "../../_legacy/review-sessions.js";

const inputs = {
  pdf: {
    path: "apps/book-pdf-review/public/book.pdf",
    sha256: "b".repeat(64),
    pageCount: 82,
    byteSize: 4_200_000,
  },
  source: {
    gitCommit: "c".repeat(40),
    sourceMapVersion: 3,
    sourceMapSha256: "d".repeat(64),
  },
};

const session = {
  pdf: inputs.pdf,
  source: inputs.source,
};

test("keeps a session current only when PDF and source anchors match", () => {
  assert.deepEqual(reviewSessionStaleReasons(session, inputs), []);
  assert.deepEqual(reviewSessionStaleReasons(null, inputs), []);
  assert.deepEqual(reviewSessionStaleReasons(session, null), []);
});

test("reports PDF and source-map drift independently without treating an unrelated commit as visual drift", () => {
  const reasons = reviewSessionStaleReasons(session, {
    pdf: {...inputs.pdf, sha256: "e".repeat(64)},
    source: {
      ...inputs.source,
      gitCommit: "f".repeat(40),
      sourceMapVersion: 4,
      sourceMapSha256: "a".repeat(64),
    },
  });
  assert.equal(reasons.length, 2);
  assert.match(reasons[0], /PDF/);
  assert.match(reasons[1], /source map/);
});
