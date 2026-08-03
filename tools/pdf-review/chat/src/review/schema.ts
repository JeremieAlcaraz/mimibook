import { z } from "zod";

import {
  reviewAnnotationIdSchema,
  reviewAssetIdSchema,
  reviewEventIdSchema,
  reviewMessageIdSchema,
  reviewSessionIdSchema,
} from "./ids.js";

export const REVIEW_SCHEMA_VERSION = 1 as const;

const nonEmptyText = (maximum: number) => z.string().trim().min(1).max(maximum);
const timestampSchema = z.iso.datetime({ offset: true });
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "Expected a lowercase SHA-256 hash.");
const gitCommitSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "Expected a full Git commit hash.");
const repoRelativePathSchema = z.string()
  .min(1)
  .max(512)
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*\0).+$/, "Expected a repository-relative path without traversal.");

export const reviewActorSchema = z.object({
  type: z.enum(["human", "assistant", "agent", "system"]),
  id: nonEmptyText(120),
  displayName: z.string().trim().min(1).max(160).optional(),
}).strict();

export const reviewReliabilitySchema = z.object({
  status: z.enum(["reliable", "verify", "unsupported"]),
  score: z.number().min(0).max(1).nullable(),
  warnings: z.array(nonEmptyText(500)).max(20),
}).strict();

export const reviewTestEvidenceSchema = z.object({
  command: nonEmptyText(500),
  status: z.enum(["passed", "failed", "skipped"]),
  summary: z.string().trim().max(2_000).optional(),
}).strict();

export const reviewBuildEvidenceSchema = z.object({
  status: z.enum(["passed", "failed", "not_run"]),
  command: z.string().trim().min(1).max(500).optional(),
  artifact: repoRelativePathSchema.optional(),
  summary: z.string().trim().max(2_000).optional(),
}).strict();

export const reviewVisualAssetSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  id: reviewAssetIdSchema,
  sessionId: reviewSessionIdSchema,
  annotationId: reviewAnnotationIdSchema,
  kind: z.enum(["selection_crop", "layout_crop"]),
  pageNumber: z.number().int().positive().max(10_000),
  mediaType: z.literal("image/webp"),
  width: z.number().int().positive().max(900),
  height: z.number().int().positive().max(1_200),
  byteSize: z.number().int().positive().max(200_000),
  sha256: sha256Schema,
  createdAt: timestampSchema,
}).strict();

export const reviewResolutionEvidenceSchema = z.object({
  summary: nonEmptyText(4_000),
  changedFiles: z.array(repoRelativePathSchema).max(100),
  tests: z.array(reviewTestEvidenceSchema).max(100),
  build: reviewBuildEvidenceSchema,
  commit: gitCommitSchema.optional(),
  pullRequestUrl: z.string().url().regex(/^https:\/\//).max(1_000).optional(),
}).strict();

export const reviewWorkflowStatusSchema = z.enum([
  "draft",
  "ready",
  "acknowledged",
  "in_progress",
  "needs_clarification",
  "dismissed",
  "agent_resolved",
  "human_verified",
]);

const workflowBase = {
  updatedAt: timestampSchema,
  assignedTo: reviewActorSchema.optional(),
};

export const reviewWorkflowSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("draft"), ...workflowBase }).strict(),
  z.object({ status: z.literal("ready"), ...workflowBase }).strict(),
  z.object({ status: z.literal("acknowledged"), ...workflowBase, assignedTo: reviewActorSchema }).strict(),
  z.object({ status: z.literal("in_progress"), ...workflowBase, assignedTo: reviewActorSchema }).strict(),
  z.object({ status: z.literal("needs_clarification"), ...workflowBase, reason: nonEmptyText(4_000) }).strict(),
  z.object({ status: z.literal("dismissed"), ...workflowBase, reason: nonEmptyText(4_000) }).strict(),
  z.object({ status: z.literal("agent_resolved"), ...workflowBase, evidence: reviewResolutionEvidenceSchema }).strict(),
  z.object({ status: z.literal("human_verified"), ...workflowBase, evidence: reviewResolutionEvidenceSchema }).strict(),
]);

export const normalizedRegionSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).strict().superRefine((region, context) => {
  if (region.x + region.width > 1) {
    context.addIssue({ code: "custom", path: ["width"], message: "Region extends beyond the page width." });
  }
  if (region.y + region.height > 1) {
    context.addIssue({ code: "custom", path: ["height"], message: "Region extends beyond the page height." });
  }
});

export const reviewSelectionRectSchema = z.object({
  page: z.number().int().positive().max(10_000),
  region: normalizedRegionSchema,
}).strict();

export const reviewSourceCandidateSchema = z.object({
  file: repoRelativePathSchema,
  lineStart: z.number().int().positive(),
  lineEnd: z.number().int().positive(),
  score: z.number().min(0).max(1),
  matchType: z.enum(["single_block", "multi_block", "generated_toc_heading", "assisted"]),
  blockIds: z.array(z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/)).max(24),
}).strict().superRefine((source, context) => {
  if (source.lineEnd < source.lineStart) {
    context.addIssue({ code: "custom", path: ["lineEnd"], message: "lineEnd must be greater than or equal to lineStart." });
  }
});

