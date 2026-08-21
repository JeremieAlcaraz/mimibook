import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  ReviewArchiveError,
  ReviewAssetValidationError,
  ReviewExportError,
  ReviewService,
  archiveReviewSession,
  buildReviewSessionSnapshot,
  exportLegacyReviewHandoff,
  openReviewStore,
  reviewAnnotationSchema,
  reviewEventSchema,
  reviewSessionSchema,
  reviewVisualAssetSchema,
} from "../dist/server/review/index.js";

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const bookRoot = join(repoRoot, "books", "le-monde-va-vite-pas-nous");
const sessionId = "rev_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const annotationId = "ann_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const layoutAnnotationId = "ann_01ARZ3NDEKTSV4RRFFQ69G5FAZ";
const messageId = "msg_01ARZ3NDEKTSV4RRFFQ69G5FAX";
const assetId = "ast_01ARZ3NDEKTSV4RRFFQ69G5FB0";
const human = { type: "human", id: "jeremie" };
const agent = { type: "agent", id: "pi" };
const now = "2026-08-04T12:00:00Z";

const evidence = {
  summary: "Adjusted the cited paragraph and rebuilt the review PDF.",
  changedFiles: ["book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md"],
  tests: [{ command: "just review-check", status: "passed" }],
  build: { status: "passed", command: "just pdf", artifact: "build/book.pdf" },
  commit: "a".repeat(40),
};

const session = {
  schemaVersion: 1,
  id: sessionId,
  title: "Chapter 6 final review",
  status: "active",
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
  createdBy: human,
  createdAt: "2026-08-04T10:00:00Z",
  updatedAt: "2026-08-04T10:00:00Z",
  closedAt: null,
};

function textAnnotation(status = "human_verified") {
  return {
    schemaVersion: 1,
    id: annotationId,
    sessionId,
    target: {
      type: "text",
      quote: "Nous pouvons ralentir sans disparaître.",
      pages: [42],
      selectionRects: [{ page: 42, region: { x: 0.1, y: 0.2, width: 0.6, height: 0.08 } }],
      source: {
        file: "book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md",
        lineStart: 1,
        lineEnd: 1,
        score: 0.98,
        matchType: "single_block",
        blockIds: ["chapter-06-b0001"],
      },
    },
    comment: "Raccourcir la phrase finale.",
    reliability: { status: "reliable", score: 0.98, warnings: [] },
    workflow: status === "human_verified"
      ? { status, updatedAt: now, assignedTo: human, evidence }
      : { status, updatedAt: now },
    createdBy: human,
    createdAt: "2026-08-04T10:05:00Z",
    updatedAt: now,
  };
}

const layoutAnnotation = {
  schemaVersion: 1,
  id: layoutAnnotationId,
  sessionId,
  target: {
    type: "layout",
    page: 43,
    region: { x: 0.2, y: 0.3, width: 0.5, height: 0.2 },
    category: "spacing",
    nearbyText: "A heading with excessive spacing.",
    sourceCandidates: [],
  },
  comment: "No change required after visual review.",
  reliability: { status: "unsupported", score: null, warnings: ["Layout source requires human inspection."] },
  workflow: { status: "dismissed", updatedAt: now, reason: "The rendered spacing is intentional." },
  createdBy: human,
  createdAt: "2026-08-04T10:06:00Z",
  updatedAt: now,
};

function tinyWebp(width = 2, height = 3) {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(22, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8X", 12, "ascii");
  bytes.writeUInt32LE(10, 16);
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}

async function fixture(t, annotationStatus = "human_verified") {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-archive-"));
  const databasePath = join(directory, "review.sqlite");
  const store = openReviewStore({ databasePath });
  const service = new ReviewService({ store, now: () => now });
  store.createSession(session);
  store.createAnnotation(textAnnotation(annotationStatus));
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, databasePath, store, service };
}

