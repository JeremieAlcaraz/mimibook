import { z } from "zod";

import { canonicalSourceReferenceSchema } from "./canonical.js";
import { proposalIdSchema, reviewAnnotationIdSchema, reviewSessionIdSchema } from "./ids.js";
import {
  normalizedRegionSchema,
  reviewLayoutCategorySchema,
  reviewReliabilitySchema,
  reviewResolutionEvidenceSchema,
  reviewSelectionRectSchema,
} from "./schema.js";

const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
const nonEmptyText = (maximum: number) => z.string().trim().min(1).max(maximum);

export const createReviewSessionBodySchema = z.object({
  title: nonEmptyText(240),
  pageCount: z.number().int().positive().max(10_000),
}).strict();

export const reviewCurrentInputsQuerySchema = z.object({
  pageCount: z.coerce.number().int().positive().max(10_000),
}).strict();

export const reviewSessionActionBodySchema = z.object({
  action: z.enum(["close", "resume"]),
}).strict();

const textTargetBodySchema = z.object({
  type: z.literal("text"),
  quote: nonEmptyText(20_000),
  pages: z.array(z.number().int().positive().max(10_000)).min(1).max(20)
    .refine((pages) => new Set(pages).size === pages.length, "Pages must be unique."),
  selectionRects: z.array(reviewSelectionRectSchema).max(200),
  source: canonicalSourceReferenceSchema.nullable(),
}).strict();

const layoutTargetBodySchema = z.object({
  type: z.literal("layout"),
  page: z.number().int().positive().max(10_000),
  region: normalizedRegionSchema,
  category: reviewLayoutCategorySchema,
  nearbyText: z.string().trim().max(6_000),
  sourceCandidates: z.array(canonicalSourceReferenceSchema).max(12),
}).strict();

export const createReviewAnnotationBodySchema = z.object({
  sessionId: reviewSessionIdSchema,
  target: z.discriminatedUnion("type", [textTargetBodySchema, layoutTargetBodySchema]),
  comment: nonEmptyText(10_000),
  reliability: reviewReliabilitySchema,
}).strict();

export const createReviewMessageBodySchema = z.object({
  content: nonEmptyText(20_000),
  evidence: reviewResolutionEvidenceSchema.optional(),
}).strict();

export const reviewTransitionBodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("mark_ready"), idempotencyKey: idempotencyKeySchema }).strict(),
  z.object({ action: z.literal("acknowledge"), idempotencyKey: idempotencyKeySchema }).strict(),
  z.object({ action: z.literal("start"), idempotencyKey: idempotencyKeySchema }).strict(),
  z.object({
    action: z.literal("request_clarification"),
    reason: nonEmptyText(4_000),
    idempotencyKey: idempotencyKeySchema,
  }).strict(),
  z.object({ action: z.literal("dismiss"), reason: nonEmptyText(4_000), idempotencyKey: idempotencyKeySchema }).strict(),
  z.object({
    action: z.literal("mark_agent_resolved"),
    evidence: reviewResolutionEvidenceSchema,
    idempotencyKey: idempotencyKeySchema,
  }).strict(),
  z.object({
    action: z.literal("verify_human"),
    evidence: reviewResolutionEvidenceSchema,
    idempotencyKey: idempotencyKeySchema,
  }).strict(),
  z.object({ action: z.literal("reopen"), reason: nonEmptyText(4_000), idempotencyKey: idempotencyKeySchema }).strict(),
]);

export const releaseReviewClaimBodySchema = z.object({
  reason: nonEmptyText(4_000),
  idempotencyKey: idempotencyKeySchema,
}).strict();

export const reviewSessionParamsSchema = z.object({ sessionId: reviewSessionIdSchema }).strict();
export const reviewAnnotationParamsSchema = z.object({ annotationId: reviewAnnotationIdSchema }).strict();

export const createProposalBodySchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  title: nonEmptyText(240),
  pageCount: z.number().int().positive().max(10_000),
}).strict();

export const proposalParamsSchema = z.object({ proposalId: proposalIdSchema }).strict();

export const proposalArtifactParamsSchema = z.object({
  proposalId: proposalIdSchema,
  kind: z.enum(["pdf", "source-map"]),
}).strict();

export const proposalArtifactQuerySchema = z.object({
  revision: z.coerce.number().int().positive(),
  contentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  diffSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

const proposalHumanActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("regenerate"), expectedVersion: z.number().int().positive() }).strict(),
  z.object({
    action: z.literal("reject"),
    expectedVersion: z.number().int().positive(),
    reason: nonEmptyText(4_000),
  }).strict(),
]);

export const proposalActionBodySchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  request: proposalHumanActionSchema,
}).strict();

export const acceptProposalBodySchema = z.object({
  confirmation: z.literal("accept_exact_preview"),
  idempotencyKey: idempotencyKeySchema,
  expectedVersion: z.number().int().positive(),
  baseCommit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  revision: z.number().int().positive(),
  contentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  diffSha256: z.string().regex(/^[0-9a-f]{64}$/),
  pdfSha256: z.string().regex(/^[0-9a-f]{64}$/),
  sourceMapSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