export const reviewTextTargetSchema = z.object({
  type: z.literal("text"),
  quote: nonEmptyText(20_000),
  pages: z.array(z.number().int().positive().max(10_000)).min(1).max(20)
    .refine((pages) => new Set(pages).size === pages.length, "Pages must be unique."),
  selectionRects: z.array(reviewSelectionRectSchema).max(200),
  source: reviewSourceCandidateSchema.nullable(),
}).strict();

export const reviewLayoutCategorySchema = z.enum([
  "image",
  "spacing",
  "page-break",
  "widow-orphan",
  "header-footer",
  "table",
  "alignment",
  "visual-hierarchy",
  "unknown-layout",
]);

export const reviewLayoutTargetSchema = z.object({
  type: z.literal("layout"),
  page: z.number().int().positive().max(10_000),
  region: normalizedRegionSchema,
  category: reviewLayoutCategorySchema,
  nearbyText: z.string().trim().max(6_000),
  sourceCandidates: z.array(reviewSourceCandidateSchema).max(12),
}).strict();

export const reviewAnnotationTargetSchema = z.discriminatedUnion("type", [
  reviewTextTargetSchema,
  reviewLayoutTargetSchema,
]);

export const reviewAnnotationSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  id: reviewAnnotationIdSchema,
  sessionId: reviewSessionIdSchema,
  target: reviewAnnotationTargetSchema,
  comment: nonEmptyText(10_000),
  reliability: reviewReliabilitySchema,
  workflow: reviewWorkflowSchema,
  createdBy: reviewActorSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
}).strict();

export const reviewSessionSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  id: reviewSessionIdSchema,
  title: nonEmptyText(240),
  status: z.enum(["active", "closed", "archived"]),
  pdf: z.object({
    path: repoRelativePathSchema,
    sha256: sha256Schema,
    pageCount: z.number().int().positive().max(10_000),
    byteSize: z.number().int().positive().max(2_000_000_000),
  }).strict(),
  source: z.object({
    gitCommit: gitCommitSchema,
    sourceMapVersion: z.number().int().positive(),
    sourceMapSha256: sha256Schema,
  }).strict(),
  createdBy: reviewActorSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  closedAt: timestampSchema.nullable(),
}).strict();

export const reviewThreadMessageSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  id: reviewMessageIdSchema,
  sessionId: reviewSessionIdSchema,
  annotationId: reviewAnnotationIdSchema,
  author: reviewActorSchema,
  content: nonEmptyText(20_000),
  evidence: reviewResolutionEvidenceSchema.optional(),
  createdAt: timestampSchema,
}).strict();

export const reviewEventTypeSchema = z.enum([
  "session.created",
  "session.closed",
  "session.resumed",
  "session.archived",
  "annotation.created",
  "annotation.updated",
  "annotation.workflow_changed",
  "annotation.message_added",
  "annotation.claimed",
  "annotation.released",
]);

export const reviewEventSchema = z.object({
  schemaVersion: z.literal(REVIEW_SCHEMA_VERSION),
  id: reviewEventIdSchema,
  type: reviewEventTypeSchema,
  sessionId: reviewSessionIdSchema,
  annotationId: reviewAnnotationIdSchema.optional(),
  actor: reviewActorSchema,
  occurredAt: timestampSchema,
  metadata: z.record(z.string().max(120), z.string().max(4_000))
    .refine((metadata) => Object.keys(metadata).length <= 50, "Event metadata is limited to 50 entries."),
}).strict();

export const reviewTransitionRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("mark_ready"), actor: reviewActorSchema }).strict(),
  z.object({ action: z.literal("acknowledge"), actor: reviewActorSchema }).strict(),
  z.object({ action: z.literal("start"), actor: reviewActorSchema }).strict(),
  z.object({ action: z.literal("request_clarification"), actor: reviewActorSchema, reason: nonEmptyText(4_000) }).strict(),
  z.object({ action: z.literal("dismiss"), actor: reviewActorSchema, reason: nonEmptyText(4_000) }).strict(),
  z.object({ action: z.literal("mark_agent_resolved"), actor: reviewActorSchema, evidence: reviewResolutionEvidenceSchema }).strict(),
  z.object({ action: z.literal("verify_human"), actor: reviewActorSchema, evidence: reviewResolutionEvidenceSchema }).strict(),
  z.object({ action: z.literal("reopen"), actor: reviewActorSchema, reason: nonEmptyText(4_000) }).strict(),
]);

export type ReviewActor = z.infer<typeof reviewActorSchema>;
export type ReviewReliability = z.infer<typeof reviewReliabilitySchema>;
export type ReviewWorkflow = z.infer<typeof reviewWorkflowSchema>;
export type ReviewVisualAsset = z.infer<typeof reviewVisualAssetSchema>;
export type ReviewResolutionEvidence = z.infer<typeof reviewResolutionEvidenceSchema>;
export type ReviewAnnotationTarget = z.infer<typeof reviewAnnotationTargetSchema>;
export type ReviewAnnotation = z.infer<typeof reviewAnnotationSchema>;
export type ReviewSession = z.infer<typeof reviewSessionSchema>;
export type ReviewThreadMessage = z.infer<typeof reviewThreadMessageSchema>;
export type ReviewEvent = z.infer<typeof reviewEventSchema>;
export type ReviewTransitionRequest = z.infer<typeof reviewTransitionRequestSchema>;
