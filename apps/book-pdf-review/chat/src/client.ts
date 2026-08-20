import {
  ObservableChat,
  createPortableChatTransport,
  type ObservableChatSnapshot,
} from "@jeremie/chat-client";
import type { UIMessage } from "ai";

export type PdfReviewChatResource = {
  pageNumber: number;
  visibleText: string;
  selectedText: string;
  sourceBlockIds: string[];
  visualContext: {
    enabled: boolean;
    pages: Array<{
      pageNumber: number;
      mediaType: "image/webp";
      filename: string;
      width: number;
      height: number;
      bytes: number;
    }>;
  };
};

export type PdfReviewChatOptions = {
  api?: string;
  getResource: () => PdfReviewChatResource | Promise<PdfReviewChatResource>;
  onChange: (snapshot: ObservableChatSnapshot<UIMessage>) => void;
  onObserverError?: (error: unknown) => void;
  fetch?: typeof globalThis.fetch;
};

export function createPdfReviewChat({
  api = "/__chat",
  getResource,
  onChange,
  onObserverError,
  fetch,
}: PdfReviewChatOptions): ObservableChat<UIMessage> {
  return new ObservableChat({
    transport: createPortableChatTransport({
      api,
      resource: getResource,
      ...(fetch === undefined ? {} : { fetch }),
    }),
    onChange,
    ...(onObserverError === undefined ? {} : { onObserverError }),
  });
}

export const pdfReviewChatClient = Object.freeze({
  ObservableChat,
  createPortableChatTransport,
  createPdfReviewChat,
});

declare global {
  interface Window {
    pdfReviewChatClient?: typeof pdfReviewChatClient;
  }
}

if (typeof window !== "undefined") {
  window.pdfReviewChatClient = pdfReviewChatClient;
}
