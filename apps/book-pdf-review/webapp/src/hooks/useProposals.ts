import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createReviewCoreClient,
  type CopilotProposal,
  type ProposalPreviewView,
} from "../lib/reviewCoreClient";

export const PROPOSAL_POLL_MS = 750;
const terminalStatuses = new Set(["published"]);

export interface UseProposalsResult {
  proposals: CopilotProposal[];
  selectedProposal: CopilotProposal | null;
  preview: ProposalPreviewView | null;
  loading: boolean;
  acting: boolean;
  error: string | null;
  select: (proposalId: string) => void;
  create: (title: string) => Promise<CopilotProposal>;
  reject: (reason: string) => Promise<void>;
  regenerate: () => Promise<void>;
  refresh: () => Promise<void>;
}

function newestFirst(left: CopilotProposal, right: CopilotProposal): number {
  return right.updatedAt.localeCompare(left.updatedAt);
}

export function useProposals(pageCount: number): UseProposalsResult {
  const client = useMemo(() => createReviewCoreClient(), []);
  const [proposals, setProposals] = useState<CopilotProposal[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [preview, setPreview] = useState<ProposalPreviewView | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshSequence = useRef(0);
  const previewCache = useRef<{ proposalId: string; version: number; value: ProposalPreviewView } | null>(null);

  const select = useCallback((proposalId: string) => {
    selectedIdRef.current = proposalId;
    setSelectedId(proposalId);
    previewCache.current = null;
    setPreview(null);
  }, []);

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    try {
      const listed = (await client.listProposals()).sort(newestFirst);
      if (sequence !== refreshSequence.current) return;
      setProposals(listed);
      const target = selectedIdRef.current && listed.some((proposal) => proposal.id === selectedIdRef.current)
        ? selectedIdRef.current
        : listed.find((proposal) => !terminalStatuses.has(proposal.status))?.id ?? listed[0]?.id ?? null;
      if (target !== selectedIdRef.current) {
        selectedIdRef.current = target;
        setSelectedId(target);
      }
      const targetProposal = target ? listed.find((proposal) => proposal.id === target) : undefined;
      const cached = targetProposal
        && previewCache.current?.proposalId === targetProposal.id
        && previewCache.current.version === targetProposal.version
        ? previewCache.current.value
        : null;
      const nextPreview = targetProposal ? cached ?? await client.getProposalPreview(targetProposal.id) : null;
      if (sequence !== refreshSequence.current) return;
      if (nextPreview && !cached) {
        previewCache.current = { proposalId: nextPreview.proposalId, version: nextPreview.version, value: nextPreview };
      }
      if (target === selectedIdRef.current) setPreview(nextPreview);
      setError(null);
    } catch (cause) {
      if (sequence !== refreshSequence.current) return;
      setPreview(null);
      setError(cause instanceof Error ? cause.message : "Proposal review is unavailable.");
    } finally {
      if (sequence === refreshSequence.current) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      await refresh();
      if (!cancelled) timer = window.setTimeout(poll, PROPOSAL_POLL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [refresh]);

  const create = useCallback(async (title: string) => {
    setActing(true);
    try {
      const outcome = await client.createProposal(
        title.trim() || "Nouvelle proposition Copilot",
        pageCount,
        `create-ui:${crypto.randomUUID()}`,
      );
      select(outcome.proposal.id);
      await refresh();
      return outcome.proposal;
    } finally {
      setActing(false);
    }
  }, [client, pageCount, refresh, select]);

  const selectedProposal = proposals.find((proposal) => proposal.id === selectedId) ?? null;

  const reject = useCallback(async (reason: string) => {
    if (!selectedProposal) return;
    setActing(true);
    try {
      await client.actOnProposal(selectedProposal.id, {
        action: "reject",
        expectedVersion: preview?.proposalId === selectedProposal.id ? preview.version : selectedProposal.version,
        reason,
      }, `reject-ui:${selectedProposal.id}:${crypto.randomUUID()}`);
      await refresh();
    } finally {
      setActing(false);
    }
  }, [client, preview, refresh, selectedProposal]);

  const regenerate = useCallback(async () => {
    if (!selectedProposal) return;
    setActing(true);
    try {
      await client.actOnProposal(selectedProposal.id, {
        action: "regenerate",
        expectedVersion: preview?.proposalId === selectedProposal.id ? preview.version : selectedProposal.version,
      }, `regenerate-ui:${selectedProposal.id}:${crypto.randomUUID()}`);
      await refresh();
    } finally {
      setActing(false);
    }
  }, [client, preview, refresh, selectedProposal]);

  return { proposals, selectedProposal, preview, loading, acting, error, select, create, reject, regenerate, refresh };
}
