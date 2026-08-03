import { createHash } from "node:crypto";

import { z } from "zod";

import {
  createReviewEventId,
  reviewAnnotationIdSchema,
  reviewSessionIdSchema,
  type ReviewEventId,
} from "./ids.js";
import {
  REVIEW_SCHEMA_VERSION,
  reviewActorSchema,
  reviewAnnotationSchema,
  reviewSessionSchema,
  reviewThreadMessageSchema,
  reviewTransitionRequestSchema,
  type ReviewActor,
  type ReviewAnnotation,
  type ReviewEvent,
  type ReviewSession,
  type ReviewThreadMessage,
  type ReviewTransitionRequest,
  type ReviewWorkflow,
} from "./schema.js";
import {
  getRequiredWorkflowActor,
  getWorkflowTransitionTarget,
  type ReviewWorkflowAction,
} from "./workflow.js";
import {
  ReviewStore,
  reviewTransitionRecordSchema,
  type ReviewClaimRecord,
  type StoredReviewTransition,
} from "./sqlite-store.js";

const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
const sessionActionSchema = z.enum(["close", "resume"]);
const releaseRequestSchema = z.object({
  actor: reviewActorSchema,
  reason: z.string().trim().min(1).max(4_000),
}).strict();

export interface ReviewServiceOptions {
  store: ReviewStore;
  now?: () => string;
  createEventId?: () => ReviewEventId;
  claimDurationMs?: number;
}

export interface ReviewServiceOutcome {
  annotation: ReviewAnnotation;
  transition: StoredReviewTransition;
  event: ReviewEvent;
  replayed: boolean;
}

export interface ReviewClaimOutcome extends ReviewServiceOutcome {
  claim: ReviewClaimRecord | null;
}

export interface ReviewCreationOutcome<T> {
  record: T;
  event: ReviewEvent;
}

export interface ReviewSessionMutationOutcome {
  session: ReviewSession;
  event: ReviewEvent | null;
  replayed: boolean;
}

export type ReviewSessionArchiveOutcome = ReviewSessionMutationOutcome;

export class ReviewServiceError extends Error {
  override readonly name: string = "ReviewServiceError";
}

export class ReviewNotFoundError extends ReviewServiceError {
  override readonly name: string = "ReviewNotFoundError";
}

export class ReviewConflictError extends ReviewServiceError {
  override readonly name: string = "ReviewConflictError";
}

export class ReviewPermissionError extends ReviewServiceError {
  override readonly name: string = "ReviewPermissionError";
}

