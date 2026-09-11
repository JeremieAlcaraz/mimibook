import { createHash } from "node:crypto";

import { z } from "zod";

import { proposalIdSchema, type ProposalId } from "../review/ids.js";
import type { ReviewActor } from "../review/schema.js";
import type { Proposal } from "./schema.js";
import type { ProposalStorePort } from "./service.js";
import { ProposalConflictError, ProposalNotFoundError, ProposalPermissionError, ProposalService } from "./service.js";
import type { ProposalPreviewService } from "./preview.js";
import type { ProposalWorkspacePort } from "./workspace.js";

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const gitCommitSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const acceptanceKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);

export interface AcceptProposalInput {
  proposalId: ProposalId;
  expectedVersion: number;
  baseCommit: string;
  revision: number;
  contentDigest: string;
  diffSha256: string;
  pdfSha256: string;
  sourceMapSha256: string;
  idempotencyKey: string;
}

export interface ProposalPublicationOutcome {
  proposal: Proposal;
  replayed: boolean;
}

function stableKey(prefix: string, value: string): string {
  return `${prefix}:${createHash("sha256").update(value).digest("hex")}`;
}

function commitTitle(proposal: Proposal): string {
  const title = proposal.title.replace(/\s+/g, " ").trim();
  const suffix = ` [${proposal.id} r${proposal.revision}]`;
  return `review(${proposal.bookId}): ${title}`.slice(0, 200 - suffix.length).trimEnd() + suffix;
}

export class ProposalPublicationCoordinator {
  private readonly active = new Set<ProposalId>();
  private readonly repositoryUrl: string;

  constructor(private readonly options: {
    store: ProposalStorePort;
    service: ProposalService;
    workspace: ProposalWorkspacePort;
    preview: ProposalPreviewService;
    repositoryUrl: string;
  }) {
    const parsed = new URL(options.repositoryUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("Proposal publication repository URL must be a credential-free HTTPS URL.");
    }
    this.repositoryUrl = parsed.href.replace(/\/$/, "");
  }

  async acceptAndPublish(input: AcceptProposalInput, actor: ReviewActor): Promise<ProposalPublicationOutcome> {
    const proposalId = proposalIdSchema.parse(input.proposalId);
    const acceptanceKey = acceptanceKeySchema.parse(input.idempotencyKey);
    const evidence = {
      expectedVersion: z.number().int().positive().parse(input.expectedVersion),
      baseCommit: gitCommitSchema.parse(input.baseCommit),
      revision: z.number().int().positive().parse(input.revision),
      contentDigest: sha256Schema.parse(input.contentDigest),
      diffSha256: sha256Schema.parse(input.diffSha256),
      pdfSha256: sha256Schema.parse(input.pdfSha256),
      sourceMapSha256: sha256Schema.parse(input.sourceMapSha256),
    };
    if (actor.type !== "human") throw new ProposalPermissionError("Only a human reviewer can accept a proposal.");
    if (this.active.has(proposalId)) throw new ProposalConflictError(`Proposal ${proposalId} is already being published.`);
    this.active.add(proposalId);
    try {
      let current = this.options.store.getProposal(proposalId);
      if (!current) throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
      this.requireExactEvidence(current, evidence);

      if (current.status === "published") {
        await this.options.workspace.discard(proposalId, "published");
        return { proposal: current, replayed: true };
      }

      if (current.status === "preview_ready") {
        if (current.version !== evidence.expectedVersion) {
          throw new ProposalConflictError("The proposal changed after the acceptance view was displayed.");
        }
        await this.options.preview.readArtifact(proposalId, current.bookId, "pdf", {
          revision: evidence.revision,
          contentDigest: evidence.contentDigest,
          diffSha256: evidence.diffSha256,
        });
        await this.options.preview.readArtifact(proposalId, current.bookId, "source-map", {
          revision: evidence.revision,
          contentDigest: evidence.contentDigest,
          diffSha256: evidence.diffSha256,
        });
        current = this.options.service.transitionProposal(
          proposalId,
          {
            action: "approve",
            expectedVersion: current.version,
            revision: evidence.revision,
            contentDigest: evidence.contentDigest,
            previewDiffSha256: evidence.diffSha256,
            baseCommit: evidence.baseCommit,
            pdfSha256: evidence.pdfSha256,
            sourceMapSha256: evidence.sourceMapSha256,
            acceptanceKey,
          },
          actor,
          stableKey("accept", acceptanceKey),
        ).proposal;
      } else if (current.status !== "approved") {
        throw new ProposalConflictError(`Proposal ${proposalId} cannot be accepted from ${current.status}.`);
      }

      const controllerKey = current.approval?.acceptanceKey;
      if (!controllerKey) throw new ProposalConflictError("The approved proposal predates the explicit publication boundary.");
      this.requireExactEvidence(current, evidence);
      const publication = await this.options.workspace.publish({
        proposalId,
        contentDigest: evidence.contentDigest,
        diffSha256: evidence.diffSha256,
        idempotencyKey: stableKey("controller-publish", controllerKey),
        title: commitTitle(current),
      });
      if (publication.proposalId !== proposalId || publication.branch !== current.branch) {
        throw new ProposalConflictError("The workspace publication evidence does not match the approved proposal.");
      }
      const branchPath = publication.branch.split("/").map(encodeURIComponent).join("/");
      const outcome = this.options.service.transitionProposal(
        proposalId,
        {
          action: "publish",
          expectedVersion: current.version,
          commit: publication.commit,
          commitUrl: `${this.repositoryUrl}/commit/${publication.commit}`,
          branchUrl: `${this.repositoryUrl}/src/branch/${branchPath}`,
        },
        { type: "system", id: "proposal-publication-runtime" },
        stableKey("record-publication", controllerKey),
      );
      await this.options.workspace.discard(proposalId, "published");
      return { proposal: outcome.proposal, replayed: publication.replayed || outcome.replayed };
    } finally {
      this.active.delete(proposalId);
    }
  }

  private requireExactEvidence(
    proposal: Proposal,
    evidence: Omit<AcceptProposalInput, "proposalId" | "idempotencyKey">,
  ): void {
    const preview = proposal.preview;
    if (
      !preview
      || !preview.sourceMap
      || proposal.baseCommit !== evidence.baseCommit
      || proposal.revision !== evidence.revision
      || proposal.contentDigest !== evidence.contentDigest
      || preview.diffSha256 !== evidence.diffSha256
      || preview.pdf.sha256 !== evidence.pdfSha256
      || preview.sourceMap.sha256 !== evidence.sourceMapSha256
    ) {
      throw new ProposalConflictError("Acceptance does not match the exact current proposal preview.");
    }
    if (proposal.approval && (
      proposal.approval.baseCommit !== evidence.baseCommit
      || proposal.approval.revision !== evidence.revision
      || proposal.approval.contentDigest !== evidence.contentDigest
      || proposal.approval.previewDiffSha256 !== evidence.diffSha256
      || proposal.approval.pdfSha256 !== evidence.pdfSha256
      || proposal.approval.sourceMapSha256 !== evidence.sourceMapSha256
    )) {
      throw new ProposalConflictError("The persisted approval does not match this acceptance token.");
    }
  }
}
