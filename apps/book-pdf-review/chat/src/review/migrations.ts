import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export interface ReviewMigration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export interface AppliedReviewMigration {
  version: number;
  name: string;
  checksum: string;
  appliedAt: string;
}

const INITIAL_REVIEW_STORE_SQL = `
CREATE TABLE review_sessions (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  status TEXT NOT NULL,
  pdf_sha256 TEXT NOT NULL,
  source_git_commit TEXT NOT NULL,
  source_map_sha256 TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE review_annotations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
  schema_version INTEGER NOT NULL,
  target_type TEXT NOT NULL,
  reliability_status TEXT NOT NULL,
  workflow_status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(id, session_id)
) STRICT;

CREATE INDEX review_annotations_session_status_idx
  ON review_annotations(session_id, workflow_status, created_at, id);

CREATE TABLE review_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
  annotation_id TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  author_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(annotation_id, session_id)
    REFERENCES review_annotations(id, session_id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX review_messages_annotation_created_idx
  ON review_messages(annotation_id, created_at, id);

CREATE TABLE review_transitions (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
  annotation_id TEXT NOT NULL,
  previous_status TEXT NOT NULL,
  next_status TEXT NOT NULL,
  actor_json TEXT NOT NULL,
  reason TEXT,
  evidence_json TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  FOREIGN KEY(annotation_id, session_id)
    REFERENCES review_annotations(id, session_id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX review_transitions_annotation_sequence_idx
  ON review_transitions(annotation_id, sequence);

CREATE TABLE review_claims (
  annotation_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
  actor_json TEXT NOT NULL,
  claimed_at TEXT NOT NULL,
  expires_at TEXT,
  FOREIGN KEY(annotation_id, session_id)
    REFERENCES review_annotations(id, session_id) ON DELETE CASCADE
) STRICT;

CREATE INDEX review_claims_session_idx ON review_claims(session_id, claimed_at);

CREATE TABLE review_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
  annotation_id TEXT,
  schema_version INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  FOREIGN KEY(annotation_id, session_id)
    REFERENCES review_annotations(id, session_id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX review_events_session_time_idx
  ON review_events(session_id, occurred_at, id);
CREATE INDEX review_events_annotation_time_idx
  ON review_events(annotation_id, occurred_at, id);
`;

const WORKFLOW_AUDIT_SQL = `
ALTER TABLE review_transitions ADD COLUMN action TEXT;
ALTER TABLE review_transitions ADD COLUMN request_fingerprint TEXT;
ALTER TABLE review_transitions ADD COLUMN event_id TEXT;
CREATE UNIQUE INDEX review_transitions_event_id_unique_idx
  ON review_transitions(event_id) WHERE event_id IS NOT NULL;

ALTER TABLE review_events ADD COLUMN sequence INTEGER;
UPDATE review_events SET sequence = rowid WHERE sequence IS NULL;
CREATE UNIQUE INDEX review_events_sequence_unique_idx ON review_events(sequence);
CREATE TRIGGER review_events_assign_sequence
AFTER INSERT ON review_events
WHEN NEW.sequence IS NULL
BEGIN
  UPDATE review_events SET sequence = NEW.rowid WHERE rowid = NEW.rowid;
END;
`;

const VISUAL_ASSETS_SQL = `
CREATE TABLE review_assets (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
  annotation_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  content BLOB NOT NULL CHECK(length(content) > 0 AND length(content) <= 200000),
  created_at TEXT NOT NULL,
  FOREIGN KEY(annotation_id, session_id)
    REFERENCES review_annotations(id, session_id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX review_assets_session_annotation_idx
  ON review_assets(session_id, annotation_id, created_at, id);
`;

// A pre-release Buttercup runtime applied this migration before its
// idempotency columns were added. Keep this precise checksum as a compatibility
// boundary: no arbitrary checksum drift is ever accepted.
const LEGACY_COPILOT_PROPOSALS_CHECKSUM = "ad0e76e66849b05dca490c3693530c08ad12bd5b65b78f532606a87e0653878e";

const COPILOT_PROPOSALS_SQL = `
CREATE TABLE review_proposals (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  book_id TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  revision INTEGER NOT NULL CHECK(revision >= 0),
  base_commit TEXT NOT NULL,
  branch TEXT NOT NULL UNIQUE,
  creation_key TEXT NOT NULL UNIQUE,
  creation_fingerprint TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX review_proposals_book_updated_idx
  ON review_proposals(book_id, updated_at DESC, id);
CREATE INDEX review_proposals_status_updated_idx
  ON review_proposals(status, updated_at DESC, id);

CREATE TABLE review_proposal_transitions (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id TEXT NOT NULL REFERENCES review_proposals(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  previous_status TEXT NOT NULL,
  next_status TEXT NOT NULL,
  previous_version INTEGER NOT NULL,
  next_version INTEGER NOT NULL,
  actor_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX review_proposal_transitions_proposal_sequence_idx
  ON review_proposal_transitions(proposal_id, sequence);
`;