function addEvidence(store) {
  store.appendMessage({
    schemaVersion: 1,
    id: messageId,
    sessionId,
    annotationId,
    author: agent,
    content: "The paragraph was tightened and rebuilt.",
    evidence,
    createdAt: "2026-08-04T11:00:00Z",
  });
  store.appendTransition({
    sessionId,
    annotationId,
    previousStatus: "agent_resolved",
    nextStatus: "human_verified",
    actor: human,
    evidence,
    action: "verify_human",
    idempotencyKey: "archive-verify",
    requestFingerprint: "e".repeat(64),
    createdAt: now,
  });
  const content = tinyWebp();
  store.createVisualAsset({
    schemaVersion: 1,
    id: assetId,
    sessionId,
    annotationId,
    kind: "selection_crop",
    pageNumber: 42,
    mediaType: "image/webp",
    width: 2,
    height: 3,
    byteSize: content.length,
    sha256: createHash("sha256").update(content).digest("hex"),
    createdAt: "2026-08-04T10:07:00Z",
  }, content);
  return content;
}

test("builds a complete snapshot with threads, transitions, reliability, and visual evidence", async (t) => {
  const { store } = await fixture(t);
  store.createAnnotation(layoutAnnotation);
  addEvidence(store);
  const snapshot = buildReviewSessionSnapshot(store, sessionId, now);
  assert.equal(snapshot.annotations.length, 2);
  assert.equal(snapshot.annotations[0].annotation.reliability.status, "reliable");
  assert.equal(snapshot.annotations[0].messages.length, 1);
  assert.equal(snapshot.annotations[0].transitions[0].evidence.summary, evidence.summary);
  assert.equal(snapshot.annotations[0].visualAssets[0].sha256.length, 64);
  assert.equal(snapshot.annotations[1].annotation.target.type, "layout");
  assert.equal(snapshot.annotations[1].annotation.reliability.status, "unsupported");
});

