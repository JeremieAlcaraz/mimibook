import assert from "node:assert/strict";
import test from "node:test";

import { liveTargets, targetForPath } from "../dist/server/live-proxy.js";

const targets = liveTargets({
  MIMIBOOK_BACKEND_TARGET: "http://127.0.0.1:8766",
  MIMIBOOK_REVIEW_TARGET: "http://127.0.0.1:5173",
  MIMIBOOK_COVER_TARGET: "http://127.0.0.1:5174",
});

test("live proxy routes only tool prefixes to their Vite servers", () => {
  assert.equal(targetForPath("/", targets), targets.backend);
  assert.equal(targetForPath("/__health", targets), targets.backend);
  assert.equal(targetForPath("/__review/sessions", targets), targets.backend);
  assert.equal(targetForPath("/public/book/book.pdf", targets), targets.backend);
  assert.equal(targetForPath("/review", targets), targets.review);
  assert.equal(targetForPath("/review/", targets), targets.review);
  assert.equal(targetForPath("/review/src/main.tsx", targets), targets.review);
  assert.equal(targetForPath("/cover", targets), targets.cover);
  assert.equal(targetForPath("/cover/@vite/client", targets), targets.cover);
  assert.equal(targetForPath("/reviewer", targets), targets.backend);
  assert.equal(targetForPath("/covers", targets), targets.backend);
});

test("live proxy rejects non-loopback targets", () => {
  assert.throws(
    () => liveTargets({ MIMIBOOK_BACKEND_TARGET: "https://example.com" }),
    /loopback HTTP target/,
  );
  assert.throws(
    () => liveTargets({ MIMIBOOK_COVER_TARGET: "http://0.0.0.0:5174" }),
    /loopback HTTP target/,
  );
});
