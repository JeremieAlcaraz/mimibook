import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useChat } from "./useChat";
import type { ObservableChatSnapshot } from "../lib/chatClient";
import type { UIMessage } from "ai";

const fakeChats: Array<{
  onChange: (snapshot: ObservableChatSnapshot<UIMessage>) => void;
  sendMessage: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  getProposalId?: () => string | undefined;
}> = [];

vi.mock("../lib/chatClient", () => ({
  createPdfReviewChat: vi.fn(({ onChange, getProposalId }: {
    onChange: (s: ObservableChatSnapshot<UIMessage>) => void;
    getProposalId?: () => string | undefined;
  }) => {
    const chat = {
      onChange,
      getProposalId,
      sendMessage: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined),
    };
    fakeChats.push(chat);
    return chat;
  }),
}));

describe("useChat", () => {
  it("starts with an empty, ready snapshot", () => {
    const { result } = renderHook(() => useChat({ getResource: vi.fn() }));
    expect(result.current.messages).toEqual([]);
    expect(result.current.status).toBe("ready");
    expect(result.current.error).toBeUndefined();
  });

  it("reflects snapshot updates pushed via onChange", () => {
    fakeChats.length = 0;
    const { result } = renderHook(() => useChat({ getResource: vi.fn() }));
    const chat = fakeChats[0];

    act(() => {
      chat?.onChange({ status: "streaming", error: undefined, messages: [{ id: "u1" } as UIMessage] });
    });

    expect(result.current.status).toBe("streaming");
    expect(result.current.messages).toHaveLength(1);
  });

  it("reports each successful agent rebuild tool call once", () => {
    fakeChats.length = 0;
    const onRebuildSuccess = vi.fn();
    renderHook(() => useChat({ getResource: vi.fn(), onRebuildSuccess }));
    const chat = fakeChats[0];
    const snapshot = {
      status: "ready" as const,
      error: undefined,
      messages: [{
        id: "a1",
        role: "assistant",
        parts: [{
          type: "dynamic-tool",
          toolName: "rebuild",
          toolCallId: "rebuild-1",
          state: "output-available",
          input: {},
          output: "Rebuild succeeded (return code 0).",
        }],
      } as UIMessage],
    };

    act(() => chat?.onChange(snapshot));
    act(() => chat?.onChange(snapshot));

    expect(onRebuildSuccess).toHaveBeenCalledTimes(1);
  });

  it("keeps the selected proposal available to the chat transport", () => {
    fakeChats.length = 0;
    let proposalId = "prp_first";
    const { rerender } = renderHook(() => useChat({ getResource: vi.fn(), getProposalId: () => proposalId }));
    const chat = fakeChats[0];
    expect(chat?.getProposalId?.()).toBe("prp_first");
    proposalId = "prp_second";
    rerender();
    expect(chat?.getProposalId?.()).toBe("prp_second");
  });

  it("delegates sendMessage and stop to the underlying chat", () => {
    fakeChats.length = 0;
    const { result } = renderHook(() => useChat({ getResource: vi.fn() }));
    const chat = fakeChats[0];

    act(() => result.current.sendMessage("hello"));
    expect(chat?.sendMessage).toHaveBeenCalledWith({ text: "hello" });

    act(() => result.current.stop());
    expect(chat?.stop).toHaveBeenCalledTimes(1);
  });

  it("stops the chat on unmount", () => {
    fakeChats.length = 0;
    const { unmount } = renderHook(() => useChat({ getResource: vi.fn() }));
    const chat = fakeChats[0];

    unmount();
    expect(chat?.stop).toHaveBeenCalledTimes(1);
  });
});
