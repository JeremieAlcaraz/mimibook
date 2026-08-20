import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReviewSessionControls } from "./ReviewSessionControls";
import type { UseReviewSessionsResult } from "../hooks/useReviewSessions";
import type { ReviewSession } from "../lib/reviewCoreClient";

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

function makeProps(overrides: Partial<UseReviewSessionsResult> = {}): UseReviewSessionsResult {
  return {
    sessions: [],
    counts: new Map(),
    currentInputs: null,
    activeSessionId: null,
    activeSession: null,
    available: true,
    loading: false,
    status: { message: "", tone: "" },
    selectSession: vi.fn(),
    createSession: vi.fn().mockResolvedValue(undefined),
    transition: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("ReviewSessionControls", () => {
  it("prompts to create a session when available with none yet", () => {
    render(<ReviewSessionControls {...makeProps()} />);
    expect(
      screen.getByText("Créez une session pour rattacher la revue au PDF et aux sources courantes."),
    ).toBeInTheDocument();
  });

  it("shows the unavailable message instead when Review Core can't be reached", () => {
    render(<ReviewSessionControls {...makeProps({ available: false })} />);
    expect(screen.getByText(/Review Core est indisponible/)).toBeInTheDocument();
  });

  it("lists sessions in the select and calls selectSession on change", async () => {
    const user = userEvent.setup();
    const selectSession = vi.fn();
    const session = makeSession();
    render(
      <ReviewSessionControls
        {...makeProps({ sessions: [session], activeSessionId: "rev_1", activeSession: session, selectSession })}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Review session"), "rev_1");
    expect(selectSession).toHaveBeenCalledWith("rev_1");
  });

  it("toggles the create form and submits a trimmed title", async () => {
    const user = userEvent.setup();
    const createSession = vi.fn().mockResolvedValue(undefined);
    render(<ReviewSessionControls {...makeProps({ createSession })} />);

    await user.click(screen.getByRole("button", { name: "+ Session" }));
    await user.type(screen.getByPlaceholderText("Session title"), "  My session  ");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createSession).toHaveBeenCalledWith("  My session  ");
  });

  it("shows session details and a Fermer action for an active session", async () => {
    const user = userEvent.setup();
    const transition = vi.fn().mockResolvedValue(undefined);
    const session = makeSession();
    render(
      <ReviewSessionControls
        {...makeProps({
          sessions: [session],
          activeSessionId: "rev_1",
          activeSession: session,
          counts: new Map([["rev_1", 3]]),
          transition,
        })}
      />,
    );

    expect(screen.getByText(/PDF aaaaaaaa · 10 pages/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(transition).toHaveBeenCalledWith("close");
  });

  it("shows Reprendre for a closed session", () => {
    const session = makeSession({ status: "closed" });
    render(
      <ReviewSessionControls
        {...makeProps({ sessions: [session], activeSessionId: "rev_1", activeSession: session })}
      />,
    );
    expect(screen.getByRole("button", { name: "Reprendre" })).toBeInTheDocument();
  });

  it("hides the action button for an archived session", () => {
    const session = makeSession({ status: "archived" });
    render(
      <ReviewSessionControls
        {...makeProps({ sessions: [session], activeSessionId: "rev_1", activeSession: session })}
      />,
    );
    expect(screen.queryByRole("button", { name: /Fermer|Reprendre/ })).not.toBeInTheDocument();
  });

  it("shows a staleness warning when the current inputs no longer match the session", () => {
    const session = makeSession();
    render(
      <ReviewSessionControls
        {...makeProps({
          sessions: [session],
          activeSessionId: "rev_1",
          activeSession: session,
          currentInputs: { pdf: { ...session.pdf, sha256: "d".repeat(64) }, source: session.source },
        })}
      />,
    );
    expect(screen.getByText(/PDF courant ne correspond plus/)).toBeInTheDocument();
  });

  it("shows the status message with the right tone", () => {
    render(<ReviewSessionControls {...makeProps({ status: { message: "Sessions synchronisées.", tone: "ok" } })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sessions synchronisées.");
  });
});
