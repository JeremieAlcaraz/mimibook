/**
 * Chat transport — reuses PDF Review's own real chat client
 * (`@jeremie/chat-client`, the same package `apps/book-pdf-review/chat/src/client.ts`
 * bundles for the legacy viewer) instead of hand-rolling a parser for the
 * AI SDK's UI Message Stream Protocol. Not from Plannotator: Plannotator's
 * chat is a separate agentic-assistant system with its own transport.
 *
 * `ObservableChat` (built on the public `ai` package's framework-neutral
 * `AbstractChat` + `DefaultChatTransport`) is the same "AI SDK chat, but a
 * plain onChange callback instead of a framework-specific hook" primitive
 * `chat/src/client.ts` uses — `hooks/useChat.ts` is this webapp's own thin
 * React binding around it.
 */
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

export type { ObservableChatSnapshot };

export type PdfReviewChatSettings = {
  provider: string;
  model: string;
  reasoning: "auto" | "minimal" | "low" | "medium" | "high" | "xhigh";
};

export type PdfReviewChatCapabilities = {
  chat: boolean;
  visual_input?: boolean;
  providers: Array<{
    id: string;
    label: string;
    models: Array<{ id: string; label: string; default?: boolean; reasoningEfforts?: Array<{ id: string; label: string }> }>;
    capabilities: { tools: boolean; streaming: boolean; fork: boolean; resume: boolean };
  }>;
};

export interface CreatePdfReviewChatOptions {
  api?: string;
  getResource: () => PdfReviewChatResource | Promise<PdfReviewChatResource>;
  onChange: (snapshot: ObservableChatSnapshot<UIMessage>) => void;
  onObserverError?: (error: unknown) => void;
  fetch?: typeof globalThis.fetch;
  getSettings?: () => PdfReviewChatSettings | undefined;
  getProposalId?: () => string | undefined;
}

export async function fetchPdfReviewChatCapabilities(api = "/__chat-capabilities"): Promise<PdfReviewChatCapabilities> {
  const response = await fetch(api);
  if (!response.ok) throw new Error(`Chat capabilities request failed (${response.status}).`);
  return response.json() as Promise<PdfReviewChatCapabilities>;
}

export function createPdfReviewChat({
  api = "/__chat",
  getResource,
  onChange,
  onObserverError,
  fetch,
  getSettings,
  getProposalId,
}: CreatePdfReviewChatOptions): ObservableChat<UIMessage> {
  return new ObservableChat({
    transport: createPortableChatTransport({
      api,
      resource: getResource,
      ...(fetch === undefined ? {} : { fetch }),
      prepareRequest: async () => {
        const settings = getSettings?.();
        const proposalId = getProposalId?.();
        return {
          body: {},
          headers: {
            ...(settings ? {
              "x-pdf-review-provider": settings.provider,
              "x-pdf-review-model": settings.model,
              "x-pdf-review-reasoning": settings.reasoning,
            } : {}),
            ...(proposalId ? { "x-mimibook-proposal-id": proposalId } : {}),
          },
        };
      },
    }),
    onChange,
    ...(onObserverError === undefined ? {} : { onObserverError }),
  });
}
