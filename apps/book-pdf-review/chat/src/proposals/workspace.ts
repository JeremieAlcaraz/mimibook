import { z } from "zod";

import { proposalIdSchema, type ProposalId } from "../review/ids.js";

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const repoRelativePathSchema = z.string()
  .min(1)
  .max(512)
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*\0).+$/);

export const proposalWorkspaceRevisionSchema = z.object({
  proposalId: proposalIdSchema,
  revision: z.number().int().positive(),
  contentDigest: sha256Schema,
  changedFiles: z.array(repoRelativePathSchema).min(1).max(100),
}).strict();

export interface PrepareProposalWorkspaceInput {
  proposalId: ProposalId;
  bookId: string;
  baseCommit: string;
  branch: string;
}

/**
 * Product-side boundary implemented by the Buttercup controller in #764.
 * It deliberately returns opaque data only: absolute workspace paths and
 * credentials must never cross this interface or reach the HTTP API.
 */
export interface ProposalWorkspacePort {
  prepare(input: PrepareProposalWorkspaceInput): Promise<void>;
  inspect(proposalId: ProposalId): Promise<ProposalWorkspaceRevision | null>;
  discard(proposalId: ProposalId): Promise<void>;
}

export type ProposalWorkspaceRevision = z.infer<typeof proposalWorkspaceRevisionSchema>;

/** Deterministic in-memory contract implementation for product tests only. */
export class FakeProposalWorkspace implements ProposalWorkspacePort {
  private readonly prepared = new Set<ProposalId>();
  private readonly revisions = new Map<ProposalId, ProposalWorkspaceRevision>();

  async prepare(input: PrepareProposalWorkspaceInput): Promise<void> {
    this.prepared.add(proposalIdSchema.parse(input.proposalId));
  }

  async inspect(proposalIdInput: ProposalId): Promise<ProposalWorkspaceRevision | null> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    if (!this.prepared.has(proposalId)) return null;
    return this.revisions.get(proposalId) ?? null;
  }

  async discard(proposalIdInput: ProposalId): Promise<void> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    this.prepared.delete(proposalId);
    this.revisions.delete(proposalId);
  }

  record(input: ProposalWorkspaceRevision): void {
    const revision = proposalWorkspaceRevisionSchema.parse(input);
    if (!this.prepared.has(revision.proposalId)) {
      throw new Error(`Proposal workspace ${revision.proposalId} is not prepared.`);
    }
    this.revisions.set(revision.proposalId, revision);
  }
}
