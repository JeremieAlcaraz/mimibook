import { createHash, randomUUID } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";

import type { WorkerRunResult } from "../python-worker.js";
import { proposalIdSchema, type ProposalId } from "../review/ids.js";
import type { Proposal } from "./schema.js";
import type { ProposalStorePort } from "./service.js";
import { ProposalConflictError, ProposalNotFoundError, ProposalService } from "./service.js";
import type { ProposalWorkspaceContext, ProposalWorkspacePort } from "./workspace.js";

const systemActor = { type: "system" as const, id: "proposal-workspace-runtime" };

export interface ProposalToolLifecycle {
  authorizeEdit(): Promise<void>;
  recordEdit(): Promise<void>;
  startRebuild(): Promise<void>;
  finishRebuild(result: WorkerRunResult): Promise<void>;
}

export interface ProposalExecution {
  proposal: Proposal;
  workspace: ProposalWorkspaceContext;
  lifecycle: ProposalToolLifecycle;
  release(): void;
}

export interface ProposalExecutionCoordinatorOptions {
  store: ProposalStorePort;
  service: ProposalService;
  workspace: ProposalWorkspacePort;
}

function idempotency(prefix: string, proposalId: ProposalId): string {
  return `${prefix}:${proposalId}:${randomUUID()}`;
}

export class ProposalExecutionCoordinator {
  private readonly active = new Set<ProposalId>();

  constructor(private readonly options: ProposalExecutionCoordinatorOptions) {}

  async begin(proposalIdInput: string, expectedBookId: string): Promise<ProposalExecution> {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    if (this.active.has(proposalId)) {
      throw new ProposalConflictError(`Proposal ${proposalId} already has an active agent turn.`);
    }
    const initial = this.requireProposal(proposalId, expectedBookId);
    if (initial.status !== "draft" && initial.status !== "editing") {
      throw new ProposalConflictError(`Proposal ${proposalId} is not editable from ${initial.status}.`);
    }
    this.active.add(proposalId);
    try {
      const workspace = await this.options.workspace.prepare({
        proposalId,
        bookId: initial.bookId,
        baseCommit: initial.baseCommit,
        branch: initial.branch,
      });
      let proposal = initial;
      if (proposal.status === "draft") {
        proposal = this.options.service.transitionProposal(
          proposalId,
          { action: "start_editing", expectedVersion: proposal.version },
          systemActor,
          idempotency("start-editing", proposalId),
        ).proposal;
      }
      return {
        proposal,
        workspace,
        lifecycle: this.lifecycle(proposalId, expectedBookId, workspace),
        release: () => this.active.delete(proposalId),
      };
    } catch (error) {
      this.active.delete(proposalId);
      throw error;
    }
  }

  private requireProposal(proposalId: ProposalId, expectedBookId: string): Proposal {
    const proposal = this.options.store.getProposal(proposalId);
    if (!proposal) throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
    if (proposal.bookId !== expectedBookId) {
      throw new ProposalConflictError(`Proposal ${proposalId} belongs to another book.`);
    }
    return proposal;
  }

  private lifecycle(
    proposalId: ProposalId,
    expectedBookId: string,
    workspaceContext: ProposalWorkspaceContext,
  ): ProposalToolLifecycle {
    return {
      authorizeEdit: async () => {
        const current = this.requireProposal(proposalId, expectedBookId);
        if (current.status !== "editing") {
          throw new ProposalConflictError(`Proposal ${proposalId} cannot edit from ${current.status}.`);
        }
      },
      recordEdit: async () => {
        const current = this.requireProposal(proposalId, expectedBookId);
        if (current.status !== "editing") {
          throw new ProposalConflictError(`Proposal ${proposalId} cannot record an edit from ${current.status}.`);
        }
        const revision = await this.options.workspace.inspect(proposalId, current.revision + 1);
        if (!revision || revision.revision !== current.revision + 1) {
          throw new ProposalConflictError(`Proposal ${proposalId} has no matching inspectable changes.`);
        }
        this.options.service.transitionProposal(
          proposalId,
          {
            action: "record_revision",
            expectedVersion: current.version,
            contentDigest: revision.contentDigest,
            changedFiles: revision.changedFiles,
          },
          systemActor,
          idempotency("record-revision", proposalId),
        );
      },
      startRebuild: async () => {
        const current = this.requireProposal(proposalId, expectedBookId);
        this.options.service.transitionProposal(
          proposalId,
          { action: "start_rebuild", expectedVersion: current.version },
          systemActor,
          idempotency("start-rebuild", proposalId),
        );
      },
      finishRebuild: async (result) => {
        const current = this.requireProposal(proposalId, expectedBookId);
        if (result.returncode !== 0 || result.timedOut || result.aborted) {
          this.options.service.transitionProposal(
            proposalId,
            {
              action: "mark_failed",
              expectedVersion: current.version,
              problem: {
                code: result.timedOut ? "rebuild_timeout" : result.aborted ? "rebuild_aborted" : "rebuild_failed",
                message: "The proposal PDF rebuild did not complete successfully.",
              },
            },
            systemActor,
            idempotency("rebuild-failed", proposalId),
          );
          return;
        }
        const revision = await this.options.workspace.inspect(proposalId, current.revision);
        if (!revision || revision.revision !== current.revision || current.contentDigest !== revision.contentDigest) {
          throw new ProposalConflictError(`Proposal ${proposalId} rebuild evidence is stale.`);
        }
        const pdfPath = join(workspaceContext.repoRoot, "apps", "book-pdf-review", "public", expectedBookId, "book.pdf");
        const pdfStat = await lstat(pdfPath);
        if (!pdfStat.isFile() || pdfStat.isSymbolicLink()) {
          throw new ProposalConflictError(`Proposal ${proposalId} PDF evidence is invalid.`);
        }
        const artifact = relative(workspaceContext.repoRoot, pdfPath).split("\\").join("/");
        if (!artifact || artifact.startsWith("..") || isAbsolute(artifact)) {
          throw new ProposalConflictError(`Proposal ${proposalId} PDF evidence escaped its workspace.`);
        }
        const pdfSha256 = createHash("sha256").update(await readFile(pdfPath)).digest("hex");
        this.options.service.transitionProposal(
          proposalId,
          {
            action: "record_preview",
            expectedVersion: current.version,
            revision: current.revision,
            contentDigest: revision.contentDigest,
            diffSha256: revision.diffSha256,
            changedFiles: revision.changedFiles,
            pdf: { artifact, sha256: pdfSha256 },
          },
          systemActor,
          idempotency("record-preview", proposalId),
        );
      },
    };
  }
}
