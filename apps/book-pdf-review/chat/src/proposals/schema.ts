import { z } from "zod";

import { reviewActorSchema, type ReviewActor } from "../review/schema.js";
import { proposalIdSchema, type ProposalId } from "../review/ids.js";

export const PROPOSAL_SCHEMA_VERSION = 1 as const;

const timestampSchema = z.iso.datetime({ offset: true });
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "Expected a lowercase SHA-256 hash.");
const gitCommitSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "Expected a full Git commit hash.");
const nonEmptyText = (maximum: number) => z.string().trim().min(1).max(maximum);
const repoRelativePathSchema = z.string()
  .min(1)
  .max(512)
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*\0).+$/, "Expected a repository-relative path without traversal.");
const bookIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
const httpsUrlSchema = z.string().url().regex(/^https:\/\//).max(1_000);
const branchSchema = z.string().regex(/^copilot\/[a-z0-9][a-z0-9._\/-]{0,180}$/, "Expected a copilot/* branch.")
  .refine((branch) => !branch.includes("..") && !branch.endsWith("/") && !branch.includes("//"), "Invalid Git branch shape.");

export const proposalStatusSchema = z.enum([
  "draft",
  "editing",
  "rebuilding",
  "preview_ready",
  "approved",
  "rejected",
  "conflict",
  "failed",
  "published",
]);

export const proposalPreviewSchema = z.object({
  revision: z.number().int().positive(),
  contentDigest: sha256Schema,
  diffSha256: sha256Schema,
  changedFiles: z.array(repoRelativePathSchema).min(1).max(100),
  pdf: z.object({
    artifact: repoRelativePathSchema,
    sha256: sha256Schema,
  }).strict(),
  /** Optional only for backward compatibility with previews persisted before #196. */
  sourceMap: z.object({
    artifact: repoRelativePathSchema,
    sha256: sha256Schema,
  }).strict().optional(),
  completedAt: timestampSchema,
}).strict();

export const proposalApprovalSchema = z.object({
  revision: z.number().int().positive(),
  contentDigest: sha256Schema,
  previewDiffSha256: sha256Schema,
  /** Optional only for approvals persisted before the #197 publication boundary. */
  baseCommit: gitCommitSchema.optional(),
  pdfSha256: sha256Schema.optional(),
  sourceMapSha256: sha256Schema.optional(),
  acceptanceKey: idempotencyKeySchema.optional(),
  approvedBy: reviewActorSchema,
  approvedAt: timestampSchema,
}).strict();

export const proposalPublicationSchema = z.object({
  commit: gitCommitSchema,
  branch: branchSchema,
  pullRequestUrl: httpsUrlSchema.optional(),
  commitUrl: httpsUrlSchema.optional(),
  branchUrl: httpsUrlSchema.optional(),
  publishedAt: timestampSchema,
}).strict();

export const proposalProblemSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/),
  message: nonEmptyText(4_000),
}).strict();

export const proposalSchema = z.object({
  schemaVersion: z.literal(PROPOSAL_SCHEMA_VERSION),
  id: proposalIdSchema,
  title: nonEmptyText(240),
  bookId: bookIdSchema,
  baseCommit: gitCommitSchema,
  branch: branchSchema,
  status: proposalStatusSchema,
  /** Optimistic-concurrency version; increments on every accepted action. */
  version: z.number().int().positive(),
  /** Content revision; increments only when workspace content changes. */
  revision: z.number().int().nonnegative(),
  contentDigest: sha256Schema.nullable(),
  changedFiles: z.array(repoRelativePathSchema).max(100),
  preview: proposalPreviewSchema.nullable(),
  approval: proposalApprovalSchema.nullable(),
  publication: proposalPublicationSchema.nullable(),
  problem: proposalProblemSchema.nullable(),
  rejectionReason: z.string().trim().min(1).max(4_000).nullable(),
  createdBy: reviewActorSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
}).strict().superRefine((proposal, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
  if (proposal.revision === 0 && (proposal.contentDigest !== null || proposal.changedFiles.length > 0)) {
    issue("revision", "Revision zero cannot contain workspace changes.");
  }
  if (proposal.revision > 0 && (!proposal.contentDigest || proposal.changedFiles.length === 0)) {
    issue("contentDigest", "A positive revision requires a content digest and changed files.");
  }
  if (proposal.preview && (proposal.preview.revision !== proposal.revision || proposal.preview.contentDigest !== proposal.contentDigest)) {
    issue("preview", "Preview evidence must match the current content revision and digest.");
  }
  if (["preview_ready", "approved", "published"].includes(proposal.status) && !proposal.preview) {
    issue("preview", `${proposal.status} requires current preview evidence.`);
  }
  if (proposal.approval && (
    proposal.approval.revision !== proposal.revision
    || proposal.approval.contentDigest !== proposal.contentDigest
    || proposal.approval.previewDiffSha256 !== proposal.preview?.diffSha256
  )) {
    issue("approval", "Approval evidence must match the current revision and preview.");
  }
  if (proposal.approval?.baseCommit && proposal.approval.baseCommit !== proposal.baseCommit) {
    issue("approval", "Approval base commit must match the proposal base commit.");
  }
  if (proposal.approval?.pdfSha256 && proposal.approval.pdfSha256 !== proposal.preview?.pdf.sha256) {
    issue("approval", "Approval PDF digest must match the current preview.");
  }
  if (proposal.approval?.sourceMapSha256 && proposal.approval.sourceMapSha256 !== proposal.preview?.sourceMap?.sha256) {
    issue("approval", "Approval source-map digest must match the current preview.");
  }
  if (["approved", "published"].includes(proposal.status) && !proposal.approval) {
    issue("approval", `${proposal.status} requires approval evidence.`);
  }
  if (proposal.status === "published" && !proposal.publication) issue("publication", "Published proposals require publication evidence.");
  if (proposal.publication && proposal.publication.branch !== proposal.branch) issue("publication", "Publication branch must match the proposal branch.");
  if (["failed", "conflict"].includes(proposal.status) && !proposal.problem) issue("problem", `${proposal.status} requires problem details.`);
  if (proposal.status === "rejected" && !proposal.rejectionReason) issue("rejectionReason", "Rejected proposals require a reason.");
});

