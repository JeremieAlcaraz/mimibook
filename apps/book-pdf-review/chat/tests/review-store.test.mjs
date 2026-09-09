import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  REVIEW_MIGRATIONS,
  ReviewMigrationError,
  ReviewStoreCorruptionError,
  applyReviewMigrations,
  openReviewStore,
} from "../dist/server/review/index.js";

const now = "2026-08-03T12:00:00Z";
const sessionId = "rev_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const secondSessionId = "rev_01ARZ3NDEKTSV4RRFFQ69G5FAZ";
const annotationId = "ann_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const messageId = "msg_01ARZ3NDEKTSV4RRFFQ69G5FAX";
const eventId = "evt_01ARZ3NDEKTSV4RRFFQ69G5FAY";
const human = { type: "human", id: "jeremie" };
const agent = { type: "agent", id: "pi" };

const evidence = {
  summary: "Adjusted the cited paragraph and rebuilt the review PDF.",
  changedFiles: ["book/manuscript/chapters/04.md"],
  tests: [{ command: "just review-check", status: "passed" }],
  build: { status: "passed", command: "just pdf", artifact: "build/book.pdf" },
  commit: "a".repeat(40),
};

const session = {
  schemaVersion: 1,
  id: sessionId,
  title: "Chapter 4 final review",
  status: "active",
  pdf: {
    path: "build/book.pdf",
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
  createdAt: now,
  updatedAt: now,
  closedAt: null,
};

const annotation = {
  schemaVersion: 1,
  id: annotationId,
  sessionId,
  target: {
    type: "text",
    quote: "The selected manuscript passage.",
    pages: [42],
    selectionRects: [{
      page: 42,
      region: { x: 0.1, y: 0.2, width: 0.6, height: 0.08 },
    }],
    source: {
      file: "book/manuscript/chapters/04.md",
      lineStart: 120,
      lineEnd: 124,
      score: 0.72,
      matchType: "single_block",
      blockIds: ["block-42"],
    },
  },
  comment: "Please clarify this sentence.",
  reliability: { status: "verify", score: 0.72, warnings: [] },
  workflow: { status: "ready", updatedAt: now },
  createdBy: human,
  createdAt: now,
  updatedAt: now,
};

const message = {
  schemaVersion: 1,
  id: messageId,
  sessionId,
  annotationId,
  author: { type: "assistant", id: "pdf-review-chat" },
  content: "The subject changes halfway through the sentence.",
  createdAt: now,
};

const transition = {
  sessionId,
  annotationId,
  previousStatus: "ready",
  nextStatus: "in_progress",
  actor: agent,
  idempotencyKey: "transition-1",
  createdAt: now,
};

const claim = {
  sessionId,
  annotationId,
  actor: agent,
  claimedAt: now,
  expiresAt: "2026-08-03T12:10:00Z",
};

const event = {
  schemaVersion: 1,
  id: eventId,
  type: "annotation.claimed",
  sessionId,
  annotationId,
  actor: agent,
  occurredAt: now,
  metadata: { claimant: "pi" },
};

async function withTemporaryDatabase(run) {
  const directory = await mkdtemp(join(tmpdir(), "pdf-review-store-"));
  const databasePath = join(directory, "review.sqlite");
  try {
    await run(databasePath, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function migration(version, name, sql) {
  return {
    version,
    name,
    sql,
    checksum: createHash("sha256").update(sql).digest("hex"),
  };
}

test("creates a fresh store and round-trips all Review Core records", async () => {
  await withTemporaryDatabase((databasePath) => {
    const store = openReviewStore({ databasePath, now: () => now });
    assert.deepEqual(store.appliedMigrations.map(({ version }) => version), [1, 2, 3, 4]);

    store.transaction((transactionalStore) => {
      transactionalStore.createSession(session);
      transactionalStore.createAnnotation(annotation);
      transactionalStore.appendMessage(message);
      assert.equal(transactionalStore.appendTransition(transition), 1);
      assert.equal(transactionalStore.tryCreateClaim(claim), true);
      transactionalStore.appendEvent(event);
    });

    assert.deepEqual(store.getSession(sessionId), session);
    assert.deepEqual(store.listSessions(), [session]);
    const closedSession = {
      ...session,
      status: "closed",
      updatedAt: "2026-08-03T12:30:00Z",
      closedAt: "2026-08-03T12:30:00Z",
    };
    store.updateSession(closedSession);
    assert.deepEqual(store.getSession(sessionId), closedSession);
    assert.throws(
      () => store.updateSession({
        ...closedSession,
        pdf: { ...closedSession.pdf, sha256: "e".repeat(64) },
      }),
      /changed identity/,
    );
    assert.deepEqual(store.getAnnotation(annotationId), annotation);
    assert.deepEqual(store.listAnnotations(sessionId), [annotation]);
    assert.deepEqual(store.listMessages(annotationId), [message]);
    assert.deepEqual(store.listTransitions(annotationId), [{ sequence: 1, ...transition }]);
    assert.deepEqual(store.getClaim(annotationId), claim);
    assert.deepEqual(store.listEvents(sessionId), [event]);

    const updatedAnnotation = {
      ...annotation,
      workflow: { status: "in_progress", updatedAt: now, assignedTo: agent },
    };
    store.updateAnnotation(updatedAnnotation);
    assert.deepEqual(store.getAnnotation(annotationId), updatedAnnotation);
    assert.equal(store.tryCreateClaim({ ...claim, actor: human }), false);
    assert.equal(store.releaseClaim(annotationId, human), false);
    assert.equal(store.releaseClaim(annotationId, agent), true);
    assert.equal(store.getClaim(annotationId), null);
    store.close();
  });
});

test("persists records across store restarts and enables WAL", async () => {
  await withTemporaryDatabase((databasePath) => {
    const first = openReviewStore({ databasePath });
    first.createSession(session);
    first.createAnnotation(annotation);
    first.close();

    const second = openReviewStore({ databasePath });
    assert.deepEqual(second.getSession(sessionId), session);
    assert.deepEqual(second.getAnnotation(annotationId), annotation);
    second.close();

    const database = new DatabaseSync(databasePath, { readOnly: true });
    const journalMode = database.prepare("PRAGMA journal_mode").get();
    assert.equal(Object.values(journalMode)[0], "wal");
    database.close();
  });
});

test("rolls back application transactions without partial records", async () => {
  await withTemporaryDatabase((databasePath) => {
    const store = openReviewStore({ databasePath });
    assert.throws(() => store.transaction((transactionalStore) => {
      transactionalStore.createSession(session);
      throw new Error("stop the batch");
    }), /stop the batch/);
    assert.equal(store.getSession(sessionId), null);
    store.close();
  });
});

test("enforces foreign keys and typed claim expiry", async () => {
  await withTemporaryDatabase((databasePath) => {
    const store = openReviewStore({ databasePath });
    assert.throws(() => store.createAnnotation(annotation), /FOREIGN KEY constraint failed/);
    store.createSession(session);
    store.createSession({ ...session, id: secondSessionId, title: "Second review" });
    store.createAnnotation(annotation);
    assert.throws(
      () => store.appendMessage({ ...message, sessionId: secondSessionId }),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(() => store.tryCreateClaim({ ...claim, expiresAt: now }), /Claim expiry/);
    store.close();
  });
});

test("serializes writers with bounded busy handling", async () => {
  await withTemporaryDatabase((databasePath) => {
    const first = openReviewStore({ databasePath, busyTimeoutMs: 25 });
    const second = openReviewStore({ databasePath, busyTimeoutMs: 25 });

    first.transaction((transactionalStore) => {
      transactionalStore.createSession(session);
      assert.throws(
        () => second.createSession({ ...session, id: secondSessionId, title: "Second review" }),
        /database is locked/,
      );
    });

    assert.deepEqual(first.getSession(sessionId), session);
    assert.equal(first.getSession(secondSessionId), null);
    second.close();
    first.close();
  });
});

test("upgrades a production v1 store through workflow audit, visual assets, and proposals", async () => {
  await withTemporaryDatabase((databasePath) => {
    const versionOne = openReviewStore({ databasePath, migrations: REVIEW_MIGRATIONS.slice(0, 1) });
    assert.deepEqual(versionOne.appliedMigrations.map(({ version }) => version), [1]);
    versionOne.close();

    const upgraded = openReviewStore({ databasePath });
    assert.deepEqual(upgraded.appliedMigrations.map(({ version }) => version), [1, 2, 3, 4]);
    upgraded.close();

    const database = new DatabaseSync(databasePath, { readOnly: true });
    const columns = database.prepare("PRAGMA table_info(review_transitions)").all();
    assert.equal(columns.some(({ name }) => name === "request_fingerprint"), true);
    assert.equal(columns.some(({ name }) => name === "event_id"), true);
    const eventColumns = database.prepare("PRAGMA table_info(review_events)").all();
    assert.equal(eventColumns.some(({ name }) => name === "sequence"), true);
    const assetTable = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'review_assets'").get();
    assert.equal(assetTable.name, "review_assets");
    const proposalTable = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'review_proposals'").get();
    assert.equal(proposalTable.name, "review_proposals");
    const proposalTransitionTable = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'review_proposal_transitions'").get();
    assert.equal(proposalTransitionTable.name, "review_proposal_transitions");
    database.close();
  });
});

test("repairs the empty, known legacy Copilot proposal schema without accepting arbitrary checksum drift", async () => {
  await withTemporaryDatabase((databasePath) => {
    const versionThree = openReviewStore({ databasePath, migrations: REVIEW_MIGRATIONS.slice(0, 3) });
    versionThree.close();

    const database = new DatabaseSync(databasePath);
    database.exec(`
      CREATE TABLE review_proposals (
        id TEXT PRIMARY KEY,
        schema_version INTEGER NOT NULL,
        book_id TEXT NOT NULL,
        status TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version >= 1),
        revision INTEGER NOT NULL CHECK(revision >= 0),
        base_commit TEXT NOT NULL,
        branch TEXT NOT NULL UNIQUE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX review_proposals_book_updated_idx ON review_proposals(book_id, updated_at DESC, id);
      CREATE INDEX review_proposals_status_updated_idx ON review_proposals(status, updated_at DESC, id);
    `);
    database.prepare(`
      INSERT INTO review_migrations(version, name, checksum, applied_at) VALUES (?, ?, ?, ?)
    `).run(4, "copilot_proposals", "ad0e76e66849b05dca490c3693530c08ad12bd5b65b78f532606a87e0653878e", now);
    database.close();

    const repaired = openReviewStore({ databasePath });
    assert.deepEqual(repaired.appliedMigrations.map(({ version }) => version), [1, 2, 3, 4]);
    repaired.close();

    const verified = new DatabaseSync(databasePath, { readOnly: true });
    const columns = verified.prepare("PRAGMA table_info(review_proposals)").all().map(({ name }) => name);
    assert.equal(columns.includes("creation_key"), true);
    assert.equal(columns.includes("creation_fingerprint"), true);
    const index = verified.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'review_proposals_creation_key_unique_idx'
    `).get();
    assert.equal(index.name, "review_proposals_creation_key_unique_idx");
    verified.close();
  });
});

test("applies migrations once and rejects checksum drift or newer databases", () => {
  const database = new DatabaseSync(":memory:");
  const migrations = [
    migration(1, "create_example", "CREATE TABLE example(id INTEGER PRIMARY KEY) STRICT;"),
    migration(2, "add_example_name", "ALTER TABLE example ADD COLUMN name TEXT;"),
  ];
  const applied = applyReviewMigrations(database, migrations, () => now);
  assert.deepEqual(applied.map(({ version }) => version), [1, 2]);
  assert.deepEqual(applyReviewMigrations(database, migrations, () => now), applied);

  const drifted = [
    migration(1, "create_example", "CREATE TABLE example(id INTEGER PRIMARY KEY, changed TEXT) STRICT;"),
    migrations[1],
  ];
  assert.throws(() => applyReviewMigrations(database, drifted, () => now), ReviewMigrationError);
  assert.throws(() => applyReviewMigrations(database, migrations.slice(0, 1), () => now), /newer than supported/);
  database.close();
});

test("rolls back a failed migration without recording or retaining its schema", () => {
  const database = new DatabaseSync(":memory:");
  const migrations = [
    migration(1, "create_stable", "CREATE TABLE stable(id INTEGER PRIMARY KEY) STRICT;"),
    migration(2, "broken_upgrade", `
      CREATE TABLE should_rollback(id INTEGER PRIMARY KEY) STRICT;
      INSERT INTO missing_table(id) VALUES (1);
    `),
  ];
  assert.throws(() => applyReviewMigrations(database, migrations, () => now), /broken_upgrade/);
  const applied = database.prepare("SELECT version FROM review_migrations ORDER BY version").all();
  assert.deepEqual(applied.map(({ version }) => version), [1]);
  const rolledBackTable = database.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_rollback'
  `).get();
  assert.equal(rolledBackTable, undefined);
  database.close();
});

test("rejects semantically corrupted stored JSON after restart", async () => {
  await withTemporaryDatabase((databasePath) => {
    const store = openReviewStore({ databasePath });
    store.createSession(session);
    store.close();

    const database = new DatabaseSync(databasePath);
    database.prepare("UPDATE review_sessions SET payload_json = ? WHERE id = ?")
      .run(JSON.stringify({ ...session, schemaVersion: 999 }), sessionId);
    database.close();

    const reopened = openReviewStore({ databasePath });
    assert.throws(() => reopened.getSession(sessionId), ReviewStoreCorruptionError);
    reopened.close();
  });
});

test("requires evidence for persisted resolved transitions", async () => {
  await withTemporaryDatabase((databasePath) => {
    const store = openReviewStore({ databasePath });
    store.createSession(session);
    store.createAnnotation(annotation);
    assert.throws(() => store.appendTransition({
      ...transition,
      nextStatus: "agent_resolved",
      idempotencyKey: "resolved-without-evidence",
    }), /requires evidence/);
    const sequence = store.appendTransition({
      ...transition,
      nextStatus: "agent_resolved",
      evidence,
      idempotencyKey: "resolved-with-evidence",
    });
    assert.equal(sequence, 1);
    store.close();
  });
});
