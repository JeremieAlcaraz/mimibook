import { describe, expect, it, vi } from "vitest";
import {
  createReviewCoreClient,
  reviewSessionStaleReasons,
  ReviewCoreRequestError,
  type ReviewSession,
} from "./reviewCoreClient";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function makeSession(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    schemaVersion: 1,
    id: "rev_1",
    title: "Session 1",
    status: "active",
    pdf: { path: "apps/book-pdf-review/public/book.pdf", sha256: "a".repeat(64), pageCount: 10, byteSize: 1000 },
    source: { gitCommit: "b".repeat(40), sourceMapVersion: 1, sourceMapSha256: "c".repeat(64) },
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
    closedAt: null,
    ...overrides,
  };
}

describe("createReviewCoreClient", () => {
  it("requests /inputs and /sessions with the configured apiBase", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { data: [] }));
    const client = createReviewCoreClient({ apiBase: "/__review", fetchImpl });
    await client.listSessions();
    expect(fetchImpl).toHaveBeenCalledWith("/__review/sessions", undefined);

    await client.getInputs(42);
    expect(fetchImpl).toHaveBeenCalledWith("/__review/inputs?pageCount=42", undefined);
  });

  it("posts a title and page count when creating a session", async () => {
    const record = makeSession();
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { data: { record } }));
    const client = createReviewCoreClient({ fetchImpl });
    const outcome = await client.createSession("My session", 10);

    expect(outcome.record).toEqual(record);
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ title: "My session", pageCount: 10 });
  });

  it("posts close/resume actions", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { data: { record: makeSession() } }));
    const client = createReviewCoreClient({ fetchImpl });
    await client.transition("rev_1", "close");

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/__review/sessions/rev_1/actions");
    expect(JSON.parse(init.body as string)).toEqual({ action: "close" });
  });

  it("lists, previews, creates, and transitions Copilot proposals through bounded routes", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, { data: [] }));
    const client = createReviewCoreClient({ fetchImpl });
    await client.listProposals();
    await client.getProposalPreview("prp_01ARZ3NDEKTSV4RRFFQ69G5FAV");
    await client.createProposal("Shorten chapter four", 82, "create-ui:key");
    await client.actOnProposal(
      "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      { action: "reject", expectedVersion: 4, reason: "Try again." },
      "reject-ui:key",
    );
    await client.acceptProposal("prp_01ARZ3NDEKTSV4RRFFQ69G5FAV", {
      confirmation: "accept_exact_preview",
      idempotencyKey: "accept-ui:key",
      expectedVersion: 4,
      baseCommit: "a".repeat(40),
      revision: 1,
      contentDigest: "b".repeat(64),
      diffSha256: "c".repeat(64),
      pdfSha256: "d".repeat(64),
      sourceMapSha256: "e".repeat(64),
    });

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "/__review/proposals",
      "/__review/proposals/prp_01ARZ3NDEKTSV4RRFFQ69G5FAV/preview",
      "/__review/proposals",
      "/__review/proposals/prp_01ARZ3NDEKTSV4RRFFQ69G5FAV/actions",
      "/__review/proposals/prp_01ARZ3NDEKTSV4RRFFQ69G5FAV/accept",
    ]);
    expect(JSON.parse((fetchImpl.mock.calls[2]![1] as RequestInit).body as string)).toEqual({
      title: "Shorten chapter four",
      pageCount: 82,
      idempotencyKey: "create-ui:key",
    });
    expect(JSON.parse((fetchImpl.mock.calls[3]![1] as RequestInit).body as string)).toEqual({
      request: { action: "reject", expectedVersion: 4, reason: "Try again." },
      idempotencyKey: "reject-ui:key",
    });
    expect(JSON.parse((fetchImpl.mock.calls[4]![1] as RequestInit).body as string)).toMatchObject({
      confirmation: "accept_exact_preview",
      idempotencyKey: "accept-ui:key",
      baseCommit: "a".repeat(40),
    });
  });

  it("throws a ReviewCoreRequestError with the response status and safe code on failure", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(503, { error: { code: "review_unavailable", message: "down" } }));
    const client = createReviewCoreClient({ fetchImpl });
    await expect(client.listSessions()).rejects.toMatchObject(
      new ReviewCoreRequestError("down", 503, "review_unavailable"),
    );
  });

  it("treats a non-JSON error response as an unavailable API", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response);
    const client = createReviewCoreClient({ fetchImpl });
    await expect(client.listSessions()).rejects.toMatchObject({ status: 404 });
  });
});

describe("reviewSessionStaleReasons", () => {
  it("returns no reasons when there's no session or no current inputs", () => {
    expect(reviewSessionStaleReasons(null, null)).toEqual([]);
  });

  it("flags a PDF mismatch", () => {
    const session = makeSession();
    const reasons = reviewSessionStaleReasons(session, {
      pdf: { ...session.pdf, sha256: "d".repeat(64) },
      source: session.source,
    });
    expect(reasons).toEqual(["Le PDF courant ne correspond plus à cette session."]);
  });

  it("flags a source-map mismatch", () => {
    const session = makeSession();
    const reasons = reviewSessionStaleReasons(session, {
      pdf: session.pdf,
      source: { ...session.source, sourceMapVersion: 2 },
    });
    expect(reasons).toEqual(["La source map courante ne correspond plus à cette session."]);
  });

  it("returns no reasons when everything matches", () => {
    const session = makeSession();
    expect(reviewSessionStaleReasons(session, { pdf: session.pdf, source: session.source })).toEqual([]);
  });
});
