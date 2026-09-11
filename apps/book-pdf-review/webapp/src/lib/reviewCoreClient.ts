/**
 * Review Core HTTP client — ported from the legacy viewer's
 * `createReviewSessionsController()` request/session-state logic
 * (`_legacy/review-sessions.js`), against the real `/__review/*` API
 * documented in `docs/review-core-schema.md` (`chat/src/review/schema.ts`
 * is the runtime source of truth). Not from Plannotator: Plannotator has
 * no concept of a review session anchored to a PDF/source-map/Git commit.
 *
 * The isolated webapp has no backend proxy for `/__review/*` yet (T14
 * wires the launcher) — a request here fails the same way it would
 * against any unreachable API, and `useReviewSessions` (T11) surfaces
 * that as "Review Core unavailable", matching the legacy client's own
 * graceful degradation rather than a special case.
 */

export interface ReviewPdfAnchor {
  path: string;
  sha256: string;
  pageCount: number;
  byteSize: number;
}

export interface ReviewSourceAnchor {
  gitCommit: string;
  sourceMapVersion: number;
  sourceMapSha256: string;
}

export type ReviewSessionStatus = "active" | "closed" | "archived";

export interface ReviewSession {
  schemaVersion: number;
  id: string;
  title: string;
  status: ReviewSessionStatus;
  pdf: ReviewPdfAnchor;
  source: ReviewSourceAnchor;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface ReviewCurrentInputs {
  pdf: ReviewPdfAnchor;
  source: ReviewSourceAnchor;
}

export type ProposalStatus = "draft" | "editing" | "rebuilding" | "preview_ready" | "approved" | "rejected" | "conflict" | "failed" | "published";

export interface CopilotProposal {
  schemaVersion: number;
  id: string;
  title: string;
  bookId: string;
  baseCommit: string;
  branch: string;
  status: ProposalStatus;
  version: number;
  revision: number;
  contentDigest: string | null;
  changedFiles: string[];
  preview: null | {
    revision: number;
    contentDigest: string;
    diffSha256: string;
    pdf: { artifact: string; sha256: string };
    sourceMap?: { artifact: string; sha256: string };
    completedAt: string;
  };
  approval: null | {
    revision: number;
    contentDigest: string;
    previewDiffSha256: string;
    baseCommit?: string;
    pdfSha256?: string;
    sourceMapSha256?: string;
    acceptanceKey?: string;
  };
  publication: null | {
    commit: string;
    branch: string;
    commitUrl?: string;
    branchUrl?: string;
    publishedAt: string;
  };
  problem: { code: string; message: string } | null;
  rejectionReason: string | null;
  updatedAt: string;
}

export interface ProposalPreviewView {
  proposalId: string;
  baseCommit: string;
  branch: string;
  status: ProposalStatus;
  version: number;
  revision: number;
  contentDigest: string | null;
  diffSha256: string | null;
  changedFiles: string[];
  diff: string | null;
  stale: boolean;
  problem: { code: string; message: string } | null;
  rejectionReason: string | null;
  completedAt: string | null;
  artifacts: null | {
    pdf: { url: string; sha256: string };
    sourceMap: { url: string; sha256: string };
  };
}

export type ProposalHumanAction =
  | { action: "regenerate"; expectedVersion: number }
  | { action: "reject"; expectedVersion: number; reason: string };

export interface AcceptProposalRequest {
  confirmation: "accept_exact_preview";
  idempotencyKey: string;
  expectedVersion: number;
  baseCommit: string;
  revision: number;
  contentDigest: string;
  diffSha256: string;
  pdfSha256: string;
  sourceMapSha256: string;
}

export class ReviewCoreRequestError extends Error {
  status: number;
  code: string | undefined;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Ported verbatim from `reviewSessionStaleReasons()` (_legacy/review-sessions.js). */
export function reviewSessionStaleReasons(
  session: ReviewSession | null,
  currentInputs: ReviewCurrentInputs | null,
): string[] {
  if (!session || !currentInputs) return [];
  const reasons: string[] = [];
  if (
    session.pdf.sha256 !== currentInputs.pdf.sha256 ||
    session.pdf.pageCount !== currentInputs.pdf.pageCount
  ) {
    reasons.push("Le PDF courant ne correspond plus à cette session.");
  }
  if (
    session.source.sourceMapSha256 !== currentInputs.source.sourceMapSha256 ||
    session.source.sourceMapVersion !== currentInputs.source.sourceMapVersion
  ) {
    reasons.push("La source map courante ne correspond plus à cette session.");
  }
  return reasons;
}

export interface ReviewCoreClientOptions {
  apiBase?: string;
  fetchImpl?: typeof fetch;
}

export function createReviewCoreClient({
  apiBase = "/__review",
  fetchImpl = fetch,
}: ReviewCoreClientOptions = {}) {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    type Payload = { data?: T; error?: { code?: string; message?: string } };
    const response = await fetchImpl(`${apiBase}${path}`, init);
    let payload: Payload | null = null;
    try {
      payload = (await response.json()) as Payload;
    } catch {
      // A non-JSON response is treated as an unavailable Review API.
    }
    if (!response.ok) {
      throw new ReviewCoreRequestError(
        payload?.error?.message || `Review API request failed (${response.status}).`,
        response.status,
        payload?.error?.code,
      );
    }
    return payload?.data as T;
  }

  return {
    getInputs: (pageCount: number) =>
      request<ReviewCurrentInputs>(`/inputs?pageCount=${encodeURIComponent(pageCount)}`),
    listSessions: () => request<ReviewSession[]>("/sessions"),
    listAnnotations: (sessionId: string) =>
      request<unknown[]>(`/sessions/${encodeURIComponent(sessionId)}/annotations`),
    createSession: (title: string, pageCount: number) =>
      request<{ record: ReviewSession }>("/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, pageCount }),
      }),
    transition: (sessionId: string, action: "close" | "resume") =>
      request<{ record: ReviewSession }>(`/sessions/${encodeURIComponent(sessionId)}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      }),
    listProposals: () => request<CopilotProposal[]>("/proposals"),
    createProposal: (title: string, pageCount: number, idempotencyKey: string) =>
      request<{ proposal: CopilotProposal; replayed: boolean }>("/proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, pageCount, idempotencyKey }),
      }),
    getProposalPreview: (proposalId: string) =>
      request<ProposalPreviewView>(`/proposals/${encodeURIComponent(proposalId)}/preview`),
    actOnProposal: (proposalId: string, action: ProposalHumanAction, idempotencyKey: string) =>
      request<{ proposal: CopilotProposal; replayed: boolean }>(`/proposals/${encodeURIComponent(proposalId)}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request: action, idempotencyKey }),
      }),
    acceptProposal: (proposalId: string, acceptance: AcceptProposalRequest) =>
      request<{ proposal: CopilotProposal; replayed: boolean }>(`/proposals/${encodeURIComponent(proposalId)}/accept`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(acceptance),
      }),
  };
}

export type ReviewCoreClient = ReturnType<typeof createReviewCoreClient>;
