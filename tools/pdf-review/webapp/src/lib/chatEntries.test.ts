import { describe, expect, it } from "vitest";
import { buildChatEntries } from "./chatEntries";
import type { UIMessage } from "ai";

function userMessage(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as UIMessage;
}

function assistantMessage(id: string, text: string): UIMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as UIMessage;
}

describe("buildChatEntries", () => {
  it("pairs a completed user/assistant turn", () => {
    const entries = buildChatEntries(
      [userMessage("u1", "What is this book about?"), assistantMessage("a1", "It's about attention.")],
      "ready",
      undefined,
    );
    expect(entries).toEqual([
      {
        id: "u1",
        questionText: "What is this book about?",
        responseText: "It's about attention.",
        isStreaming: false,
        error: undefined,
      },
    ]);
  });

  it("marks the last turn as streaming while no assistant reply exists yet", () => {
    const entries = buildChatEntries([userMessage("u1", "Hello?")], "submitted", undefined);
    expect(entries[0]?.isStreaming).toBe(true);
    expect(entries[0]?.responseText).toBe("");
  });

  it("marks the last turn as streaming while an assistant reply is still arriving", () => {
    const entries = buildChatEntries(
      [userMessage("u1", "Hello?"), assistantMessage("a1", "Partial...")],
      "streaming",
      undefined,
    );
    expect(entries[0]?.isStreaming).toBe(true);
    expect(entries[0]?.responseText).toBe("Partial...");
  });

  it("does not mark an earlier, already-completed turn as streaming", () => {
    const entries = buildChatEntries(
      [
        userMessage("u1", "First?"),
        assistantMessage("a1", "First answer."),
        userMessage("u2", "Second?"),
      ],
      "submitted",
      undefined,
    );
    expect(entries[0]?.isStreaming).toBe(false);
    expect(entries[1]?.isStreaming).toBe(true);
  });

  it("attaches the chat-level error to the last turn only", () => {
    const entries = buildChatEntries([userMessage("u1", "Hello?")], "error", new Error("boom"));
    expect(entries[0]?.error).toBe("boom");
    expect(entries[0]?.responseText).toBe("");
  });

  it("falls back to a generic error message when the error has none", () => {
    const entries = buildChatEntries([userMessage("u1", "Hello?")], "error", undefined);
    expect(entries[0]?.error).toBe("Something went wrong.");
  });

  it("ignores stray assistant messages with no preceding user message", () => {
    const entries = buildChatEntries([assistantMessage("a1", "Unprompted")], "ready", undefined);
    expect(entries).toEqual([]);
  });
});
