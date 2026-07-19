import {
  ObservableChat,
  createPortableChatTransport,
} from "@jeremie/chat-client";

export const pdfReviewChatClient = Object.freeze({
  ObservableChat,
  createPortableChatTransport,
});

declare global {
  interface Window {
    pdfReviewChatClient?: typeof pdfReviewChatClient;
  }
}

if (typeof window !== "undefined") {
  window.pdfReviewChatClient = pdfReviewChatClient;
}