function checksum(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

function defineMigration(version: number, name: string, sql: string): ReviewMigration {
  return Object.freeze({ version, name, sql, checksum: checksum(sql) });
}

export const REVIEW_MIGRATIONS: readonly ReviewMigration[] = Object.freeze([
  defineMigration(1, "initial_review_store", INITIAL_REVIEW_STORE_SQL),
  defineMigration(2, "workflow_audit", WORKFLOW_AUDIT_SQL),
  defineMigration(3, "visual_assets", VISUAL_ASSETS_SQL),
  defineMigration(4, "copilot_proposals", COPILOT_PROPOSALS_SQL),
]);

export class ReviewMigrationError extends Error {
  override readonly name = "ReviewMigrationError";
}

function assertMigrationSequence(migrations: readonly ReviewMigration[]): void {
  for (const [index, migration] of migrations.entries()) {
    const expectedVersion = index + 1;
    if (migration.version !== expectedVersion) {
      throw new ReviewMigrationError(
        `Review migrations must be contiguous from version 1; expected ${expectedVersion}, received ${migration.version}.`,
      );
    }
    if (!/^[a-z][a-z0-9_]*$/.test(migration.name)) {
      throw new ReviewMigrationError(`Invalid review migration name: ${migration.name}.`);
    }
    if (!/^[0-9a-f]{64}$/.test(migration.checksum)) {
      throw new ReviewMigrationError(`Invalid checksum for review migration ${migration.version}.`);
    }
  }
}

export function getAppliedReviewMigrations(database: DatabaseSync): AppliedReviewMigration[] {
  return database.prepare(`
    SELECT version, name, checksum, applied_at AS appliedAt
    FROM review_migrations
    ORDER BY version
  `).all() as unknown as AppliedReviewMigration[];
}

function proposalSchemaSummary(database: DatabaseSync): string {
  const columns = database.prepare("PRAGMA table_info(review_proposals)").all()
    .map((column) => String((column as { name?: unknown }).name ?? "?"));
  const indexes = database.prepare("PRAGMA index_list(review_proposals)").all()
    .map((index) => String((index as { name?: unknown }).name ?? "?"));
  const count = Number((database.prepare("SELECT COUNT(*) AS count FROM review_proposals").get() as { count?: unknown }).count ?? 0);
  return JSON.stringify({ columns, indexes, count });
}

function repairKnownLegacyCopilotProposalSchema(database: DatabaseSync, record: AppliedReviewMigration): boolean {
  if (
    record.version !== 4
    || record.name !== "copilot_proposals"
    || record.checksum !== LEGACY_COPILOT_PROPOSALS_CHECKSUM
  ) return false;

  const summary = JSON.parse(proposalSchemaSummary(database)) as { columns: string[]; count: number };
  const missingColumns = ["creation_key", "creation_fingerprint"].filter((column) => !summary.columns.includes(column));
  if (missingColumns.length === 0) return true;
  if (summary.count !== 0) {
    throw new ReviewMigrationError(
      "The known legacy Copilot proposal schema contains records and requires a reviewed data migration.",
    );
  }
  if (missingColumns.length !== 2) {
    throw new ReviewMigrationError(
      `The known legacy Copilot proposal schema is incomplete: missing ${missingColumns.join(", ")}.`,
    );
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
      ALTER TABLE review_proposals ADD COLUMN creation_key TEXT NOT NULL DEFAULT '';
      ALTER TABLE review_proposals ADD COLUMN creation_fingerprint TEXT NOT NULL DEFAULT '';
      CREATE UNIQUE INDEX review_proposals_creation_key_unique_idx ON review_proposals(creation_key);
    `);
    database.exec("COMMIT");
  } catch (error) {
    try {
      database.exec("ROLLBACK");
    } catch {
      // Keep the original migration failure.
    }
    throw new ReviewMigrationError("Could not repair the known legacy Copilot proposal schema.", { cause: error });
  }
  return true;
}

export function applyReviewMigrations(
  database: DatabaseSync,
  migrations: readonly ReviewMigration[] = REVIEW_MIGRATIONS,
  now: () => string = () => new Date().toISOString(),
): AppliedReviewMigration[] {
  assertMigrationSequence(migrations);
  database.exec(`
    CREATE TABLE IF NOT EXISTS review_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);

  const applied = getAppliedReviewMigrations(database);
  if (applied.length > migrations.length) {
    throw new ReviewMigrationError(
      `Review database version ${applied.length} is newer than supported version ${migrations.length}.`,
    );
  }

  for (const [index, record] of applied.entries()) {
    const expected = migrations[index];
    if (!expected || record.version !== expected.version) {
      throw new ReviewMigrationError(`Review database migration history has a gap at version ${index + 1}.`);
    }
    if (record.name !== expected.name || record.checksum !== expected.checksum) {
      if (repairKnownLegacyCopilotProposalSchema(database, record)) continue;
      const schema = record.version === 4 ? ` proposal_schema=${proposalSchemaSummary(database)}` : "";
      throw new ReviewMigrationError(
        `Review migration ${record.version} does not match the committed name and checksum (stored=${record.name}:${record.checksum}, expected=${expected.name}:${expected.checksum}).${schema}`,
      );
    }
  }

  const insertMigration = database.prepare(`
    INSERT INTO review_migrations(version, name, checksum, applied_at)
    VALUES (?, ?, ?, ?)
  `);

  for (const migration of migrations.slice(applied.length)) {
    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec(migration.sql);
      insertMigration.run(migration.version, migration.name, migration.checksum, now());
      database.exec("COMMIT");
    } catch (error) {
      try {
        database.exec("ROLLBACK");
      } catch {
        // Preserve the migration failure when SQLite already rolled back.
      }
      throw new ReviewMigrationError(
        `Failed to apply review migration ${migration.version} (${migration.name}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return getAppliedReviewMigrations(database);
}