export const proposalActionNameSchema = z.enum([
  "start_editing",
  "record_revision",
  "start_rebuild",
  "record_preview",
  "regenerate",
  "reject",
  "approve",
  "mark_failed",
  "mark_conflict",
  "publish",
]);

export const proposalActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start_editing"), expectedVersion: z.number().int().positive() }).strict(),
  z.object({
    action: z.literal("record_revision"),
    expectedVersion: z.number().int().positive(),
    contentDigest: sha256Schema,
    changedFiles: z.array(repoRelativePathSchema).min(1).max(100),
  }).strict(),
  z.object({ action: z.literal("start_rebuild"), expectedVersion: z.number().int().positive() }).strict(),
  z.object({
    action: z.literal("record_preview"),
    expectedVersion: z.number().int().positive(),
    revision: z.number().int().positive(),
    contentDigest: sha256Schema,
    diffSha256: sha256Schema,
    changedFiles: z.array(repoRelativePathSchema).min(1).max(100),
    pdf: z.object({ artifact: repoRelativePathSchema, sha256: sha256Schema }).strict(),
    sourceMap: z.object({ artifact: repoRelativePathSchema, sha256: sha256Schema }).strict(),
  }).strict(),
  z.object({ action: z.literal("regenerate"), expectedVersion: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("reject"), expectedVersion: z.number().int().positive(), reason: nonEmptyText(4_000) }).strict(),
  z.object({
    action: z.literal("approve"),
    expectedVersion: z.number().int().positive(),
    revision: z.number().int().positive(),
    contentDigest: sha256Schema,
    previewDiffSha256: sha256Schema,
    baseCommit: gitCommitSchema,
    pdfSha256: sha256Schema,
    sourceMapSha256: sha256Schema,
    acceptanceKey: idempotencyKeySchema,
  }).strict(),
  z.object({
    action: z.literal("mark_failed"),
    expectedVersion: z.number().int().positive(),
    problem: proposalProblemSchema,
  }).strict(),
  z.object({
    action: z.literal("mark_conflict"),
    expectedVersion: z.number().int().positive(),
    problem: proposalProblemSchema,
  }).strict(),
  z.object({
    action: z.literal("publish"),
    expectedVersion: z.number().int().positive(),
    commit: gitCommitSchema,
    pullRequestUrl: httpsUrlSchema.optional(),
    commitUrl: httpsUrlSchema.optional(),
    branchUrl: httpsUrlSchema.optional(),
  }).strict(),
]);

export const proposalTransitionSchema = z.object({
  sequence: z.number().int().positive(),
  proposalId: proposalIdSchema,
  action: proposalActionNameSchema,
  previousStatus: proposalStatusSchema,
  nextStatus: proposalStatusSchema,
  previousVersion: z.number().int().positive(),
  nextVersion: z.number().int().positive(),
  actor: reviewActorSchema,
  idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/),
  requestFingerprint: sha256Schema,
  resultingProposal: proposalSchema,
  createdAt: timestampSchema,
}).strict();

export type ProposalStatus = z.infer<typeof proposalStatusSchema>;
export type ProposalPreview = z.infer<typeof proposalPreviewSchema>;
export type Proposal = z.infer<typeof proposalSchema>;
export type ProposalAction = z.infer<typeof proposalActionSchema>;
export type ProposalTransition = z.infer<typeof proposalTransitionSchema>;
export type { ProposalId, ReviewActor };
