import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import {
  proposalSchema,
  proposalTransitionSchema,
  type Proposal,
  type ProposalTransition,
} from "../proposals/schema.js";
import { validateReviewVisualAsset } from "./assets.js";
import {
  reviewActorSchema,
  reviewAnnotationSchema,
  reviewEventSchema,
  reviewResolutionEvidenceSchema,
  reviewVisualAssetSchema,
  reviewSessionSchema,
  reviewThreadMessageSchema,
  reviewWorkflowStatusSchema,
  type ReviewActor,
  type ReviewAnnotation,
  type ReviewEvent,
  type ReviewSession,
  type ReviewThreadMessage,
  type ReviewVisualAsset,
} from "./schema.js";
import {
  REVIEW_MIGRATIONS,
  ReviewMigrationError,
  applyReviewMigrations,
  type AppliedReviewMigration,
  type ReviewMigration,
} from "./migrations.js";
import {
  reviewAnnotationIdSchema,
  reviewAssetIdSchema,
  reviewEventIdSchema,
  reviewMessageIdSchema,
  reviewSessionIdSchema,
  proposalIdSchema,
  type ProposalId,
} from "./ids.js";

const timestampSchema = z.iso.datetime({ offset: true });

export const reviewTransitionRecordSchema = z.object({
  sessionId: reviewSessionIdSchema,
  annotationId: reviewAnnotationIdSchema,
  previousStatus: reviewWorkflowStatusSchema,
  nextStatus: reviewWorkflowStatusSchema,
  actor: reviewActorSchema,
  reason: z.string().trim().min(1).max(4_000).optional(),
  evidence: reviewResolutionEvidenceSchema.optional(),
  action: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/).optional(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/),
  requestFingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  eventId: reviewEventIdSchema.optional(),
  createdAt: timestampSchema,
}).strict().superRefine((transition, context) => {
  if (["needs_clarification", "dismissed"].includes(transition.nextStatus) && !transition.reason) {
    context.addIssue({ code: "custom", path: ["reason"], message: `${transition.nextStatus} requires a reason.` });
  }
  if (["agent_resolved", "human_verified"].includes(transition.nextStatus) && !transition.evidence) {
    context.addIssue({ code: "custom", path: ["evidence"], message: `${transition.nextStatus} requires evidence.` });
  }
});

export const reviewClaimRecordSchema = z.object({
  sessionId: reviewSessionIdSchema,
  annotationId: reviewAnnotationIdSchema,
  actor: reviewActorSchema,
  claimedAt: timestampSchema,
  expiresAt: timestampSchema.nullable(),
}).strict().superRefine((claim, context) => {
  if (claim.expiresAt && Date.parse(claim.expiresAt) <= Date.parse(claim.claimedAt)) {
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Claim expiry must be later than claimedAt." });
  }
});

export type ReviewTransitionRecord = z.infer<typeof reviewTransitionRecordSchema>;
export type ReviewClaimRecord = z.infer<typeof reviewClaimRecordSchema>;
export type StoredReviewTransition = ReviewTransitionRecord & { sequence: number };
export interface StoredReviewAsset {
  metadata: ReviewVisualAsset;
  content: Buffer;
}

export interface OpenReviewStoreOptions {
  databasePath: string;
  migrations?: readonly ReviewMigration[];
  busyTimeoutMs?: number;
  now?: () => string;
}

export class ReviewStoreError extends Error {
  override readonly name: string = "ReviewStoreError";
}

export class ReviewStoreCorruptionError extends ReviewStoreError {
  override readonly name: string = "ReviewStoreCorruptionError";
}

function encodeJson(value: unknown): string {
  return JSON.stringify(value);
}

