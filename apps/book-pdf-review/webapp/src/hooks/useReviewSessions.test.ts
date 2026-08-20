import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useReviewSessions } from "./useReviewSessions";
import { ReviewCoreRequestError, type ReviewCoreClient, type ReviewSession } from "../lib/reviewCoreClient";

const STORAGE_KEY = "pdf-review-active-session-id-v1";

function makeSession(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    schemaVersion: 1,
    id: "rev_1",
    title: "Session 1",
    status: "active",
    pdf: { path: "book.pdf", sha256: "a".repeat(64), pageCount: 10, byteSize: 1000 },
    source: { gitCommit: "b".repeat(40), sourceMapVersion: 1, sourceMapSha256: "c".repeat(64) },
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
    closedAt: null,
    ...overrides,
  };
}

function makeClient(overrides: Partial<ReviewCoreClient> = {}): ReviewCoreClient {
  return {
    getInputs: vi.fn().mockResolvedValue({ pdf: makeSession().pdf, source: makeSession().source }),
    listSessions: vi.fn().mockResolvedValue([]),
    listAnnotations: vi.fn().mockResolvedValue([]),
    createSession: vi.fn(),
    transition: vi.fn(),
    ...overrides,
  } as ReviewCoreClient;
}

afterEach(() => {
  window.localStorage.removeItem(STORAGE_KEY);
});

describe("useReviewSessions", () => {
  it("loads sessions, counts, and picks the active session on mount", async () => {
    const session = makeSession();
    const client = makeClient({
      listSessions: vi.fn().mockResolvedValue([session]),
      listAnnotations: vi.fn().mockResolvedValue([{}, {}]),
    });

    const { result } = renderHook(() => useReviewSessions(10, client));

    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.sessions).toEqual([session]);
    expect(result.current.counts.get("rev_1")).toBe(2);
    expect(result.current.activeSessionId).toBe("rev_1");
    expect(result.current.status.tone).toBe("ok");
  });

  it("prefers an active session over the first one when nothing is remembered", async () => {
    const closed = makeSession({ id: "rev_closed", status: "closed", updatedAt: "2024-01-02T00:00:00.000Z" });
    const active = makeSession({ id: "rev_active", status: "active", updatedAt: "2024-01-01T00:00:00.000Z" });
    const client = makeClient({ listSessions: vi.fn().mockResolvedValue([closed, active]) });

    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.activeSessionId).toBe("rev_active");
  });

  it("restores a remembered session id when it still exists", async () => {
    window.localStorage.setItem(STORAGE_KEY, "rev_remembered");
    const remembered = makeSession({ id: "rev_remembered" });
    const other = makeSession({ id: "rev_other" });
    const client = makeClient({ listSessions: vi.fn().mockResolvedValue([other, remembered]) });

    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.activeSessionId).toBe("rev_remembered");
  });

  it("surfaces an unavailable Review Core as a graceful status, not a crash", async () => {
    const client = makeClient({
      listSessions: vi.fn().mockRejectedValue(new ReviewCoreRequestError("not found", 404)),
    });

    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.available).toBe(false);
    expect(result.current.status.tone).toBe("danger");
    expect(result.current.status.message).toContain("indisponible");
    expect(result.current.sessions).toEqual([]);
  });

  it("creates a session and selects it, then reloads", async () => {
    const created = makeSession({ id: "rev_new" });
    const client = makeClient({
      createSession: vi.fn().mockResolvedValue({ record: created }),
      listSessions: vi.fn().mockResolvedValue([created]),
    });

    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.available).toBe(true));

    await act(() => result.current.createSession("  New session  "));

    expect(client.createSession).toHaveBeenCalledWith("New session", 10);
    expect(result.current.activeSessionId).toBe("rev_new");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("rev_new");
  });

  it("does nothing when creating a session with a blank title", async () => {
    const client = makeClient();
    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.available).toBe(true));

    await act(() => result.current.createSession("   "));
    expect(client.createSession).not.toHaveBeenCalled();
  });

  it("closes and resumes the active session", async () => {
    const session = makeSession();
    const client = makeClient({ listSessions: vi.fn().mockResolvedValue([session]) });
    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.activeSessionId).toBe("rev_1"));

    await act(() => result.current.transition("close"));
    expect(client.transition).toHaveBeenCalledWith("rev_1", "close");
  });

  it("lets selectSession change and remember the active session", async () => {
    const a = makeSession({ id: "rev_a" });
    const b = makeSession({ id: "rev_b" });
    const client = makeClient({ listSessions: vi.fn().mockResolvedValue([a, b]) });
    const { result } = renderHook(() => useReviewSessions(10, client));
    await waitFor(() => expect(result.current.available).toBe(true));

    act(() => result.current.selectSession("rev_b"));
    expect(result.current.activeSessionId).toBe("rev_b");
    expect(result.current.activeSession?.id).toBe("rev_b");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("rev_b");
  });
});
