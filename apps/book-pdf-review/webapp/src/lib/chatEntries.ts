/**
 * Pairs the AI SDK's raw `UIMessage[]` (user/assistant turns) into
 * question/response entries for rendering — the shape Plannotator's own
 * `DocumentAIChatPanel.tsx` expects (`AIChatEntry`, from its
 * `useAIChat` hook). PDF Review's `/__chat` backend is a plain Q&A
 * stream (no tool calls, no multi-provider session), so this pairing is
 * PDF Review's own, simpler equivalent — not ported from anywhere, since
 * Plannotator's `useAIChat` solves a different (agentic, tool-calling)
 * problem this app doesn't have.
 */
import type { UIMessage } from "ai";

export interface ChatEntry {
  id: string;
  questionText: string;
  responseText: string;
  isStreaming: boolean;
  visualAttachment?: { url: string; filename?: string; mediaType: string };
  error?: string;
}

function extractText(message: UIMessage): string {
  return message.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function extractVisualAttachment(message: UIMessage): ChatEntry["visualAttachment"] {
  const part = message.parts.find((candidate) => candidate.type === "file");
  if (!part || part.type !== "file" || !part.url.startsWith("data:image/")) return undefined;
  return { url: part.url, filename: part.filename, mediaType: part.mediaType };
}

export function buildChatEntries(
  messages: readonly UIMessage[],
  status: string,
  error: Error | undefined,
): ChatEntry[] {
  const entries: ChatEntry[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (!message || message.role !== "user") continue;
    const next = messages[i + 1];
    const response = next?.role === "assistant" ? next : undefined;
    const isLastTurn = i === messages.length - 1 || i === messages.length - 2;
    const visualAttachment = extractVisualAttachment(message);
    entries.push({
      id: message.id,
      questionText: extractText(message),
      responseText: response ? extractText(response) : "",
      isStreaming: isLastTurn && (status === "submitted" || status === "streaming"),
      ...(visualAttachment ? { visualAttachment } : {}),
      error: isLastTurn && status === "error" ? error?.message || "Something went wrong." : undefined,
    });
  }
  return entries;
}
