import { bodyLimit } from "hono/body-limit";
import { Hono } from "hono";
import { z } from "zod";

import { ProposalPublicationCoordinator } from "../proposals/publication.js";
import { ProposalPreviewError, ProposalPreviewService } from "../proposals/preview.js";
import { ProposalWorkspaceError } from "../proposals/workspace.js";
import {
  ProposalConflictError,
  ProposalNotFoundError,
  ProposalPermissionError,
  ProposalService,
  ProposalServiceError,
} from "../proposals/service.js";
import {
  ReviewCanonicalReferenceError,
  ReviewCanonicalUnavailableError,
  type ReviewCanonicalProvider,
} from "./canonical.js";
import {
  createProposalId,
  createReviewAnnotationId,
  createReviewMessageId,
  createReviewSessionId,
  type ProposalId,
  type ReviewAnnotationId,
  type ReviewMessageId,
  type ReviewSessionId,
} from "./ids.js";
import {
  acceptProposalBodySchema,
  createProposalBodySchema,
  createReviewAnnotationBodySchema,
  createReviewMessageBodySchema,
  createReviewSessionBodySchema,
  proposalActionBodySchema,
  proposalArtifactParamsSchema,
  proposalArtifactQuerySchema,
  proposalParamsSchema,
  releaseReviewClaimBodySchema,
  reviewAnnotationParamsSchema,
  reviewCurrentInputsQuerySchema,
  reviewSessionActionBodySchema,
  reviewSessionParamsSchema,
  reviewTransitionBodySchema,
} from "./http-schema.js";
import {
  REVIEW_SCHEMA_VERSION,
  reviewActorSchema,
  reviewTransitionRequestSchema,
  type ReviewActor,
  type ReviewAnnotationTarget,
} from "./schema.js";
import {
  ReviewConflictError,
  ReviewNotFoundError,
  ReviewPermissionError,
  ReviewService,
  ReviewServiceError,
} from "./service.js";
import { ReviewStore, ReviewStoreCorruptionError, ReviewStoreError } from "./sqlite-store.js";

const MAX_REVIEW_BODY_BYTES = 256 * 1024;

export interface ReviewHttpOptions {
  store: ReviewStore;
  service: ReviewService;
  canonical: ReviewCanonicalProvider;
  actor: ReviewActor;
  now?: () => string;
  createSessionId?: () => ReviewSessionId;
  createAnnotationId?: () => ReviewAnnotationId;
  createMessageId?: () => ReviewMessageId;
  proposalService?: ProposalService;
  proposalPreviewService?: ProposalPreviewService;
  proposalPublicationCoordinator?: ProposalPublicationCoordinator;
  proposalBookId?: string;
  createProposalId?: () => ProposalId;
}

function errorPayload(code: string, message: string, details?: unknown): object {
  return {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
  };
}

async function readJson(context: { req: { header(name: string): string | undefined; json(): Promise<unknown> } }): Promise<unknown> {
  const contentType = context.req.header("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    throw new ReviewHttpMediaTypeError("Review API requests require application/json.");
  }
  return context.req.json();
}

class ReviewHttpMediaTypeError extends Error {
  override readonly name: string = "ReviewHttpMediaTypeError";
}

function sqliteCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code ?? "")
    : "";
}

