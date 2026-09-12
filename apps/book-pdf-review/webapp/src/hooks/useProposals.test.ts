import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  listProposals: vi.fn(),
  getProposalPreview: vi.fn(),
  createProposal: vi.fn(),
  actOnProposal: vi.fn(),
  acceptProposal: vi.fn(),
}));

vi.mock("../lib/reviewCoreClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/reviewCoreClient")>();
  return { ...original, createReviewCoreClient: () => client };
});

import { PROPOSAL_POLL_MS, useProposals } from "./useProposals";

const proposal = {
  schemaVersion: 1,
  id: "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  title: "Fixture proposal",
  bookId: "le-monde-va-vite-pas-nous",
  baseCommit: "a".repeat(40),
  branch: "copilot/review-01arz3ndektsv4rrffq69g5fav",
  status: "editing",
  version: 3,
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
  revision: proposal.revision,
  contentDigest: proposal.contentDigest,
  diffSha256: "c".repeat(64),
  changedFiles: proposal.changedFiles,
  diff: "+First change",
  stale: false,
  problem: null,
  rejectionReason: null,
  completedAt: null,
  artifacts: null,
};

describe("useProposals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.listProposals.mockResolvedValue([proposal]);
    client.getProposalPreview.mockResolvedValue(preview);
  });

  it("polls within the one-second feedback budget and refreshes the visible diff", async () => {
    expect(PROPOSAL_POLL_MS).toBeLessThan(1_000);
    const { result, unmount } = renderHook(() => useProposals(82));
    await waitFor(() => expect(result.current.preview?.diff).toBe("+First change"));

    client.listProposals.mockResolvedValue([{ ...proposal, version: 4, revision: 2 }]);
    client.getProposalPreview.mockResolvedValue({ ...preview, version: 4, revision: 2, diff: "+Second change" });
    await act(() => result.current.refresh());
    expect(result.current.preview?.diff).toBe("+Second change");
    unmount();
  });

  it("selects the newest actionable proposal instead of newer terminal history", async () => {
    const rejected = { ...proposal, id: "prp_01ARZ3NDEKTSV4RRFFQ69G5FAW", status: "rejected" as const, updatedAt: "2026-09-13T10:00:00Z" };
    client.listProposals.mockResolvedValue([rejected, proposal]);
    client.getProposalPreview.mockImplementation(async (id) => ({ ...preview, proposalId: id }));
    const { result, unmount } = renderHook(() => useProposals(82));
    await waitFor(() => expect(result.current.selectedProposal?.id).toBe(proposal.id));
    expect(result.current.proposals).toHaveLength(2);
    unmount();
  });

  it("reuses the exact acceptance key when a recoverable publication is retried", async () => {
    const readyPreview = {
      ...preview,
      status: "preview_ready",
      artifacts: {
        pdf: { url: "/preview.pdf", sha256: "d".repeat(64) },
        sourceMap: { url: "/source-map.json", sha256: "e".repeat(64) },
      },
    };
    client.listProposals.mockResolvedValue([{ ...proposal, status: "preview_ready" }]);
    client.getProposalPreview.mockResolvedValue(readyPreview);
    client.acceptProposal.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce({ proposal, replayed: true });
    const { result, unmount } = renderHook(() => useProposals(82));
    await waitFor(() => expect(result.current.preview?.status).toBe("preview_ready"));
    let failure: unknown;
    await act(async () => {
      try {
        await result.current.accept();
      } catch (cause) {
        failure = cause;
      }
    });
    expect(failure).toEqual(new Error("network down"));
    await act(async () => { await result.current.accept(); });
    expect(client.acceptProposal).toHaveBeenCalledTimes(2);
    expect(client.acceptProposal.mock.calls[0]![1].idempotencyKey).toBe(client.acceptProposal.mock.calls[1]![1].idempotencyKey);
    unmount();
  });

  it("creates and selects a durable proposal before chat can use it", async () => {
    client.listProposals.mockResolvedValue([]);
    client.getProposalPreview.mockResolvedValue(null);
    client.createProposal.mockResolvedValue({ proposal, replayed: false });
    const { result, unmount } = renderHook(() => useProposals(82));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => result.current.create("Shorten chapter four"));
    expect(client.createProposal).toHaveBeenCalledWith("Shorten chapter four", 82, expect.stringMatching(/^create-ui:/));
    unmount();
  });
});