test("archives a completed session atomically with JSON, Markdown, and bounded assets", async (t) => {
  const { directory, store, service } = await fixture(t);
  store.createAnnotation(layoutAnnotation);
  const content = addEvidence(store);
  const archiveRoot = join(directory, "archives");
  const result = await archiveReviewSession({
    store,
    service,
    actor: human,
    sessionId,
    repoRoot,
    archiveRoot,
    slug: "chapter-6",
    now: () => now,
  });
  assert.equal(result.replayed, false);
  assert.equal(store.getSession(sessionId).status, "archived");
  const sessionDocument = JSON.parse(await readFile(join(result.directory, "session.json"), "utf8"));
  const annotationsDocument = JSON.parse(await readFile(join(result.directory, "annotations.json"), "utf8"));
  const report = await readFile(join(result.directory, "application-report.md"), "utf8");
  const archivedAsset = await readFile(join(result.directory, "assets", `${assetId}.webp`));
  assert.equal(reviewSessionSchema.parse(sessionDocument.session).status, "archived");
  assert.equal(reviewEventSchema.parse(sessionDocument.events.at(-1)).type, "session.archived");
  assert.equal(reviewAnnotationSchema.parse(annotationsDocument.annotations[0].annotation).workflow.status, "human_verified");
  const { archivePath: _archivePath, ...archivedAssetMetadata } = annotationsDocument.annotations[0].visualAssets[0];
  assert.equal(reviewVisualAssetSchema.parse(archivedAssetMetadata).sha256.length, 64);
  assert.equal(annotationsDocument.annotations[0].messages.length, 1);
  assert.equal(annotationsDocument.annotations[0].visualAssets[0].archivePath, `assets/${assetId}.webp`);
  assert.equal(archivedAsset.equals(content), true);
  assert.match(report, /Human verified:\*\* 1/);
  assert.match(report, /Dismissed:\*\* 1/);

  const replay = await archiveReviewSession({
    store,
    service,
    actor: human,
    sessionId,
    repoRoot,
    archiveRoot,
    slug: "chapter-6",
    now: () => "2026-08-05T12:00:00Z",
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.directory, result.directory);
});

test("refuses incomplete sessions and unsafe archive slugs without changing SQLite", async (t) => {
  const { directory, store, service } = await fixture(t, "ready");
  await assert.rejects(() => archiveReviewSession({
    store,
    service,
    actor: human,
    sessionId,
    repoRoot,
    archiveRoot: join(directory, "archives"),
    now: () => now,
  }), ReviewExportError);
  assert.equal(store.getSession(sessionId).status, "active");
  store.updateAnnotation(textAnnotation("human_verified"));
  await assert.rejects(() => archiveReviewSession({
    store,
    service,
    actor: human,
    sessionId,
    repoRoot,
    archiveRoot: join(directory, "archives"),
    slug: "../../escape",
    now: () => now,
  }));
  assert.equal(store.getSession(sessionId).status, "active");
});

test("leaves SQLite unchanged when durable archive writing fails", async (t) => {
  const { directory, store, service } = await fixture(t);
  const blockedRoot = join(directory, "blocked-root");
  await writeFile(blockedRoot, "not a directory");
  await assert.rejects(() => archiveReviewSession({
    store,
    service,
    actor: human,
    sessionId,
    repoRoot,
    archiveRoot: blockedRoot,
    now: () => now,
  }));
  assert.equal(store.getSession(sessionId).status, "active");
});

test("validates visual asset bytes, dimensions, and hashes before persistence", async (t) => {
  const { store } = await fixture(t);
  const content = tinyWebp();
  const metadata = {
    schemaVersion: 1,
    id: assetId,
    sessionId,
    annotationId,
    kind: "selection_crop",
    pageNumber: 42,
    mediaType: "image/webp",
    width: 2,
    height: 3,
    byteSize: content.length,
    sha256: createHash("sha256").update(content).digest("hex"),
    createdAt: now,
  };
  assert.throws(() => store.createVisualAsset({ ...metadata, sha256: "0".repeat(64) }, content), ReviewAssetValidationError);
  assert.throws(() => store.createVisualAsset({ ...metadata, width: 4 }, content), ReviewAssetValidationError);
  store.createVisualAsset(metadata, content);
  assert.equal(store.getVisualAsset(assetId).content.equals(content), true);
});

test("exports ready annotations to the unchanged schema v2 Python handoff", async (t) => {
  const { directory, store } = await fixture(t, "ready");
  const content = addEvidence(store);
  assert.ok(content.length > 0);
  const pendingRoot = join(directory, "pending");
  const outputPath = join(pendingRoot, "chapter-6.json");
  await exportLegacyReviewHandoff({
    store,
    sessionId,
    repoRoot,
    bookRoot,
    outputPath,
    pendingRoot,
    now: () => now,
  });
  const batch = JSON.parse(await readFile(outputPath, "utf8"));
  assert.equal(batch.schema_version, 2);
  assert.equal(batch.annotations[0].source.file, "book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md");
  assert.match(batch.annotations[0].visual_context.crops[0].data_url, /^data:image\/webp;base64,/);

  const handoffRoot = join(directory, "handoff");
  const { stdout, stderr } = await execFileAsync(
    "python3",
    [
      join(repoRoot, "apps", "book-pdf-review", "scripts", "prepare_ai_handoff.py"),
      outputPath,
      "--output-root",
      handoffRoot,
      "--book-root",
      bookRoot,
    ],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(stderr, "");
  assert.match(stdout, /Handoff brief:/);
  const packets = await readdir(handoffRoot);
  assert.equal(packets.length, 1);
  const normalized = JSON.parse(await readFile(join(handoffRoot, packets[0], "annotations.normalized.json"), "utf8"));
  assert.equal(normalized.source_export_schema_version, 2);
  assert.equal(normalized.annotations[0].reliability.status, "reliable");

  await assert.rejects(() => exportLegacyReviewHandoff({
    store,
    sessionId,
    repoRoot,
    bookRoot,
    outputPath: join(directory, "outside.json"),
    pendingRoot,
    now: () => now,
  }), ReviewArchiveError);
});