function mapError(error: Error): Response {
  if (error instanceof z.ZodError) {
    return Response.json(errorPayload("validation_error", "The review request is invalid.", error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }))), { status: 400 });
  }
  if (error instanceof SyntaxError) {
    return Response.json(errorPayload("invalid_json", "The review request body is not valid JSON."), { status: 400 });
  }
  if (error instanceof ReviewHttpMediaTypeError) {
    return Response.json(errorPayload("unsupported_media_type", error.message), { status: 415 });
  }
  if (error instanceof ReviewPermissionError || error instanceof ProposalPermissionError) {
    return Response.json(errorPayload("permission_denied", error.message), { status: 403 });
  }
  if (error instanceof ReviewNotFoundError || error instanceof ProposalNotFoundError) {
    return Response.json(errorPayload("not_found", error.message), { status: 404 });
  }
  if (error instanceof ReviewConflictError || error instanceof ProposalConflictError) {
    return Response.json(errorPayload("transition_conflict", error.message), { status: 409 });
  }
  if (error instanceof ReviewCanonicalReferenceError) {
    return Response.json(errorPayload("invalid_source_reference", error.message), { status: 400 });
  }
  if (error instanceof ReviewCanonicalUnavailableError) {
    return Response.json(errorPayload("canonical_inputs_unavailable", "Canonical PDF review inputs are unavailable."), { status: 503 });
  }
  if (error instanceof ProposalPreviewError) {
    const status = error.code === "artifact_missing"
      ? 404
      : error.code === "artifact_too_large"
        ? 413
        : error.code === "artifact_forbidden"
          ? 403
          : 409;
    return Response.json(errorPayload(error.code, error.message), { status });
  }
  if (error instanceof ProposalWorkspaceError) {
    const status = ["diff_too_large"].includes(error.code)
      ? 413
      : ["controller_timeout", "controller_unavailable", "git_failed", "commit_failed"].includes(error.code)
        ? 503
        : 409;
    const message = error.code === "diff_too_large"
      ? "The proposal diff exceeds its size limit."
      : error.code === "binary_diff"
        ? "Binary proposal changes cannot be previewed."
        : status === 503
          ? "The proposal workspace is temporarily unavailable; the operation remains safe to retry."
          : "The proposal workspace evidence is not available for this revision.";
    return Response.json(errorPayload(error.code, message), { status });
  }
  if (["SQLITE_BUSY", "SQLITE_LOCKED"].some((code) => sqliteCode(error).includes(code))) {
    return Response.json(errorPayload("review_store_busy", "The review store is temporarily busy."), { status: 503 });
  }
  if (error instanceof ReviewStoreCorruptionError) {
    return Response.json(errorPayload("review_store_corrupt", "The review store failed integrity validation."), { status: 500 });
  }
  if (error instanceof ReviewStoreError || error instanceof ReviewServiceError || error instanceof ProposalServiceError) {
    return Response.json(errorPayload("review_operation_failed", error.message), { status: 500 });
  }
  return Response.json(errorPayload("internal_error", "The review operation failed unexpectedly."), { status: 500 });
}

export function createUnavailableReviewHttpApi(): Hono {
  const api = new Hono();
  api.all("*", (context) => context.json(
    errorPayload("review_unavailable", "The Review Core API is temporarily unavailable."),
    503,
  ));
  return api;
}