function sameActor(left: ReviewActor, right: ReviewActor): boolean {
  return left.type === right.type && left.id === right.id;
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function isExpired(claim: ReviewClaimRecord, now: string): boolean {
  return claim.expiresAt !== null && Date.parse(claim.expiresAt) <= Date.parse(now);
}

function requireActor(actor: ReviewActor, expected: ReviewActor["type"], action: string): void {
  if (actor.type !== expected) {
    throw new ReviewPermissionError(`${action} requires a ${expected} actor.`);
  }
}

function requireTransitionTarget(
  action: ReviewWorkflowAction,
  currentStatus: ReviewWorkflow["status"],
): ReviewWorkflow["status"] {
  const target = getWorkflowTransitionTarget(action, currentStatus);
  if (!target) throw new ReviewConflictError(`${action} is not allowed from ${currentStatus}.`);
  return target;
}

function workflowFor(
  nextStatus: ReviewWorkflow["status"],
  updatedAt: string,
  actor: ReviewActor,
  request: ReviewTransitionRequest | { reason: string },
): ReviewWorkflow {
  switch (nextStatus) {
    case "draft":
    case "ready":
      return { status: nextStatus, updatedAt };
    case "acknowledged":
    case "in_progress":
      return { status: nextStatus, updatedAt, assignedTo: actor };
    case "needs_clarification":
    case "dismissed":
      if (!("reason" in request)) throw new ReviewServiceError(`${nextStatus} requires a reason.`);
      return { status: nextStatus, updatedAt, reason: request.reason };
    case "agent_resolved":
    case "human_verified":
      if (!("evidence" in request)) throw new ReviewServiceError(`${nextStatus} requires evidence.`);
      return { status: nextStatus, updatedAt, assignedTo: actor, evidence: request.evidence };
  }
}

export class ReviewService {
  private readonly store: ReviewStore;
  private readonly now: () => string;
  private readonly createEventId: () => ReviewEventId;
  private readonly claimDurationMs: number;

  constructor(options: ReviewServiceOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date().toISOString());
    this.createEventId = options.createEventId ?? (() => createReviewEventId());
    const claimDurationMs = options.claimDurationMs ?? 15 * 60 * 1_000;
    if (!Number.isSafeInteger(claimDurationMs) || claimDurationMs <= 0 || claimDurationMs > 24 * 60 * 60 * 1_000) {
      throw new ReviewServiceError("claimDurationMs must be an integer between 1 and 86400000.");
    }
    this.claimDurationMs = claimDurationMs;
  }

  createSession(input: ReviewSession): ReviewCreationOutcome<ReviewSession> {
    const session = reviewSessionSchema.parse(input);
    requireActor(session.createdBy, "human", "createSession");
    if (session.status !== "active" || session.closedAt !== null) {
      throw new ReviewConflictError("New review sessions must start active with closedAt set to null.");
    }
    return this.store.transaction(() => {
      this.store.createSession(session);
      const event: ReviewEvent = {
        schemaVersion: REVIEW_SCHEMA_VERSION,
        id: this.createEventId(),
        type: "session.created",
        sessionId: session.id,
        actor: session.createdBy,
        occurredAt: session.createdAt,
        metadata: { status: session.status },
      };
      this.store.appendEvent(event);
      return { record: session, event };
    });
  }

  createAnnotation(input: ReviewAnnotation): ReviewCreationOutcome<ReviewAnnotation> {
    const annotation = reviewAnnotationSchema.parse(input);
    requireActor(annotation.createdBy, "human", "createAnnotation");
    if (annotation.workflow.status !== "draft") {
      throw new ReviewConflictError("New review annotations must start in draft.");
    }
    return this.store.transaction(() => {
      const session = this.store.getSession(annotation.sessionId);
      if (!session) throw new ReviewNotFoundError(`Review session ${annotation.sessionId} was not found.`);
      if (session.status !== "active") {
        throw new ReviewConflictError(`Review session ${session.id} is not active.`);
      }
      this.store.createAnnotation(annotation);
      const event: ReviewEvent = {
        schemaVersion: REVIEW_SCHEMA_VERSION,
        id: this.createEventId(),
        type: "annotation.created",
        sessionId: annotation.sessionId,
        annotationId: annotation.id,
        actor: annotation.createdBy,
        occurredAt: annotation.createdAt,
        metadata: { targetType: annotation.target.type, workflowStatus: annotation.workflow.status },
      };
      this.store.appendEvent(event);
      return { record: annotation, event };
    });
  }

  appendMessage(input: ReviewThreadMessage): ReviewCreationOutcome<ReviewThreadMessage> {
    const message = reviewThreadMessageSchema.parse(input);
    return this.store.transaction(() => {
      const annotation = this.requireAnnotation(message.annotationId);
      if (annotation.sessionId !== message.sessionId) {
        throw new ReviewConflictError(`Review message ${message.id} does not belong to the annotation session.`);
      }
      this.store.appendMessage(message);
      const event: ReviewEvent = {
        schemaVersion: REVIEW_SCHEMA_VERSION,
        id: this.createEventId(),
        type: "annotation.message_added",
        sessionId: message.sessionId,
        annotationId: message.annotationId,
        actor: message.author,
        occurredAt: message.createdAt,
        metadata: { messageId: message.id, authorType: message.author.type },
      };
      this.store.appendEvent(event);
      return { record: message, event };
    });
  }

  transitionSession(
    sessionId: string,
    action: "close" | "resume",
    actorInput: ReviewActor,
    occurredAtInput?: string,
  ): ReviewSessionMutationOutcome {
    const validSessionId = reviewSessionIdSchema.parse(sessionId);
    const validAction = sessionActionSchema.parse(action);
    const actor = reviewActorSchema.parse(actorInput);
    requireActor(actor, "human", `session.${validAction}`);
    return this.store.transaction(() => {
      const session = this.store.getSession(validSessionId);
      if (!session) throw new ReviewNotFoundError(`Review session ${validSessionId} was not found.`);
      if (session.status === "archived") {
        throw new ReviewConflictError(`Archived review session ${validSessionId} cannot be ${validAction}d.`);
      }
      const targetStatus = validAction === "close" ? "closed" : "active";
      if (session.status === targetStatus) return { session, event: null, replayed: true };
      if (validAction === "close" && session.status !== "active") {
        throw new ReviewConflictError(`Review session ${validSessionId} cannot be closed from ${session.status}.`);
      }
      if (validAction === "resume" && session.status !== "closed") {
        throw new ReviewConflictError(`Review session ${validSessionId} cannot be resumed from ${session.status}.`);
      }
      const occurredAt = occurredAtInput === undefined
        ? this.now()
        : z.iso.datetime({ offset: true }).parse(occurredAtInput);
      const updated: ReviewSession = {
        ...session,
        status: targetStatus,
        updatedAt: occurredAt,
        closedAt: validAction === "close" ? occurredAt : null,
      };
      this.store.updateSession(updated);
      const event: ReviewEvent = {
        schemaVersion: REVIEW_SCHEMA_VERSION,
        id: this.createEventId(),
        type: validAction === "close" ? "session.closed" : "session.resumed",
        sessionId: updated.id,
        actor,
        occurredAt,
        metadata: { previousStatus: session.status, status: updated.status },
      };
      this.store.appendEvent(event);
      return { session: updated, event, replayed: false };
    });
  }

  archiveSession(
    sessionId: string,
    actorInput: ReviewActor,
    archivedAtInput?: string,
  ): ReviewSessionArchiveOutcome {
    const validSessionId = reviewSessionIdSchema.parse(sessionId);
    const actor = reviewActorSchema.parse(actorInput);
    requireActor(actor, "human", "archiveSession");
    return this.store.transaction(() => {
      const session = this.store.getSession(validSessionId);
      if (!session) throw new ReviewNotFoundError(`Review session ${validSessionId} was not found.`);
      if (session.status === "archived") return { session, event: null, replayed: true };
      const annotations = this.store.listAnnotations(validSessionId);
      if (annotations.length === 0) {
        throw new ReviewConflictError("A review session must contain at least one annotation before archival.");
      }
      const incomplete = annotations.filter((annotation) => !["human_verified", "dismissed"].includes(annotation.workflow.status));
      if (incomplete.length > 0) {
        throw new ReviewConflictError(
          `Review session ${validSessionId} still has ${incomplete.length} non-terminal annotation(s).`,
        );
      }
      const archivedAt = archivedAtInput === undefined
        ? this.now()
        : z.iso.datetime({ offset: true }).parse(archivedAtInput);
      const archived: ReviewSession = {
        ...session,
        status: "archived",
        updatedAt: archivedAt,
        closedAt: session.closedAt ?? archivedAt,
      };
      this.store.updateSession(archived);
      const event: ReviewEvent = {
        schemaVersion: REVIEW_SCHEMA_VERSION,
        id: this.createEventId(),
        type: "session.archived",
        sessionId: archived.id,
        actor,
        occurredAt: archivedAt,
        metadata: { annotationCount: String(annotations.length) },
      };
      this.store.appendEvent(event);
      return { session: archived, event, replayed: false };
    });
  }

  transitionAnnotation(
    annotationId: string,
    requestInput: ReviewTransitionRequest,
    idempotencyKeyInput: string,
  ): ReviewServiceOutcome {
    const annotationIdValue = reviewAnnotationIdSchema.parse(annotationId);
    const request = reviewTransitionRequestSchema.parse(requestInput);
    const idempotencyKey = idempotencyKeySchema.parse(idempotencyKeyInput);
    if (request.action === "acknowledge") {
      return this.claimAnnotation(annotationIdValue, request.actor, idempotencyKey);
    }

    const requestFingerprint = fingerprint({ annotationId: annotationIdValue, request });
    return this.store.transaction(() => {
      const replay = this.replay(idempotencyKey, requestFingerprint);
      if (replay) return replay;

      const annotation = this.requireAnnotation(annotationIdValue);
      const previousStatus = annotation.workflow.status;
      const now = this.now();
      requireActor(request.actor, getRequiredWorkflowActor(request.action), request.action);
      const nextStatus = requireTransitionTarget(request.action, previousStatus);
      let releaseClaim = false;

      switch (request.action) {
        case "mark_ready":
        case "verify_human":
          break;
        case "start":
          this.requireOwnedActiveClaim(annotation.id, request.actor, now);
          break;
        case "request_clarification":
          this.requireOwnedActiveClaim(annotation.id, request.actor, now);
          releaseClaim = true;
          break;
        case "dismiss":
        case "reopen":
          releaseClaim = true;
          break;
        case "mark_agent_resolved":
          this.requireOwnedActiveClaim(annotation.id, request.actor, now);
          releaseClaim = true;
          break;
      }

      const updatedAnnotation: ReviewAnnotation = {
        ...annotation,
        workflow: workflowFor(nextStatus, now, request.actor, request),
        updatedAt: now,
      };
      this.store.updateAnnotation(updatedAnnotation);
      if (releaseClaim) this.store.deleteClaim(annotation.id);

      return this.recordOutcome({
        annotation: updatedAnnotation,
        previousStatus,
        request,
        action: request.action,
        idempotencyKey,
        requestFingerprint,
        now,
        eventType: "annotation.workflow_changed",
      });
    });
  }

  claimAnnotation(
    annotationId: string,
    actorInput: ReviewActor,
    idempotencyKeyInput: string,
  ): ReviewClaimOutcome {
    const annotationIdValue = reviewAnnotationIdSchema.parse(annotationId);
    const actor = reviewActorSchema.parse(actorInput);
    requireActor(actor, getRequiredWorkflowActor("acknowledge"), "acknowledge");
    const idempotencyKey = idempotencyKeySchema.parse(idempotencyKeyInput);
    const requestFingerprint = fingerprint({ annotationId: annotationIdValue, action: "acknowledge", actor });

    return this.store.transaction(() => {
      const replay = this.replay(idempotencyKey, requestFingerprint);
      if (replay) return { ...replay, claim: this.store.getClaim(annotationIdValue) };

      const annotation = this.requireAnnotation(annotationIdValue);
      const previousStatus = annotation.workflow.status;
      const now = this.now();
      const nextStatus = requireTransitionTarget("acknowledge", previousStatus);
      const existingClaim = this.store.getClaim(annotation.id);
      const replacingExpiredClaim = existingClaim !== null && isExpired(existingClaim, now);

      if (previousStatus === "ready") {
        if (existingClaim && !replacingExpiredClaim) {
          throw new ReviewConflictError(`Review annotation ${annotation.id} is already claimed.`);
        }
      } else if (["acknowledged", "in_progress"].includes(previousStatus)) {
        if (!existingClaim || !replacingExpiredClaim) {
          throw new ReviewConflictError(`Review annotation ${annotation.id} requires an expired claim for takeover.`);
        }
      }

      const expiresAt = new Date(Date.parse(now) + this.claimDurationMs).toISOString();
      const claim: ReviewClaimRecord = {
        sessionId: annotation.sessionId,
        annotationId: annotation.id,
        actor,
        claimedAt: now,
        expiresAt,
      };
      if (!this.store.tryCreateClaim(claim)) {
        throw new ReviewConflictError(`Review annotation ${annotation.id} was claimed concurrently.`);
      }

      const updatedAnnotation: ReviewAnnotation = {
        ...annotation,
        workflow: workflowFor(nextStatus, now, actor, { action: "acknowledge", actor }),
        updatedAt: now,
      };
      this.store.updateAnnotation(updatedAnnotation);

      const outcome = this.recordOutcome({
        annotation: updatedAnnotation,
        previousStatus,
        request: { action: "acknowledge", actor },
        action: replacingExpiredClaim ? "claim_takeover" : "acknowledge",
        idempotencyKey,
        requestFingerprint,
        now,
        eventType: "annotation.claimed",
        extraMetadata: replacingExpiredClaim ? { replacedExpiredClaim: "true" } : {},
      });
      return { ...outcome, claim };
    });
  }

  releaseAnnotationClaim(
    annotationId: string,
    actorInput: ReviewActor,
    reasonInput: string,
    idempotencyKeyInput: string,
  ): ReviewServiceOutcome {
    const annotationIdValue = reviewAnnotationIdSchema.parse(annotationId);
    const request = releaseRequestSchema.parse({ actor: actorInput, reason: reasonInput });
    requireActor(request.actor, getRequiredWorkflowActor("release"), "release");
    const idempotencyKey = idempotencyKeySchema.parse(idempotencyKeyInput);
    const requestFingerprint = fingerprint({ annotationId: annotationIdValue, action: "release", ...request });

    return this.store.transaction(() => {
      const replay = this.replay(idempotencyKey, requestFingerprint);
      if (replay) return replay;
      const annotation = this.requireAnnotation(annotationIdValue);
      const nextStatus = requireTransitionTarget("release", annotation.workflow.status);
      const now = this.now();
      this.requireOwnedActiveClaim(annotation.id, request.actor, now);
      if (!this.store.deleteClaim(annotation.id)) {
        throw new ReviewConflictError(`Review annotation ${annotation.id} claim disappeared during release.`);
      }
      const updatedAnnotation: ReviewAnnotation = {
        ...annotation,
        workflow: workflowFor(nextStatus, now, request.actor, request),
        updatedAt: now,
      };
      this.store.updateAnnotation(updatedAnnotation);
      return this.recordOutcome({
        annotation: updatedAnnotation,
        previousStatus: annotation.workflow.status,
        request,
        action: "release",
        idempotencyKey,
        requestFingerprint,
        now,
        eventType: "annotation.released",
      });
    });
  }

  private requireAnnotation(annotationId: string): ReviewAnnotation {
    const annotation = this.store.getAnnotation(annotationId);
    if (!annotation) throw new ReviewNotFoundError(`Review annotation ${annotationId} was not found.`);
    return annotation;
  }

  private requireOwnedActiveClaim(annotationId: string, actor: ReviewActor, now: string): ReviewClaimRecord {
    const claim = this.store.getClaim(annotationId);
    if (!claim) throw new ReviewConflictError(`Review annotation ${annotationId} has no active claim.`);
    if (isExpired(claim, now)) throw new ReviewConflictError(`Review annotation ${annotationId} claim has expired.`);
    if (!sameActor(claim.actor, actor)) {
      throw new ReviewPermissionError(`Review annotation ${annotationId} is claimed by another actor.`);
    }
    return claim;
  }

  private replay(idempotencyKey: string, requestFingerprint: string): ReviewServiceOutcome | null {
    const transition = this.store.getTransitionByIdempotencyKey(idempotencyKey);
    if (!transition) return null;
    if (transition.requestFingerprint !== requestFingerprint) {
      throw new ReviewConflictError(`Idempotency key ${idempotencyKey} was already used for a different request.`);
    }
    if (!transition.eventId) {
      throw new ReviewServiceError(`Idempotent transition ${transition.sequence} has no linked audit event.`);
    }
    const annotation = this.requireAnnotation(transition.annotationId);
    const event = this.store.getEvent(transition.eventId);
    if (!event) throw new ReviewServiceError(`Audit event ${transition.eventId} was not found.`);
    return { annotation, transition, event, replayed: true };
  }

  private recordOutcome(input: {
    annotation: ReviewAnnotation;
    previousStatus: ReviewWorkflow["status"];
    request: ReviewTransitionRequest | { actor: ReviewActor; reason: string };
    action: string;
    idempotencyKey: string;
    requestFingerprint: string;
    now: string;
    eventType: ReviewEvent["type"];
    extraMetadata?: Record<string, string>;
  }): ReviewServiceOutcome {
    const eventId = this.createEventId();
    const transitionInput = reviewTransitionRecordSchema.parse({
      sessionId: input.annotation.sessionId,
      annotationId: input.annotation.id,
      previousStatus: input.previousStatus,
      nextStatus: input.annotation.workflow.status,
      actor: input.request.actor,
      ...("reason" in input.request ? { reason: input.request.reason } : {}),
      ...("evidence" in input.request ? { evidence: input.request.evidence } : {}),
      action: input.action,
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      eventId,
      createdAt: input.now,
    });
    const sequence = this.store.appendTransition(transitionInput);
    const transition: StoredReviewTransition = { sequence, ...transitionInput };
    const event: ReviewEvent = {
      schemaVersion: REVIEW_SCHEMA_VERSION,
      id: eventId,
      type: input.eventType,
      sessionId: input.annotation.sessionId,
      annotationId: input.annotation.id,
      actor: input.request.actor,
      occurredAt: input.now,
      metadata: {
        action: input.action,
        from: input.previousStatus,
        to: input.annotation.workflow.status,
        idempotencyKey: input.idempotencyKey,
        transitionSequence: String(sequence),
        ...input.extraMetadata,
      },
    };
    this.store.appendEvent(event);
    return { annotation: input.annotation, transition, event, replayed: false };
  }
}
