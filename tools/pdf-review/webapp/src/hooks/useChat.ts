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

export function useChat({ api, getResource, getSettings }: UseChatOptions): UseChatResult {
  const getResourceRef = useRef(getResource);
  getResourceRef.current = getResource;
  const getSettingsRef = useRef(getSettings);
  getSettingsRef.current = getSettings;

  const [snapshot, setSnapshot] = useState<ObservableChatSnapshot<UIMessage>>(INITIAL_SNAPSHOT);

  const chat = useMemo(
    () =>
      createPdfReviewChat({
        api,
        getResource: () => getResourceRef.current(),
        getSettings: () => getSettingsRef.current?.(),
        onChange: setSnapshot,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getResource intentionally excluded: read via getResourceRef so a new inline callback each render doesn't recreate the chat client (and its message history) from scratch.
    [api],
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