export function createReviewHttpApi(options: ReviewHttpOptions): Hono {
  const api = new Hono();
  const actor = reviewActorSchema.parse(options.actor);
  const now = options.now ?? (() => new Date().toISOString());
  const nextSessionId = options.createSessionId ?? (() => createReviewSessionId());
  const nextAnnotationId = options.createAnnotationId ?? (() => createReviewAnnotationId());
  const nextMessageId = options.createMessageId ?? (() => createReviewMessageId());
  const nextProposalId = options.createProposalId ?? (() => createProposalId());

  api.use("*", bodyLimit({
    maxSize: MAX_REVIEW_BODY_BYTES,
    onError: (context) => context.json(
      errorPayload("body_too_large", `Review API request bodies are limited to ${MAX_REVIEW_BODY_BYTES} bytes.`),
      413,
    ),
  }));

  api.onError((error) => mapError(error));

  api.get("/capabilities", (context) => context.json({
    data: {
      schemaVersion: REVIEW_SCHEMA_VERSION,
      actor: { type: actor.type, id: actor.id },
      maxBodyBytes: MAX_REVIEW_BODY_BYTES,
    },
  }));

  api.get("/inputs", async (context) => {
    const { pageCount } = reviewCurrentInputsQuerySchema.parse(context.req.query());
    return context.json({ data: await options.canonical.sessionAnchors(pageCount) });
  });

  api.post("/sessions", async (context) => {
    const body = createReviewSessionBodySchema.parse(await readJson(context));
    const createdAt = now();
    const anchors = await options.canonical.sessionAnchors(body.pageCount);
    const outcome = options.service.createSession({
      schemaVersion: REVIEW_SCHEMA_VERSION,
      id: nextSessionId(),
      title: body.title,
      status: "active",
      pdf: anchors.pdf,
      source: anchors.source,
      createdBy: actor,
      createdAt,
      updatedAt: createdAt,
      closedAt: null,
    });
    return context.json({ data: outcome }, 201);
  });

  if (options.proposalService) {
    api.post("/proposals", async (context) => {
      const body = createProposalBodySchema.parse(await readJson(context));
      if (!options.proposalBookId) {
        throw new ProposalServiceError("Proposal creation requires an active server-owned book context.");
      }
      const anchors = await options.canonical.sessionAnchors(body.pageCount);
      const createdAt = now();
      const outcome = options.proposalService!.createProposal({
        id: nextProposalId(),
        idempotencyKey: body.idempotencyKey,
        title: body.title,
        bookId: options.proposalBookId,
        baseCommit: anchors.source.gitCommit,
        createdBy: actor,
        createdAt,
      });
      return context.json({ data: outcome }, outcome.replayed ? 200 : 201);
    });

    api.get("/proposals", (context) => context.json({
      data: options.store.listProposals(options.proposalBookId),
    }));

    api.get("/proposals/:proposalId", (context) => {
      const { proposalId } = proposalParamsSchema.parse(context.req.param());
      const proposal = options.store.getProposal(proposalId);
      if (!proposal || (options.proposalBookId && proposal.bookId !== options.proposalBookId)) {
        throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
      }
      return context.json({ data: proposal });
    });

    if (options.proposalPreviewService && options.proposalBookId) {
      api.get("/proposals/:proposalId/preview", async (context) => {
        const { proposalId } = proposalParamsSchema.parse(context.req.param());
        const preview = await options.proposalPreviewService!.getPreview(proposalId, options.proposalBookId!);
        context.header("cache-control", "private, no-store");
        return context.json({ data: preview });
      });

      api.get("/proposals/:proposalId/artifacts/:kind", async (context) => {
        const { proposalId, kind } = proposalArtifactParamsSchema.parse(context.req.param());
        const query = proposalArtifactQuerySchema.parse(context.req.query());
        const artifact = await options.proposalPreviewService!.readArtifact(
          proposalId,
          options.proposalBookId!,
          kind,
          query,
        );
        return new Response(Uint8Array.from(artifact.bytes).buffer, {
          headers: {
            "cache-control": "private, no-store",
            "content-type": artifact.contentType,
            "x-content-type-options": "nosniff",
            "x-mimibook-sha256": artifact.sha256,
          },
        });
      });
    }

    api.get("/proposals/:proposalId/transitions", (context) => {
      const { proposalId } = proposalParamsSchema.parse(context.req.param());
      const proposal = options.store.getProposal(proposalId);
      if (!proposal || (options.proposalBookId && proposal.bookId !== options.proposalBookId)) {
        throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
      }
      return context.json({ data: options.store.listProposalTransitions(proposalId) });
    });

    if (options.proposalPublicationCoordinator) {
      api.post("/proposals/:proposalId/accept", async (context) => {
        const { proposalId } = proposalParamsSchema.parse(context.req.param());
        const proposal = options.store.getProposal(proposalId);
        if (!proposal || (options.proposalBookId && proposal.bookId !== options.proposalBookId)) {
          throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
        }
        const body = acceptProposalBodySchema.parse(await readJson(context));
        return context.json({
          data: await options.proposalPublicationCoordinator!.acceptAndPublish({
            proposalId,
            expectedVersion: body.expectedVersion,
            baseCommit: body.baseCommit,
            revision: body.revision,
            contentDigest: body.contentDigest,
            diffSha256: body.diffSha256,
            pdfSha256: body.pdfSha256,
            sourceMapSha256: body.sourceMapSha256,
            idempotencyKey: body.idempotencyKey,
          }, actor),
        });
      });
    }

    api.post("/proposals/:proposalId/actions", async (context) => {
      const { proposalId } = proposalParamsSchema.parse(context.req.param());
      const proposal = options.store.getProposal(proposalId);
      if (!proposal || (options.proposalBookId && proposal.bookId !== options.proposalBookId)) {
        throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
      }
      const body = proposalActionBodySchema.parse(await readJson(context));
      return context.json({
        data: options.proposalService!.transitionProposal(proposalId, body.request, actor, body.idempotencyKey),
      });
    });
  }

  api.get("/sessions", (context) => context.json({ data: options.store.listSessions() }));

  api.get("/sessions/:sessionId", (context) => {
    const { sessionId } = reviewSessionParamsSchema.parse(context.req.param());
    const session = options.store.getSession(sessionId);
    if (!session) throw new ReviewNotFoundError(`Review session ${sessionId} was not found.`);
    return context.json({ data: session });
  });

  api.post("/sessions/:sessionId/actions", async (context) => {
    const { sessionId } = reviewSessionParamsSchema.parse(context.req.param());
    const { action } = reviewSessionActionBodySchema.parse(await readJson(context));
    return context.json({ data: options.service.transitionSession(sessionId, action, actor, now()) });
  });

  api.get("/sessions/:sessionId/annotations", (context) => {
    const { sessionId } = reviewSessionParamsSchema.parse(context.req.param());
    if (!options.store.getSession(sessionId)) {
      throw new ReviewNotFoundError(`Review session ${sessionId} was not found.`);
    }
    return context.json({ data: options.store.listAnnotations(sessionId) });
  });

  api.get("/sessions/:sessionId/events", (context) => {
    const { sessionId } = reviewSessionParamsSchema.parse(context.req.param());
    if (!options.store.getSession(sessionId)) {
      throw new ReviewNotFoundError(`Review session ${sessionId} was not found.`);
    }
    return context.json({ data: options.store.listEvents(sessionId) });
  });

  api.post("/annotations", async (context) => {
    const body = createReviewAnnotationBodySchema.parse(await readJson(context));
    let target: ReviewAnnotationTarget;
    if (body.target.type === "text") {
      target = {
        ...body.target,
        source: body.target.source === null
          ? null
          : await options.canonical.sourceCandidate(body.target.source),
      };
    } else {
      target = {
        ...body.target,
        sourceCandidates: await Promise.all(
          body.target.sourceCandidates.map((reference) => options.canonical.sourceCandidate(reference)),
        ),
      };
    }
    const createdAt = now();
    const outcome = options.service.createAnnotation({
      schemaVersion: REVIEW_SCHEMA_VERSION,
      id: nextAnnotationId(),
      sessionId: body.sessionId,
      target,
      comment: body.comment,
      reliability: body.reliability,
      workflow: { status: "draft", updatedAt: createdAt },
      createdBy: actor,
      createdAt,
      updatedAt: createdAt,
    });
    return context.json({ data: outcome }, 201);
  });

  api.get("/annotations/:annotationId", (context) => {
    const { annotationId } = reviewAnnotationParamsSchema.parse(context.req.param());
    const annotation = options.store.getAnnotation(annotationId);
    if (!annotation) throw new ReviewNotFoundError(`Review annotation ${annotationId} was not found.`);
    return context.json({ data: annotation });
  });

  api.post("/annotations/:annotationId/messages", async (context) => {
    const { annotationId } = reviewAnnotationParamsSchema.parse(context.req.param());
    const annotation = options.store.getAnnotation(annotationId);
    if (!annotation) throw new ReviewNotFoundError(`Review annotation ${annotationId} was not found.`);
    const body = createReviewMessageBodySchema.parse(await readJson(context));
    const outcome = options.service.appendMessage({
      schemaVersion: REVIEW_SCHEMA_VERSION,
      id: nextMessageId(),
      sessionId: annotation.sessionId,
      annotationId,
      author: actor,
      content: body.content,
      ...(body.evidence === undefined ? {} : { evidence: body.evidence }),
      createdAt: now(),
    });
    return context.json({ data: outcome }, 201);
  });

  api.get("/annotations/:annotationId/messages", (context) => {
    const { annotationId } = reviewAnnotationParamsSchema.parse(context.req.param());
    if (!options.store.getAnnotation(annotationId)) {
      throw new ReviewNotFoundError(`Review annotation ${annotationId} was not found.`);
    }
    return context.json({ data: options.store.listMessages(annotationId) });
  });

  api.post("/annotations/:annotationId/transitions", async (context) => {
    const { annotationId } = reviewAnnotationParamsSchema.parse(context.req.param());
    const body = reviewTransitionBodySchema.parse(await readJson(context));
    const { idempotencyKey, ...requestBody } = body;
    const request = reviewTransitionRequestSchema.parse({ ...requestBody, actor });
    return context.json({
      data: options.service.transitionAnnotation(annotationId, request, idempotencyKey),
    });
  });

  api.post("/annotations/:annotationId/release", async (context) => {
    const { annotationId } = reviewAnnotationParamsSchema.parse(context.req.param());
    const body = releaseReviewClaimBodySchema.parse(await readJson(context));
    return context.json({
      data: options.service.releaseAnnotationClaim(annotationId, actor, body.reason, body.idempotencyKey),
    });
  });

  api.get("/annotations/:annotationId/claim", (context) => {
    const { annotationId } = reviewAnnotationParamsSchema.parse(context.req.param());
    if (!options.store.getAnnotation(annotationId)) {
      throw new ReviewNotFoundError(`Review annotation ${annotationId} was not found.`);
    }
    return context.json({ data: options.store.getClaim(annotationId) });
  });

  return api;
}
