import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import { proposalIdSchema, type ProposalId } from "../review/ids.js";
import type { Proposal } from "./schema.js";
import type { ProposalStorePort } from "./service.js";
import { ProposalConflictError, ProposalNotFoundError } from "./service.js";
import type { ProposalWorkspacePort } from "./workspace.js";

export interface ProposalPreviewView {
  proposalId: ProposalId;
  baseCommit: string;
  branch: string;
  status: Proposal["status"];
  version: number;
  revision: number;
  contentDigest: string | null;
  diffSha256: string | null;
  changedFiles: string[];
  diff: string | null;
  stale: boolean;
  problem: Proposal["problem"];
  rejectionReason: string | null;
  completedAt: string | null;
  artifacts: null | {
    pdf: { url: string; sha256: string };
    sourceMap: { url: string; sha256: string };
  };
}

export interface ProposalPreviewArtifact {
  bytes: Uint8Array;
  contentType: "application/pdf" | "application/json";
  sha256: string;
}

export class ProposalPreviewError extends Error {
  override readonly name = "ProposalPreviewError";

  constructor(readonly code: string, message: string) {
    super(message);
  }
}

function sameFiles(left: string[], right: string[]): boolean {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

function childPath(parent: string, child: string): boolean {
  const candidate = relative(parent, child);
  return candidate !== "" && !candidate.startsWith("..") && !isAbsolute(candidate);
}

function artifactUrl(proposal: Proposal, kind: "pdf" | "source-map"): string {
  const query = new URLSearchParams({
    revision: String(proposal.revision),
    contentDigest: proposal.contentDigest ?? "",
    diffSha256: proposal.preview?.diffSha256 ?? "",
  });
  return `/__review/proposals/${encodeURIComponent(proposal.id)}/artifacts/${kind}?${query}`;
}

export class ProposalPreviewService {
  constructor(private readonly options: { store: ProposalStorePort; workspace: ProposalWorkspacePort }) {}

  private requireProposal(proposalIdInput: string, expectedBookId: string): Proposal {
    const proposalId = proposalIdSchema.parse(proposalIdInput);
    const proposal = this.options.store.getProposal(proposalId);
    if (!proposal || proposal.bookId !== expectedBookId) {
      throw new ProposalNotFoundError(`Proposal ${proposalId} was not found.`);
    }
    return proposal;
  }

  async getPreview(proposalIdInput: string, expectedBookId: string): Promise<ProposalPreviewView> {
    const proposal = this.requireProposal(proposalIdInput, expectedBookId);
    if (proposal.revision === 0) {
      return {
        proposalId: proposal.id,
        baseCommit: proposal.baseCommit,
        branch: proposal.branch,
        status: proposal.status,
        version: proposal.version,
        revision: 0,
        contentDigest: null,
        diffSha256: null,
        changedFiles: [],
        diff: null,
        stale: false,
        problem: proposal.problem,
        rejectionReason: proposal.rejectionReason,
        completedAt: null,
        artifacts: null,
      };
    }

    if (proposal.status === "published") {
      return {
        proposalId: proposal.id,
        baseCommit: proposal.baseCommit,
        branch: proposal.branch,
        status: proposal.status,
        version: proposal.version,
        revision: proposal.revision,
        contentDigest: proposal.contentDigest,
        diffSha256: proposal.preview?.diffSha256 ?? null,
        changedFiles: proposal.changedFiles,
        diff: null,
        stale: false,
        problem: null,
        rejectionReason: null,
        completedAt: proposal.preview?.completedAt ?? null,
        artifacts: null,
      };
    }

    if (proposal.status === "approved") {
      const preview = proposal.preview;
      const approval = proposal.approval;
      const exact = Boolean(
        preview?.sourceMap
        && approval?.baseCommit === proposal.baseCommit
        && approval.revision === proposal.revision
        && approval.contentDigest === proposal.contentDigest
        && approval.previewDiffSha256 === preview.diffSha256
        && approval.pdfSha256 === preview.pdf.sha256
        && approval.sourceMapSha256 === preview.sourceMap.sha256,
      );
      return {
        proposalId: proposal.id,
        baseCommit: proposal.baseCommit,
        branch: proposal.branch,
        status: proposal.status,
        version: proposal.version,
        revision: proposal.revision,
        contentDigest: proposal.contentDigest,
        diffSha256: exact ? preview!.diffSha256 : null,
        changedFiles: proposal.changedFiles,
        diff: null,
        stale: !exact,
        problem: proposal.problem,
        rejectionReason: null,
        completedAt: exact ? preview!.completedAt : null,
        artifacts: exact ? {
          pdf: { url: artifactUrl(proposal, "pdf"), sha256: preview!.pdf.sha256 },
          sourceMap: { url: artifactUrl(proposal, "source-map"), sha256: preview!.sourceMap!.sha256 },
        } : null,
      };
    }

    if (["failed", "conflict"].includes(proposal.status) && proposal.problem) {
      return {
        proposalId: proposal.id,
        baseCommit: proposal.baseCommit,
        branch: proposal.branch,
        status: proposal.status,
        version: proposal.version,
        revision: proposal.revision,
        contentDigest: proposal.contentDigest,
        diffSha256: null,
        changedFiles: proposal.changedFiles,
        diff: null,
        stale: false,
        problem: proposal.problem,
        rejectionReason: proposal.rejectionReason,
        completedAt: null,
        artifacts: null,
      };
    }

    const inspected = await this.options.workspace.inspect(proposal.id, proposal.revision);
    const workspaceMatches = Boolean(
      inspected
      && inspected.baseCommit === proposal.baseCommit
      && inspected.branch === proposal.branch
      && inspected.contentDigest === proposal.contentDigest
      && sameFiles(inspected.changedFiles, proposal.changedFiles),
    );
    const previewMatches = workspaceMatches
      && proposal.preview?.revision === proposal.revision
      && proposal.preview.contentDigest === inspected?.contentDigest
      && proposal.preview.diffSha256 === inspected?.diffSha256
      && proposal.preview.sourceMap !== undefined;
    const stale = !workspaceMatches
      || (["preview_ready", "approved"].includes(proposal.status) && !previewMatches);

    return {
      proposalId: proposal.id,
      baseCommit: proposal.baseCommit,
      branch: proposal.branch,
      status: proposal.status,
      version: proposal.version,
      revision: proposal.revision,
      contentDigest: proposal.contentDigest,
      diffSha256: stale ? null : inspected!.diffSha256,
      changedFiles: stale ? proposal.changedFiles : inspected!.changedFiles,
      diff: stale ? null : inspected!.diff,
      stale,
      problem: proposal.problem,
      rejectionReason: proposal.rejectionReason,
      completedAt: previewMatches ? proposal.preview!.completedAt : null,
      artifacts: previewMatches ? {
        pdf: { url: artifactUrl(proposal, "pdf"), sha256: proposal.preview!.pdf.sha256 },
        sourceMap: { url: artifactUrl(proposal, "source-map"), sha256: proposal.preview!.sourceMap!.sha256 },
      } : null,
    };
  }

  async readArtifact(
    proposalIdInput: string,
    expectedBookId: string,
    kind: "pdf" | "source-map",
    expected: { revision: number; contentDigest: string; diffSha256: string },
  ): Promise<ProposalPreviewArtifact> {
    const proposal = this.requireProposal(proposalIdInput, expectedBookId);
    const preview = proposal.preview;
    if (
      !preview
      || !preview.sourceMap
      || expected.revision !== proposal.revision
      || expected.revision !== preview.revision
      || expected.contentDigest !== proposal.contentDigest
      || expected.contentDigest !== preview.contentDigest
      || expected.diffSha256 !== preview.diffSha256
    ) {
      throw new ProposalConflictError("The requested preview artifact is stale.");
    }
    if (proposal.status !== "approved") {
      const inspected = await this.options.workspace.inspect(proposal.id, proposal.revision);
      if (
        !inspected
        || inspected.baseCommit !== proposal.baseCommit
        || inspected.branch !== proposal.branch
        || inspected.contentDigest !== preview.contentDigest
        || inspected.diffSha256 !== preview.diffSha256
        || !sameFiles(inspected.changedFiles, preview.changedFiles)
      ) {
        throw new ProposalConflictError("The requested preview artifact no longer matches its workspace.");
      }
    } else if (
      proposal.approval?.baseCommit !== proposal.baseCommit
      || proposal.approval.contentDigest !== preview.contentDigest
      || proposal.approval.previewDiffSha256 !== preview.diffSha256
      || proposal.approval.pdfSha256 !== preview.pdf.sha256
      || proposal.approval.sourceMapSha256 !== preview.sourceMap.sha256
    ) {
      throw new ProposalConflictError("The approved preview artifact evidence is incomplete.");
    }
    const context = await this.options.workspace.prepare({
      proposalId: proposal.id,
      bookId: proposal.bookId,
      baseCommit: proposal.baseCommit,
      branch: proposal.branch,
    });
    const evidence = kind === "pdf" ? preview.pdf : preview.sourceMap;
    const expectedArtifact = `apps/book-pdf-review/public/${proposal.bookId}/${kind === "pdf" ? "book.pdf" : "source-map.json"}`;
    if (evidence.artifact !== expectedArtifact) {
      throw new ProposalPreviewError("artifact_forbidden", "The requested preview artifact is outside the proposal preview scope.");
    }
    const root = await realpath(context.repoRoot);
    const unresolved = resolve(root, evidence.artifact);
    const unresolvedStat = await lstat(unresolved).catch(() => {
      throw new ProposalPreviewError("artifact_missing", "The requested preview artifact is missing.");
    });
    if (!unresolvedStat.isFile() || unresolvedStat.isSymbolicLink()) {
      throw new ProposalPreviewError("artifact_forbidden", "The requested preview artifact is invalid.");
    }
    const candidate = await realpath(unresolved);
    const stat = await lstat(candidate);
    if (!childPath(root, candidate) || !stat.isFile() || stat.isSymbolicLink()) {
      throw new ProposalPreviewError("artifact_forbidden", "The requested preview artifact is invalid.");
    }
    const maximum = kind === "pdf" ? 64 * 1024 * 1024 : 16 * 1024 * 1024;
    if (stat.size > maximum) {
      throw new ProposalPreviewError("artifact_too_large", "The requested preview artifact exceeds its size limit.");
    }
    const bytes = await readFile(candidate);
    if (bytes.byteLength > maximum) {
      throw new ProposalPreviewError("artifact_too_large", "The requested preview artifact exceeds its size limit.");
    }
    if (kind === "source-map") {
      try {
        JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new ProposalPreviewError("artifact_invalid", "The proposal source map is invalid.");
      }
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== evidence.sha256) {
      throw new ProposalConflictError("The requested preview artifact digest no longer matches.");
    }
    return {
      bytes,
      contentType: kind === "pdf" ? "application/pdf" : "application/json",
      sha256: digest,
    };
  }
}