function decodeJson<T>(
  json: string,
  schema: z.ZodType<T>,
  description: string,
): T {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw new ReviewStoreCorruptionError(`${description} contains invalid JSON.`, { cause: error });
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ReviewStoreCorruptionError(`${description} does not match Review Core schema v1.`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

function sqliteCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

function requireChanges(result: { changes: number | bigint }, description: string): void {
  if (Number(result.changes) !== 1) throw new ReviewStoreError(`${description} was not found or changed identity.`);
}

export function defaultReviewDatabasePath(repositoryRoot: string, bookId?: string): string {
  return bookId
    ? join(repositoryRoot, "apps", "book-pdf-review", "data", bookId, "review.sqlite")
    : join(repositoryRoot, "apps", "book-pdf-review", "data", "review.sqlite");
}

export class ReviewStore {
  readonly databasePath: string;
  readonly appliedMigrations: readonly AppliedReviewMigration[];
  private readonly database: DatabaseSync;
  private inTransaction = false;
  private closed = false;

  constructor(options: OpenReviewStoreOptions) {
    const busyTimeoutMs = options.busyTimeoutMs ?? 5_000;
    if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 0 || busyTimeoutMs > 60_000) {
      throw new ReviewStoreError("busyTimeoutMs must be an integer between 0 and 60000.");
    }
    this.databasePath = options.databasePath;
    if (options.databasePath !== ":memory:") mkdirSync(dirname(options.databasePath), { recursive: true });

    this.database = new DatabaseSync(options.databasePath);
    try {
      this.database.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = ${busyTimeoutMs};`);
      this.database.exec("PRAGMA journal_mode = WAL;");
      this.appliedMigrations = applyReviewMigrations(
        this.database,
        options.migrations ?? REVIEW_MIGRATIONS,
        options.now,
      );
      this.assertHealthy();
    } catch (error) {
      this.database.close();
      if (error instanceof ReviewMigrationError || error instanceof ReviewStoreError) throw error;
      throw new ReviewStoreError(`Failed to open review database at ${options.databasePath}.`, { cause: error });
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new ReviewStoreError("Review store is closed.");
  }

  private assertHealthy(): void {
    const result = this.database.prepare("PRAGMA quick_check").get() as Record<string, unknown> | undefined;
    if (!result || !Object.values(result).includes("ok")) {
      throw new ReviewStoreCorruptionError("SQLite quick_check failed for the review database.");
    }
    const foreignKeys = this.database.prepare("PRAGMA foreign_keys").get() as Record<string, unknown> | undefined;
    if (!foreignKeys || Number(Object.values(foreignKeys)[0]) !== 1) {
      throw new ReviewStoreError("SQLite foreign key enforcement is not enabled.");
    }
    const violations = this.database.prepare("PRAGMA foreign_key_check").all();
    if (violations.length > 0) {
      throw new ReviewStoreCorruptionError("SQLite foreign_key_check found invalid Review Core references.");
    }
  }

  close(): void {
    if (this.closed) return;
    if (this.inTransaction) throw new ReviewStoreError("Cannot close the review store during a transaction.");
    this.database.close();
    this.closed = true;
  }

  transaction<T>(work: (store: ReviewStore) => T): T {
    this.assertOpen();
    if (this.inTransaction) throw new ReviewStoreError("Nested review store transactions are not supported.");
    this.database.exec("BEGIN IMMEDIATE");
    this.inTransaction = true;
    try {
      const result = work(this);
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the application error when SQLite has already rolled back.
      }
      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  createSession(input: ReviewSession): void {
    this.assertOpen();
    const session = reviewSessionSchema.parse(input);
    this.database.prepare(`
      INSERT INTO review_sessions(
        id, schema_version, status, pdf_sha256, source_git_commit,
        source_map_sha256, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      session.id,
      session.schemaVersion,
      session.status,
      session.pdf.sha256,
      session.source.gitCommit,
      session.source.sourceMapSha256,
      encodeJson(session),
      session.createdAt,
      session.updatedAt,
    );
  }

  updateSession(input: ReviewSession): void {
    this.assertOpen();
    const session = reviewSessionSchema.parse(input);
    const result = this.database.prepare(`
      UPDATE review_sessions
      SET status = ?, payload_json = ?, updated_at = ?
      WHERE id = ? AND pdf_sha256 = ? AND source_git_commit = ?
        AND source_map_sha256 = ? AND created_at = ?
    `).run(
      session.status,
      encodeJson(session),
      session.updatedAt,
      session.id,
      session.pdf.sha256,
      session.source.gitCommit,
      session.source.sourceMapSha256,
      session.createdAt,
    );
    requireChanges(result, `Review session ${session.id}`);
  }

  getSession(id: string): ReviewSession | null {
    this.assertOpen();
    const validId = reviewSessionIdSchema.parse(id);
    const row = this.database.prepare(`
      SELECT id, payload_json AS payloadJson FROM review_sessions WHERE id = ?
    `).get(validId) as { id: string; payloadJson: string } | undefined;
    if (!row) return null;
    const session = decodeJson(row.payloadJson, reviewSessionSchema, `Review session ${validId}`);
    if (session.id !== row.id) throw new ReviewStoreCorruptionError(`Review session ${validId} identity is inconsistent.`);
    return session;
  }

  listSessions(): ReviewSession[] {
    this.assertOpen();
    const rows = this.database.prepare(`
      SELECT id, payload_json AS payloadJson FROM review_sessions ORDER BY created_at, id
    `).all() as unknown as Array<{ id: string; payloadJson: string }>;
    return rows.map((row) => {
      const session = decodeJson(row.payloadJson, reviewSessionSchema, `Review session ${row.id}`);
      if (session.id !== row.id) throw new ReviewStoreCorruptionError(`Review session ${row.id} identity is inconsistent.`);
      return session;
    });
  }

  createAnnotation(input: ReviewAnnotation): void {
    this.assertOpen();
    const annotation = reviewAnnotationSchema.parse(input);
    this.database.prepare(`
      INSERT INTO review_annotations(
        id, session_id, schema_version, target_type, reliability_status,
        workflow_status, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      annotation.id,
      annotation.sessionId,
      annotation.schemaVersion,
      annotation.target.type,
      annotation.reliability.status,
      annotation.workflow.status,
      encodeJson(annotation),
      annotation.createdAt,
      annotation.updatedAt,
    );
  }

  updateAnnotation(input: ReviewAnnotation): void {
    this.assertOpen();
    const annotation = reviewAnnotationSchema.parse(input);
    const result = this.database.prepare(`
      UPDATE review_annotations
      SET target_type = ?, reliability_status = ?, workflow_status = ?, payload_json = ?, updated_at = ?
      WHERE id = ? AND session_id = ? AND created_at = ?
    `).run(
      annotation.target.type,
      annotation.reliability.status,
      annotation.workflow.status,
      encodeJson(annotation),
      annotation.updatedAt,
      annotation.id,
      annotation.sessionId,
      annotation.createdAt,
    );
    requireChanges(result, `Review annotation ${annotation.id}`);
  }

  getAnnotation(id: string): ReviewAnnotation | null {
    this.assertOpen();
    const validId = reviewAnnotationIdSchema.parse(id);
    const row = this.database.prepare(`
      SELECT id, session_id AS sessionId, payload_json AS payloadJson
      FROM review_annotations WHERE id = ?
    `).get(validId) as { id: string; sessionId: string; payloadJson: string } | undefined;
    if (!row) return null;
    const annotation = decodeJson(row.payloadJson, reviewAnnotationSchema, `Review annotation ${validId}`);
    if (annotation.id !== row.id || annotation.sessionId !== row.sessionId) {
      throw new ReviewStoreCorruptionError(`Review annotation ${validId} identity is inconsistent.`);
    }
    return annotation;
  }

  listAnnotations(sessionId: string): ReviewAnnotation[] {
    this.assertOpen();
    const validSessionId = reviewSessionIdSchema.parse(sessionId);
    const rows = this.database.prepare(`
      SELECT id, session_id AS sessionId, payload_json AS payloadJson
      FROM review_annotations WHERE session_id = ? ORDER BY created_at, id
    `).all(validSessionId) as unknown as Array<{ id: string; sessionId: string; payloadJson: string }>;
    return rows.map((row) => {
      const annotation = decodeJson(row.payloadJson, reviewAnnotationSchema, `Review annotation ${row.id}`);
      if (annotation.id !== row.id || annotation.sessionId !== row.sessionId) {
        throw new ReviewStoreCorruptionError(`Review annotation ${row.id} identity is inconsistent.`);
      }
      return annotation;
    });
  }

  appendMessage(input: ReviewThreadMessage): void {
    this.assertOpen();
    const message = reviewThreadMessageSchema.parse(input);
    this.database.prepare(`
      INSERT INTO review_messages(
        id, session_id, annotation_id, schema_version, author_type, payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      message.id,
      message.sessionId,
      message.annotationId,
      message.schemaVersion,
      message.author.type,
      encodeJson(message),
      message.createdAt,
    );
  }

  getMessage(id: string): ReviewThreadMessage | null {
    this.assertOpen();
    const validId = reviewMessageIdSchema.parse(id);
    const row = this.database.prepare(`
      SELECT id, annotation_id AS annotationId, payload_json AS payloadJson
      FROM review_messages WHERE id = ?
    `).get(validId) as { id: string; annotationId: string; payloadJson: string } | undefined;
    if (!row) return null;
    const message = decodeJson(row.payloadJson, reviewThreadMessageSchema, `Review message ${validId}`);
    if (message.id !== row.id || message.annotationId !== row.annotationId) {
      throw new ReviewStoreCorruptionError(`Review message ${validId} identity is inconsistent.`);
    }
    return message;
  }

  listMessages(annotationId: string): ReviewThreadMessage[] {
    this.assertOpen();
    const validId = reviewAnnotationIdSchema.parse(annotationId);
    const rows = this.database.prepare(`
      SELECT id, annotation_id AS annotationId, payload_json AS payloadJson
      FROM review_messages WHERE annotation_id = ? ORDER BY created_at, id
    `).all(validId) as unknown as Array<{ id: string; annotationId: string; payloadJson: string }>;
    return rows.map((row) => {
      const message = decodeJson(row.payloadJson, reviewThreadMessageSchema, `Review message ${row.id}`);
      if (message.id !== row.id || message.annotationId !== row.annotationId) {
        throw new ReviewStoreCorruptionError(`Review message ${row.id} identity is inconsistent.`);
      }
      return message;
    });
  }

  createVisualAsset(metadataInput: ReviewVisualAsset, contentInput: Uint8Array): void {
    this.assertOpen();
    const metadata = reviewVisualAssetSchema.parse(metadataInput);
    const content = validateReviewVisualAsset(metadata, contentInput);
    this.database.prepare(`
      INSERT INTO review_assets(
        id, session_id, annotation_id, metadata_json, content, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      metadata.id,
      metadata.sessionId,
      metadata.annotationId,
      encodeJson(metadata),
      content,
      metadata.createdAt,
    );
  }

  listVisualAssets(sessionId: string): StoredReviewAsset[] {
    this.assertOpen();
    const validSessionId = reviewSessionIdSchema.parse(sessionId);
    const rows = this.database.prepare(`
      SELECT id, session_id AS sessionId, annotation_id AS annotationId,
             metadata_json AS metadataJson, content
      FROM review_assets WHERE session_id = ? ORDER BY created_at, id
    `).all(validSessionId) as unknown as Array<{
      id: string;
      sessionId: string;
      annotationId: string;
      metadataJson: string;
      content: Uint8Array;
    }>;
    return rows.map((row) => {
      const metadata = decodeJson(row.metadataJson, reviewVisualAssetSchema, `Review asset ${row.id}`);
      if (metadata.id !== row.id || metadata.sessionId !== row.sessionId || metadata.annotationId !== row.annotationId) {
        throw new ReviewStoreCorruptionError(`Review asset ${row.id} identity is inconsistent.`);
      }
      return { metadata, content: validateReviewVisualAsset(metadata, row.content) };
    });
  }

  getVisualAsset(id: string): StoredReviewAsset | null {
    this.assertOpen();
    const validId = reviewAssetIdSchema.parse(id);
    const row = this.database.prepare(`
      SELECT id, session_id AS sessionId, annotation_id AS annotationId,
             metadata_json AS metadataJson, content
      FROM review_assets WHERE id = ?
    `).get(validId) as {
      id: string;
      sessionId: string;
      annotationId: string;
      metadataJson: string;
      content: Uint8Array;
    } | undefined;
    if (!row) return null;
    const metadata = decodeJson(row.metadataJson, reviewVisualAssetSchema, `Review asset ${row.id}`);
    if (metadata.id !== row.id || metadata.sessionId !== row.sessionId || metadata.annotationId !== row.annotationId) {
      throw new ReviewStoreCorruptionError(`Review asset ${row.id} identity is inconsistent.`);
    }
    return { metadata, content: validateReviewVisualAsset(metadata, row.content) };
  }

  appendTransition(input: ReviewTransitionRecord): number {
    this.assertOpen();
    const transition = reviewTransitionRecordSchema.parse(input);
    const result = this.database.prepare(`
      INSERT INTO review_transitions(
        session_id, annotation_id, previous_status, next_status, actor_json,
        reason, evidence_json, action, idempotency_key, request_fingerprint,
        event_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      transition.sessionId,
      transition.annotationId,
      transition.previousStatus,
      transition.nextStatus,
      encodeJson(transition.actor),
      transition.reason ?? null,
      transition.evidence ? encodeJson(transition.evidence) : null,
      transition.action ?? null,
      transition.idempotencyKey,
      transition.requestFingerprint ?? null,
      transition.eventId ?? null,
      transition.createdAt,
    );
    return Number(result.lastInsertRowid);
  }

  listTransitions(annotationId: string): StoredReviewTransition[] {
    this.assertOpen();
    const validId = reviewAnnotationIdSchema.parse(annotationId);
    const rows = this.database.prepare(`
      SELECT sequence, session_id AS sessionId, annotation_id AS annotationId,
             previous_status AS previousStatus, next_status AS nextStatus,
             actor_json AS actorJson, reason, evidence_json AS evidenceJson,
             action, idempotency_key AS idempotencyKey,
             request_fingerprint AS requestFingerprint, event_id AS eventId,
             created_at AS createdAt
      FROM review_transitions WHERE annotation_id = ? ORDER BY sequence
    `).all(validId) as unknown as Array<{
      sequence: number;
      sessionId: string;
      annotationId: string;
      previousStatus: string;
      nextStatus: string;
      actorJson: string;
      reason: string | null;
      evidenceJson: string | null;
      action: string | null;
      idempotencyKey: string;
      requestFingerprint: string | null;
      eventId: string | null;
      createdAt: string;
    }>;
    return rows.map((row) => ({
      sequence: row.sequence,
      ...reviewTransitionRecordSchema.parse({
        sessionId: row.sessionId,
        annotationId: row.annotationId,
        previousStatus: row.previousStatus,
        nextStatus: row.nextStatus,
        actor: decodeJson(row.actorJson, reviewActorSchema, `Review transition ${row.sequence} actor`),
        ...(row.reason === null ? {} : { reason: row.reason }),
        ...(row.evidenceJson === null
          ? {}
          : { evidence: decodeJson(row.evidenceJson, reviewResolutionEvidenceSchema, `Review transition ${row.sequence} evidence`) }),
        ...(row.action === null ? {} : { action: row.action }),
        idempotencyKey: row.idempotencyKey,
        ...(row.requestFingerprint === null ? {} : { requestFingerprint: row.requestFingerprint }),
        ...(row.eventId === null ? {} : { eventId: row.eventId }),
        createdAt: row.createdAt,
      }),
    }));
  }

  getTransitionByIdempotencyKey(idempotencyKey: string): StoredReviewTransition | null {
    this.assertOpen();
    const validKey = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/).parse(idempotencyKey);
    const row = this.database.prepare(`
      SELECT annotation_id AS annotationId FROM review_transitions WHERE idempotency_key = ?
    `).get(validKey) as { annotationId: string } | undefined;
    if (!row) return null;
    return this.listTransitions(row.annotationId)
      .find((transition) => transition.idempotencyKey === validKey) ?? null;
  }

  tryCreateClaim(input: ReviewClaimRecord): boolean {
    this.assertOpen();
    const claim = reviewClaimRecordSchema.parse(input);
    const result = this.database.prepare(`
      INSERT INTO review_claims(annotation_id, session_id, actor_json, claimed_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(annotation_id) DO UPDATE SET
        session_id = excluded.session_id,
        actor_json = excluded.actor_json,
        claimed_at = excluded.claimed_at,
        expires_at = excluded.expires_at
      WHERE review_claims.expires_at IS NOT NULL
        AND review_claims.expires_at <= excluded.claimed_at
    `).run(
      claim.annotationId,
      claim.sessionId,
      encodeJson(claim.actor),
      claim.claimedAt,
      claim.expiresAt,
    );
    return Number(result.changes) === 1;
  }

  getClaim(annotationId: string): ReviewClaimRecord | null {
    this.assertOpen();
    const validId = reviewAnnotationIdSchema.parse(annotationId);
    const row = this.database.prepare(`
      SELECT annotation_id AS annotationId, session_id AS sessionId,
             actor_json AS actorJson, claimed_at AS claimedAt, expires_at AS expiresAt
      FROM review_claims WHERE annotation_id = ?
    `).get(validId) as {
      annotationId: string;
      sessionId: string;
      actorJson: string;
      claimedAt: string;
      expiresAt: string | null;
    } | undefined;
    if (!row) return null;
    return reviewClaimRecordSchema.parse({
      sessionId: row.sessionId,
      annotationId: row.annotationId,
      actor: decodeJson(row.actorJson, reviewActorSchema, `Review claim ${row.annotationId} actor`),
      claimedAt: row.claimedAt,
      expiresAt: row.expiresAt,
    });
  }

  deleteClaim(annotationId: string): boolean {
    this.assertOpen();
    const validId = reviewAnnotationIdSchema.parse(annotationId);
    const result = this.database.prepare(`
      DELETE FROM review_claims WHERE annotation_id = ?
    `).run(validId);
    return Number(result.changes) === 1;
  }

  releaseClaim(annotationId: string, actor: ReviewActor): boolean {
    this.assertOpen();
    const validId = reviewAnnotationIdSchema.parse(annotationId);
    const validActor = reviewActorSchema.parse(actor);
    const result = this.database.prepare(`
      DELETE FROM review_claims WHERE annotation_id = ? AND actor_json = ?
    `).run(validId, encodeJson(validActor));
    return Number(result.changes) === 1;
  }

  appendEvent(input: ReviewEvent): void {
    this.assertOpen();
    const event = reviewEventSchema.parse(input);
    this.database.prepare(`
      INSERT INTO review_events(
        id, session_id, annotation_id, schema_version, event_type, payload_json, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.id,
      event.sessionId,
      event.annotationId ?? null,
      event.schemaVersion,
      event.type,
      encodeJson(event),
      event.occurredAt,
    );
  }

  getEvent(id: string): ReviewEvent | null {
    this.assertOpen();
    const validId = reviewEventIdSchema.parse(id);
    const row = this.database.prepare(`
      SELECT id, session_id AS sessionId, payload_json AS payloadJson
      FROM review_events WHERE id = ?
    `).get(validId) as { id: string; sessionId: string; payloadJson: string } | undefined;
    if (!row) return null;
    const event = decodeJson(row.payloadJson, reviewEventSchema, `Review event ${validId}`);
    if (event.id !== row.id || event.sessionId !== row.sessionId) {
      throw new ReviewStoreCorruptionError(`Review event ${validId} identity is inconsistent.`);
    }
    return event;
  }

  listEvents(sessionId: string): ReviewEvent[] {
    this.assertOpen();
    const validId = reviewSessionIdSchema.parse(sessionId);
    const rows = this.database.prepare(`
      SELECT id, session_id AS sessionId, payload_json AS payloadJson
      FROM review_events WHERE session_id = ? ORDER BY sequence
    `).all(validId) as unknown as Array<{ id: string; sessionId: string; payloadJson: string }>;
    return rows.map((row) => {
      const event = decodeJson(row.payloadJson, reviewEventSchema, `Review event ${row.id}`);
      if (event.id !== row.id || event.sessionId !== row.sessionId) {
        throw new ReviewStoreCorruptionError(`Review event ${row.id} identity is inconsistent.`);
      }
      return event;
    });
  }

  createProposal(input: Proposal, creationKey: string, creationFingerprint: string): void {
    this.assertOpen();
    const proposal = proposalSchema.parse(input);
    const validCreationKey = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/).parse(creationKey);
    const validCreationFingerprint = z.string().regex(/^[0-9a-f]{64}$/).parse(creationFingerprint);
    this.database.prepare(`
      INSERT INTO review_proposals(
        id, schema_version, book_id, status, version, revision, base_commit,
        branch, creation_key, creation_fingerprint, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      proposal.id,
      proposal.schemaVersion,
      proposal.bookId,
      proposal.status,
      proposal.version,
      proposal.revision,
      proposal.baseCommit,
      proposal.branch,
      validCreationKey,
      validCreationFingerprint,
      encodeJson(proposal),
      proposal.createdAt,
      proposal.updatedAt,
    );
  }

  getProposal(id: ProposalId): Proposal | null {
    this.assertOpen();
    const validId = proposalIdSchema.parse(id);
    const row = this.database.prepare(`
      SELECT id, book_id AS bookId, version, payload_json AS payloadJson
      FROM review_proposals WHERE id = ?
    `).get(validId) as { id: string; bookId: string; version: number; payloadJson: string } | undefined;
    if (!row) return null;
    const proposal = decodeJson(row.payloadJson, proposalSchema, `Proposal ${validId}`);
    if (proposal.id !== row.id || proposal.bookId !== row.bookId || proposal.version !== row.version) {
      throw new ReviewStoreCorruptionError(`Proposal ${validId} identity is inconsistent.`);
    }
    return proposal;
  }

  getProposalByCreationKey(creationKey: string): { proposal: Proposal; creationFingerprint: string } | null {
    this.assertOpen();
    const key = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/).parse(creationKey);
    const row = this.database.prepare(`
      SELECT id, book_id AS bookId, version, creation_fingerprint AS creationFingerprint,
             payload_json AS payloadJson
      FROM review_proposals WHERE creation_key = ?
    `).get(key) as {
      id: string;
      bookId: string;
      version: number;
      creationFingerprint: string;
      payloadJson: string;
    } | undefined;
    if (!row) return null;
    const proposal = decodeJson(row.payloadJson, proposalSchema, `Proposal ${row.id}`);
    if (proposal.id !== row.id || proposal.bookId !== row.bookId || proposal.version !== row.version) {
      throw new ReviewStoreCorruptionError(`Proposal ${row.id} identity is inconsistent.`);
    }
    return { proposal, creationFingerprint: row.creationFingerprint };
  }

  listProposals(bookId?: string): Proposal[] {
    this.assertOpen();
    const rows = (bookId === undefined
      ? this.database.prepare(`
          SELECT id, book_id AS bookId, version, payload_json AS payloadJson
          FROM review_proposals ORDER BY updated_at DESC, id
        `).all()
      : this.database.prepare(`
          SELECT id, book_id AS bookId, version, payload_json AS payloadJson
          FROM review_proposals WHERE book_id = ? ORDER BY updated_at DESC, id
        `).all(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120).parse(bookId))
      ) as unknown as Array<{ id: string; bookId: string; version: number; payloadJson: string }>;
    return rows.map((row) => {
      const proposal = decodeJson(row.payloadJson, proposalSchema, `Proposal ${row.id}`);
      if (proposal.id !== row.id || proposal.bookId !== row.bookId || proposal.version !== row.version) {
        throw new ReviewStoreCorruptionError(`Proposal ${row.id} identity is inconsistent.`);
      }
      return proposal;
    });
  }

  updateProposal(input: Proposal, expectedVersion: number): void {
    this.assertOpen();
    const proposal = proposalSchema.parse(input);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || proposal.version !== expectedVersion + 1) {
      throw new ReviewStoreError("Proposal updates must increment the expected version exactly once.");
    }
    const result = this.database.prepare(`
      UPDATE review_proposals
      SET status = ?, version = ?, revision = ?, payload_json = ?, updated_at = ?
      WHERE id = ? AND version = ? AND book_id = ? AND base_commit = ? AND branch = ?
    `).run(
      proposal.status,
      proposal.version,
      proposal.revision,
      encodeJson(proposal),
      proposal.updatedAt,
      proposal.id,
      expectedVersion,
      proposal.bookId,
      proposal.baseCommit,
      proposal.branch,
    );
    requireChanges(result, `Proposal ${proposal.id} at version ${expectedVersion}`);
  }

  appendProposalTransition(input: Omit<ProposalTransition, "sequence">): number {
    this.assertOpen();
    const transition = proposalTransitionSchema.omit({ sequence: true }).parse(input);
    const result = this.database.prepare(`
      INSERT INTO review_proposal_transitions(
        proposal_id, action, previous_status, next_status, previous_version,
        next_version, actor_json, idempotency_key, request_fingerprint,
        payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      transition.proposalId,
      transition.action,
      transition.previousStatus,
      transition.nextStatus,
      transition.previousVersion,
      transition.nextVersion,
      encodeJson(transition.actor),
      transition.idempotencyKey,
      transition.requestFingerprint,
      encodeJson(transition),
      transition.createdAt,
    );
    return Number(result.lastInsertRowid);
  }

  getProposalTransitionByIdempotencyKey(idempotencyKey: string): ProposalTransition | null {
    this.assertOpen();
    const key = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/).parse(idempotencyKey);
    const row = this.database.prepare(`
      SELECT sequence, proposal_id AS proposalId, payload_json AS payloadJson
      FROM review_proposal_transitions WHERE idempotency_key = ?
    `).get(key) as { sequence: number; proposalId: string; payloadJson: string } | undefined;
    if (!row) return null;
    const payload = decodeJson(
      row.payloadJson,
      proposalTransitionSchema.omit({ sequence: true }),
      `Proposal transition ${row.sequence}`,
    );
    return proposalTransitionSchema.parse({ sequence: row.sequence, ...payload });
  }

  listProposalTransitions(id: ProposalId): ProposalTransition[] {
    this.assertOpen();
    const proposalId = proposalIdSchema.parse(id);
    const rows = this.database.prepare(`
      SELECT sequence, payload_json AS payloadJson
      FROM review_proposal_transitions WHERE proposal_id = ? ORDER BY sequence
    `).all(proposalId) as unknown as Array<{ sequence: number; payloadJson: string }>;
    return rows.map((row) => {
      const payload = decodeJson(
        row.payloadJson,
        proposalTransitionSchema.omit({ sequence: true }),
        `Proposal transition ${row.sequence}`,
      );
      return proposalTransitionSchema.parse({ sequence: row.sequence, ...payload });
    });
  }

  // Used by migration and corruption tests; application callers should use typed methods above.
  unsafeDatabaseForTests(): DatabaseSync {
    this.assertOpen();
    if (process.env.NODE_ENV !== "test") {
      throw new ReviewStoreError("Raw review database access is available only when NODE_ENV=test.");
    }
    return this.database;
  }
}

export function openReviewStore(options: OpenReviewStoreOptions): ReviewStore {
  return new ReviewStore(options);
}
