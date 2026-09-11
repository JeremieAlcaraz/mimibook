import { createHash } from "node:crypto";

import { z } from "zod";

import { proposalIdSchema, type ProposalId } from "../review/ids.js";
import { reviewActorSchema, type ReviewActor } from "../review/schema.js";
import {
  PROPOSAL_SCHEMA_VERSION,
  proposalActionSchema,
  proposalSchema,
  type Proposal,
  type ProposalAction,
  type ProposalTransition,
} from "./schema.js";

const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
const createProposalInputSchema = z.object({
  id: proposalIdSchema,
  title: z.string().trim().min(1).max(240),
  bookId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120),
  baseCommit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  createdBy: reviewActorSchema,
  createdAt: z.iso.datetime({ offset: true }),
}).strict();

export interface ProposalStorePort {
  transaction<T>(work: (store: ProposalStorePort) => T): T;
  createProposal(proposal: Proposal, creationKey: string, creationFingerprint: string): void;
  getProposal(id: ProposalId): Proposal | null;
  getProposalByCreationKey(creationKey: string): { proposal: Proposal; creationFingerprint: string } | null;
  listProposals(bookId?: string): Proposal[];
  updateProposal(proposal: Proposal, expectedVersion: number): void;
  appendProposalTransition(transition: Omit<ProposalTransition, "sequence">): number;
  getProposalTransitionByIdempotencyKey(idempotencyKey: string): ProposalTransition | null;
}

export interface ProposalServiceOptions {
  store: ProposalStorePort;
  now?: () => string;
}

export interface CreateProposalInput {
  id: ProposalId;
  idempotencyKey: string;
  title: string;
  bookId: string;
  baseCommit: string;
  createdBy: ReviewActor;
  createdAt: string;
}

export interface ProposalCreationOutcome {
  proposal: Proposal;
  replayed: boolean;
}

export interface ProposalTransitionOutcome {
  proposal: Proposal;
  transition: ProposalTransition;
  replayed: boolean;
}

export class ProposalServiceError extends Error {
  override readonly name: string = "ProposalServiceError";
}

export class ProposalNotFoundError extends ProposalServiceError {
  override readonly name = "ProposalNotFoundError";
}

export class ProposalConflictError extends ProposalServiceError {
  override readonly name = "ProposalConflictError";
}

export class ProposalPermissionError extends ProposalServiceError {
  override readonly name = "ProposalPermissionError";
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requireActor(actor: ReviewActor, allowed: ReviewActor["type"][], action: string): void {
  if (!allowed.includes(actor.type)) {
    throw new ProposalPermissionError(`${action} requires actor type ${allowed.join(" or ")}.`);
  }
}

function requireStatus(proposal: Proposal, action: ProposalAction["action"], allowed: Proposal["status"][]): void {
  if (!allowed.includes(proposal.status)) {
    throw new ProposalConflictError(`${action} is not allowed from ${proposal.status}.`);
  }
}

function clearReviewEvidence(proposal: Proposal): Pick<Proposal, "preview" | "approval" | "publication" | "problem" | "rejectionReason"> {
  return { preview: null, approval: null, publication: null, problem: null, rejectionReason: null };
}

export class ProposalService {
  private readonly store: ProposalStorePort;
  private readonly now: () => string;

