import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { UseProposalsResult } from "../hooks/useProposals";
import { ProposalReviewPanel } from "./ProposalReviewPanel";

const proposal = {
  schemaVersion: 1,
  id: "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  title: "Shorten the opening",
  bookId: "le-monde-va-vite-pas-nous",
  baseCommit: "a".repeat(40),
  branch: "copilot/review-01arz3ndektsv4rrffq69g5fav",
  status: "preview_ready" as const,
  version: 5,
  revision: 1,
  contentDigest: "b".repeat(64),
  changedFiles: ["books/le-monde-va-vite-pas-nous/manuscript/chapters/04.md"],
  preview: null,
  approval: null,
  publication: null,
  problem: null,
  rejectionReason: null,
  updatedAt: "2026-09-12T10:00:00Z",
};

const preview = {
  proposalId: proposal.id,
  baseCommit: proposal.baseCommit,
  branch: proposal.branch,
  status: proposal.status,
  version: proposal.version,
  revision: 1,
  contentDigest: proposal.contentDigest,
  diffSha256: "c".repeat(64),
  changedFiles: proposal.changedFiles,
  diff: "@@ -1 +1 @@\n-Too long\n+Short",
  stale: false,
  problem: null,
  rejectionReason: null,
  completedAt: "2026-09-12T10:00:00Z",
  artifacts: {
    pdf: { url: "/preview.pdf", sha256: "d".repeat(64) },
    sourceMap: { url: "/source-map.json", sha256: "e".repeat(64) },
  },
};

function state(overrides: Partial<UseProposalsResult> = {}): UseProposalsResult {
  return {
    proposals: [proposal],
    selectedProposal: proposal,
    preview,
    loading: false,
    acting: false,
    error: null,
    select: vi.fn(),
    create: vi.fn(),
    reject: vi.fn().mockResolvedValue(undefined),
    regenerate: vi.fn().mockResolvedValue(undefined),
    accept: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn(),
    ...overrides,
  };
}

describe("ProposalReviewPanel", () => {
  it("shows the exact revision, changed file, textual diff, and a separate Accept action", () => {
    render(<ProposalReviewPanel state={state()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Aperçu prêt");
    expect(screen.getByText(/r1 · aaaaaaaaaa/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Fichiers modifiés" })).toHaveTextContent("chapters/04.md");
    expect(screen.getByLabelText("Diff de la proposition")).toHaveTextContent("+Short");
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
  });

  it("warns about stale evidence and never renders its diff or Accept action", () => {
    render(<ProposalReviewPanel state={state({ preview: { ...preview, stale: true, diff: null, artifacts: null } })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("périmé");
    expect(screen.queryByLabelText("Diff de la proposition")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("creates a durable proposal before enabling a conversation", async () => {
    const user = userEvent.setup();
    const current = state({ proposals: [], selectedProposal: null, preview: null });
    render(<ProposalReviewPanel state={current} />);
    await user.type(screen.getByLabelText("Nom de la nouvelle proposition"), "Shorten chapter four");
    await user.click(screen.getByRole("button", { name: "Créer" }));
    expect(current.create).toHaveBeenCalledWith("Shorten chapter four");
  });

  it("starts a new proposal even when rejected history has no workspace", async () => {
    const user = userEvent.setup();
    const rejected = { ...proposal, status: "rejected" as const, rejectionReason: "Canary terminé." };
    const current = state({
      proposals: [rejected],
      selectedProposal: rejected,
      preview: null,
      error: "The proposal workspace evidence is not available for this revision.",
    });
    render(<ProposalReviewPanel state={current} />);
    expect(screen.getByRole("alert")).toHaveTextContent("n’a plus d’espace de travail");
    expect(screen.queryByRole("button", { name: "Regenerate" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nouvelle proposition" }));
    await user.type(screen.getByLabelText("Nom de la nouvelle proposition"), "Correction visible");
    await user.click(screen.getByRole("button", { name: "Créer" }));
    expect(current.create).toHaveBeenCalledWith("Correction visible");
  });

  it("can cancel creating a second proposal without changing the selection", async () => {
    const user = userEvent.setup();
    render(<ProposalReviewPanel state={state()} />);
    await user.click(screen.getByRole("button", { name: "Nouvelle proposition" }));
    expect(screen.getByLabelText("Nom de la nouvelle proposition")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByLabelText("Nom de la nouvelle proposition")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
  });

  it("requires a second explicit confirmation before publication", async () => {
    const user = userEvent.setup();
    const current = state();
    render(<ProposalReviewPanel state={current} />);
    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(current.accept).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Confirmer la publication" })).toHaveTextContent("r1");
    expect(screen.getByRole("alertdialog", { name: "Confirmer la publication" })).toHaveTextContent("copilot/review-");
    await user.click(screen.getByRole("button", { name: "Confirmer Accept" }));
    expect(current.accept).toHaveBeenCalledOnce();
  });

  it("offers Reject and Regenerate without publishing", async () => {
    const user = userEvent.setup();
    const current = state();
    render(<ProposalReviewPanel state={current} />);
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(current.reject).toHaveBeenCalledWith("Rejetée depuis PDF Review.");
    expect(current.regenerate).toHaveBeenCalledOnce();
  });

  it("keeps a failed publication explicitly retryable from the approved state", async () => {
    const user = userEvent.setup();
    const current = state({
      selectedProposal: {
        ...proposal,
        status: "approved",
        approval: {
          revision: 1,
          contentDigest: proposal.contentDigest!,
          previewDiffSha256: preview.diffSha256!,
          baseCommit: proposal.baseCommit,
          pdfSha256: preview.artifacts!.pdf.sha256,
          sourceMapSha256: preview.artifacts!.sourceMap.sha256,
          acceptanceKey: "accept-fixture",
        },
      },
      preview: { ...preview, status: "approved" },
    });
    render(<ProposalReviewPanel state={current} />);
    expect(screen.getByText(/aucun commit publié n’est encore enregistré/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Réessayer la publication" }));
    expect(current.accept).toHaveBeenCalledOnce();
  });

  it("links to immutable Gitea evidence after publication", () => {
    render(<ProposalReviewPanel state={state({
      selectedProposal: {
        ...proposal,
        status: "published",
        publication: {
          commit: "f".repeat(40),
          branch: proposal.branch,
          commitUrl: `https://gitea.example.test/repo/commit/${"f".repeat(40)}`,
          branchUrl: "https://gitea.example.test/repo/src/branch/copilot/review-fixture",
          publishedAt: "2026-09-13T10:00:00Z",
        },
      },
      preview: { ...preview, status: "published", artifacts: null },
    })} />);
    expect(screen.getByRole("link", { name: "Voir le commit" })).toHaveAttribute("href", expect.stringContaining("/commit/"));
    expect(screen.getByRole("link", { name: "Voir la branche" })).toHaveAttribute("href", expect.stringContaining("copilot/review"));
  });

  it("announces rebuild progress accessibly", () => {
    render(<ProposalReviewPanel state={state({
      selectedProposal: { ...proposal, status: "rebuilding" },
      preview: { ...preview, status: "rebuilding", artifacts: null, completedAt: null },
    })} />);
    expect(screen.getByLabelText("Reconstruction en cours")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Reconstruction du PDF");
  });
});
