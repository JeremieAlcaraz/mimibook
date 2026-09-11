/**
 * Thin React binding around `createPdfReviewChat` (T12) — the framework
 * glue `@jeremie/chat-client`'s `ObservableChat` deliberately leaves to its
 * caller (it exposes a plain `onChange` callback, not a hook). Mirrors what
 * a framework package like `@ai-sdk/react`'s `useChat` would provide, sized
 * to what `DocumentAIChatPanel` actually needs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileUIPart, UIMessage } from "ai";
import {
  createPdfReviewChat,
  type ObservableChatSnapshot,
  type PdfReviewChatResource,
  type PdfReviewChatSettings,
} from "../lib/chatClient";

export interface UseChatOptions {
  api?: string;
  getResource: () => PdfReviewChatResource | Promise<PdfReviewChatResource>;
  getSettings?: () => PdfReviewChatSettings;
  getProposalId?: () => string | undefined;
  /** Called once when an agent rebuild tool reports a successful PDF rebuild. */
  onRebuildSuccess?: (output: unknown) => void;
}

export interface UseChatResult {
  messages: readonly UIMessage[];
  status: ObservableChatSnapshot<UIMessage>["status"];
  error: Error | undefined;
  sendMessage: (text: string, visualFile?: FileUIPart) => void;
  stop: () => void;
}

const INITIAL_SNAPSHOT: ObservableChatSnapshot<UIMessage> = {
  status: "ready",
  error: undefined,
  messages: [],
};

export function useChat({ api, getResource, getSettings, getProposalId, onRebuildSuccess }: UseChatOptions): UseChatResult {
  const getResourceRef = useRef(getResource);
  getResourceRef.current = getResource;
  const getSettingsRef = useRef(getSettings);
  getSettingsRef.current = getSettings;
  const getProposalIdRef = useRef(getProposalId);
  getProposalIdRef.current = getProposalId;
  const onRebuildSuccessRef = useRef(onRebuildSuccess);
  onRebuildSuccessRef.current = onRebuildSuccess;
  const handledRebuildCallsRef = useRef(new Set<string>());

  const [snapshot, setSnapshot] = useState<ObservableChatSnapshot<UIMessage>>(INITIAL_SNAPSHOT);

  const handleSnapshot = useCallback((next: ObservableChatSnapshot<UIMessage>) => {
    setSnapshot(next);
    for (const message of next.messages) {
      if (message.role !== "assistant") continue;
      for (const part of message.parts) {
        const toolPart = part as unknown as {
          type?: string;
          toolName?: string;
          toolCallId?: string;
          state?: string;
          output?: unknown;
        };
        const toolName = toolPart.type === "dynamic-tool"
          ? toolPart.toolName
          : toolPart.type?.startsWith("tool-")
            ? toolPart.type.slice("tool-".length)
            : undefined;
        if (toolName !== "rebuild" || toolPart.state !== "output-available" || !toolPart.toolCallId) continue;
        const outputText = typeof toolPart.output === "string"
          ? toolPart.output
          : JSON.stringify(toolPart.output ?? "");
        if (!outputText.includes("Rebuild succeeded") || handledRebuildCallsRef.current.has(toolPart.toolCallId)) continue;
        handledRebuildCallsRef.current.add(toolPart.toolCallId);
        onRebuildSuccessRef.current?.(toolPart.output);
      }
    }
  }, []);

  const chat = useMemo(
    () =>
      createPdfReviewChat({
        api,
        getResource: () => getResourceRef.current(),
        getSettings: () => getSettingsRef.current?.(),
        getProposalId: () => getProposalIdRef.current?.(),
        onChange: handleSnapshot,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getResource intentionally excluded: read via getResourceRef so a new inline callback each render doesn't recreate the chat client (and its message history) from scratch.
    [api, handleSnapshot],
  );

  useEffect(() => {
    return () => {
      void chat.stop();
    };
  }, [chat]);

  const sendMessage = useCallback(
    (text: string, visualFile?: FileUIPart) => {
      void chat.sendMessage(visualFile ? { text, files: [visualFile] } : { text });
    },
    [chat],
  );

  const stop = useCallback(() => {
    void chat.stop();
  }, [chat]);

  return { messages: snapshot.messages, status: snapshot.status, error: snapshot.error, sendMessage, stop };
}