  constructor(options: ProposalServiceOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  createProposal(input: CreateProposalInput): ProposalCreationOutcome {
    const idempotencyKey = idempotencyKeySchema.parse(input.idempotencyKey);
    const { idempotencyKey: _idempotencyKey, ...createInput } = input;
    const value = createProposalInputSchema.parse(createInput);
    requireActor(value.createdBy, ["human"], "createProposal");
    const creationFingerprint = fingerprint({
      title: value.title,
      bookId: value.bookId,
      baseCommit: value.baseCommit,
      createdBy: value.createdBy,
    });
    return this.store.transaction(() => {
      const replay = this.store.getProposalByCreationKey(idempotencyKey);
      if (replay) {
        if (replay.creationFingerprint !== creationFingerprint) {
          throw new ProposalConflictError(`Idempotency key ${idempotencyKey} was already used for another proposal.`);
        }
        return { proposal: replay.proposal, replayed: true };
      }
      const proposal = proposalSchema.parse({
      schemaVersion: PROPOSAL_SCHEMA_VERSION,
      id: value.id,
      title: value.title,
      bookId: value.bookId,
      baseCommit: value.baseCommit,
      branch: `copilot/review-${value.id.slice(4).toLowerCase()}`,
      status: "draft",
      version: 1,
      revision: 0,
      contentDigest: null,
      changedFiles: [],
      preview: null,
      approval: null,
      publication: null,
      problem: null,
      rejectionReason: null,
      createdBy: value.createdBy,
      createdAt: value.createdAt,
        updatedAt: value.createdAt,
      });
      this.store.createProposal(proposal, idempotencyKey, creationFingerprint);
      return { proposal, replayed: false };
    });
  }

  transitionProposal(
    proposalIdInput: ProposalId,
    actionInput: ProposalAction,
    actorInput: ReviewActor,
    idempotencyKeyInput: string,
  ): ProposalTransitionOutcome {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    const action = proposalActionSchema.parse(actionInput);
    const actor = reviewActorSchema.parse(actorInput);
    const idempotencyKey = idempotencyKeySchema.parse(idempotencyKeyInput);
    const requestFingerprint = fingerprint({ proposalId, action, actor });

    return this.store.transaction(() => {
      const replay = this.store.getProposalTransitionByIdempotencyKey(idempotencyKey);
      if (replay) {
        if (replay.requestFingerprint !== requestFingerprint || replay.proposalId !== proposalId) {
          throw new ProposalConflictError(`Idempotency key ${idempotencyKey} was already used for another request.`);
        }
        return { proposal: replay.resultingProposal, transition: replay, replayed: true };
      }

      const current = this.store.getProposal(proposalId);
      if (!current) throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
      if (action.expectedVersion !== current.version) {
        throw new ProposalConflictError(
          `Proposal ${proposalId} changed: expected version ${action.expectedVersion}, current version ${current.version}.`,
        );
      }

      const updatedAt = this.now();
      const updated = proposalSchema.parse(this.applyAction(current, action, actor, updatedAt));
      this.store.updateProposal(updated, current.version);
      const sequence = this.store.appendProposalTransition({
        proposalId,
        action: action.action,
        previousStatus: current.status,
        nextStatus: updated.status,
        previousVersion: current.version,
        nextVersion: updated.version,
        actor,
        idempotencyKey,
        requestFingerprint,
        resultingProposal: updated,
        createdAt: updatedAt,
      });
      const transition: ProposalTransition = {
        sequence,
        proposalId,
        action: action.action,
        previousStatus: current.status,
        nextStatus: updated.status,
        previousVersion: current.version,
        nextVersion: updated.version,
        actor,
        idempotencyKey,
        requestFingerprint,
        resultingProposal: updated,
        createdAt: updatedAt,
      };
      return { proposal: updated, transition, replayed: false };
    });
  }

  private applyAction(current: Proposal, action: ProposalAction, actor: ReviewActor, updatedAt: string): Proposal {
    const base = { ...current, version: current.version + 1, updatedAt };
    switch (action.action) {
      case "start_editing":
        requireActor(actor, ["agent", "system"], action.action);
        requireStatus(current, action.action, ["draft"]);
        return { ...base, status: "editing" };
      case "record_revision":
        requireActor(actor, ["agent", "system"], action.action);
        requireStatus(current, action.action, ["editing"]);
        return {
          ...base,
          status: "editing",
          revision: current.revision + 1,
          contentDigest: action.contentDigest,
          changedFiles: [...new Set(action.changedFiles)].sort(),
          ...clearReviewEvidence(current),
        };
      case "start_rebuild":
        requireActor(actor, ["agent", "system"], action.action);
        requireStatus(current, action.action, ["editing"]);
        if (current.revision === 0) throw new ProposalConflictError("Cannot rebuild a proposal without changes.");
        return { ...base, status: "rebuilding", problem: null };
      case "record_preview":
        requireActor(actor, ["agent", "system"], action.action);
        requireStatus(current, action.action, ["rebuilding"]);
        if (action.revision !== current.revision || action.contentDigest !== current.contentDigest) {
          throw new ProposalConflictError("Preview evidence is stale for the current proposal revision.");
        }
        if (JSON.stringify([...new Set(action.changedFiles)].sort()) !== JSON.stringify(current.changedFiles)) {
          throw new ProposalConflictError("Preview changed files do not match the current proposal revision.");
        }
        return {
          ...base,
          status: "preview_ready",
          preview: {
            revision: action.revision,
            contentDigest: action.contentDigest,
            diffSha256: action.diffSha256,
            changedFiles: current.changedFiles,
            pdf: action.pdf,
            sourceMap: action.sourceMap,
            completedAt: updatedAt,
          },
          approval: null,
          publication: null,
          problem: null,
          rejectionReason: null,
        };
      case "regenerate":
        requireActor(actor, ["human"], action.action);
        requireStatus(current, action.action, ["preview_ready", "rejected", "failed", "conflict"]);
        return { ...base, status: "editing", ...clearReviewEvidence(current) };
      case "reject":
        requireActor(actor, ["human"], action.action);
        requireStatus(current, action.action, ["draft", "editing", "rebuilding", "preview_ready", "failed", "conflict"]);
        return {
          ...base,
          status: "rejected",
          approval: null,
          publication: null,
          problem: null,
          rejectionReason: action.reason,
        };
      case "approve":
        requireActor(actor, ["human"], action.action);
        requireStatus(current, action.action, ["preview_ready"]);
        if (
          !current.preview
          || action.revision !== current.revision
          || action.contentDigest !== current.contentDigest
          || action.previewDiffSha256 !== current.preview.diffSha256
          || action.baseCommit !== current.baseCommit
          || action.pdfSha256 !== current.preview.pdf.sha256
          || action.sourceMapSha256 !== current.preview.sourceMap?.sha256
        ) {
          throw new ProposalConflictError("Approval does not match the currently displayed proposal revision and preview.");
        }
        return {
          ...base,
          status: "approved",
          approval: {
            revision: action.revision,
            contentDigest: action.contentDigest,
            previewDiffSha256: action.previewDiffSha256,
            baseCommit: action.baseCommit,
            pdfSha256: action.pdfSha256,
            sourceMapSha256: action.sourceMapSha256,
            acceptanceKey: action.acceptanceKey,
            approvedBy: actor,
            approvedAt: updatedAt,
          },
          publication: null,
          problem: null,
          rejectionReason: null,
        };
      case "mark_failed":
      case "mark_conflict":
        requireActor(actor, ["agent", "system"], action.action);
        requireStatus(current, action.action, ["editing", "rebuilding"]);
        return {
          ...base,
          status: action.action === "mark_failed" ? "failed" : "conflict",
          approval: null,
          publication: null,
          problem: action.problem,
        };
      case "publish":
        requireActor(actor, ["agent", "system"], action.action);
        requireStatus(current, action.action, ["approved"]);
        return {
          ...base,
          status: "published",
          publication: {
            commit: action.commit,
            branch: current.branch,
            ...(action.pullRequestUrl ? { pullRequestUrl: action.pullRequestUrl } : {}),
            ...(action.commitUrl ? { commitUrl: action.commitUrl } : {}),
            ...(action.branchUrl ? { branchUrl: action.branchUrl } : {}),
            publishedAt: updatedAt,
          },
          problem: null,
          rejectionReason: null,
        };
    }
  }
}
