/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ui/components/ai/DocumentAIChatPanel.tsx, licensed MIT OR
 * Apache-2.0. See ../../NOTICE.md.
 *
 * Simplified from the source, documented rather than silently dropped:
 * - No `AIProviderBar` (provider/model/reasoning-effort picker) — PDF
 *   Review's `/__chat` backend picks its own model server-side; there is
 *   no multi-provider selection surface in the legacy contract to port.
 * - No permission-request cards, no tool-call rendering — PDF Review's
 *   chat is a plain Q&A stream (`docs/legacy-viewer-contracts.md`'s "Chat
 *   tab — functional contract" describes send/stream/stop/convert-to-
 *   annotation only, nothing agentic). Both are real Plannotator features
 *   for its own coding-agent chat, not applicable here.
 * - Messages are `AIChatEntry`-shaped (question/response pairs) like the
 *   source, but built by `lib/chatEntries.ts` from the AI SDK's raw
 *   `UIMessage[]` (via `useChat`, T12) instead of Plannotator's own
 *   `useAIChat` — different chat runtimes, same rendering shape.
 *
 * Ported as-is: the empty state, streaming cursor, markdown rendering
 * (`lib/chatFormat.ts`), and the input composer (Cmd/Ctrl+Enter to send,
 * Stop button while streaming).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SparklesIcon } from "./ui/sparkles-icon";
import { OverlayScrollArea } from "./ui/overlay-scroll-area";
import { renderChatMarkdown } from "../lib/chatFormat";
import type { ChatEntry } from "../lib/chatEntries";
import type { PdfReviewChatCapabilities, PdfReviewChatSettings } from "../lib/chatClient";

const SUBMIT_HINT = /Mac/.test(navigator.userAgent) ? "⌘↵" : "Ctrl+Enter";
const DEFAULT_CHAT_SETTINGS: PdfReviewChatSettings = { provider: "pi-coding-agent", model: "", reasoning: "auto" };

export interface DocumentAIChatPanelProps {
  entries: ChatEntry[];
  isStreaming: boolean;
  /** What the next question will actually send — mirrors the legacy `#chatContext` card. */
  contextSummary: string;
  onAsk: (question: string) => void;
  onStop?: () => void;
  capabilities?: PdfReviewChatCapabilities;
  settings?: PdfReviewChatSettings;
  onSettingsChange?: (settings: PdfReviewChatSettings) => void;
  canAsk?: boolean;
  disabledHint?: string;
}

export function DocumentAIChatPanel({
  entries,
  isStreaming,
  contextSummary,
  onAsk,
  onStop,
  capabilities,
  settings,
  onSettingsChange,
  canAsk = true,
  disabledHint = "Créez une proposition avant de demander une correction…",
}: DocumentAIChatPanelProps) {
  const effectiveSettings = settings ?? DEFAULT_CHAT_SETTINGS;
  const updateSettings = onSettingsChange ?? (() => undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const latestResponseText = entries[entries.length - 1]?.responseText ?? "";

  useEffect(() => {
    const last = scrollRef.current?.querySelector("[data-ai-message]:last-child");
    last?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [entries.length, latestResponseText]);

  const handleSubmit = useCallback(() => {
    const question = input.trim();
    if (!question || !canAsk) return;
    onAsk(question);
    setInput("");
  }, [canAsk, input, onAsk]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <OverlayScrollArea className="min-h-0 flex-1">
        <div ref={scrollRef} className="space-y-3 p-2">
          {entries.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center px-4 text-center text-muted-foreground">
              <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-muted/50">
                <SparklesIcon className="size-5" />
              </div>
              <p className="text-xs">Ask about this document.</p>
            </div>
          ) : (
            entries.map((entry) => <ChatTurn key={entry.id} entry={entry} />)
          )}
        </div>
      </OverlayScrollArea>

      <div className="sticky bottom-0 z-10 bg-card shadow-[0_-8px_20px_-16px_hsl(var(--foreground)/0.5)]">
        <p className="border-t border-border/50 px-3 py-1.5 text-[10px] text-muted-foreground">
          {contextSummary}
        </p>

        <ChatControlBar
          capabilities={capabilities}
          settings={effectiveSettings}
          onSettingsChange={updateSettings}
        />

        <ChatInput
          value={input}
          onChange={setInput}
          onSubmit={handleSubmit}
          isStreaming={isStreaming}
          onStop={onStop}
          canAsk={canAsk}
          disabledHint={disabledHint}
        />
      </div>
    </div>
  );
}

const ChatTurn = memo(function ChatTurn({ entry }: { entry: ChatEntry }) {
  const rendered = useMemo(
    () => (entry.responseText ? renderChatMarkdown(entry.responseText) : null),
    [entry.responseText],
  );

  return (
    <div data-ai-message data-question-id={entry.id} className="flex flex-col gap-1.5">
      <div className="rounded-lg border border-transparent p-2.5 transition-colors hover:bg-muted/30">
        {entry.visualAttachment ? (
          <img
            src={entry.visualAttachment.url}
            alt="Captured PDF region sent to the agent"
            className="mb-2 max-h-44 max-w-full rounded-md border border-border/60 object-contain"
          />
        ) : null}
        <p className="whitespace-pre-wrap text-xs text-foreground/80">{entry.questionText}</p>
      </div>
      <div className="relative rounded-lg border border-border/50 bg-popover/50 p-2.5 transition-colors hover:bg-muted/30">
        {entry.error ? (
          <p className="text-xs text-destructive">{entry.error}</p>
        ) : entry.responseText ? (
          <div className="text-xs">
            {rendered}
            {entry.isStreaming ? <span className="ai-streaming-cursor ml-0.5 inline-block" /> : null}
          </div>
        ) : entry.isStreaming ? (
          <span className="text-xs text-muted-foreground">
            <span className="ai-streaming-cursor" /> Thinking...
          </span>
        ) : null}
      </div>
    </div>
  );
});

function PiIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 800 800" className={className} aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d="M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65Z" />
      <path fill="currentColor" d="M517.36 400H634.72V634.72H517.36Z" />
    </svg>
  );
}

function ProviderIcon({ providerId, className }: { providerId: string; className?: string }) {
  if (providerId === "pi-coding-agent") return <PiIcon className={className} />;
  if (providerId === "codex-sdk") return <span className={className} aria-hidden="true">✦</span>;
  if (providerId === "claude-agent-sdk") return <span className={className} aria-hidden="true">✺</span>;
  return null;
}

function ChatControlBar({
  capabilities,
  settings,
  onSettingsChange,
}: {
  capabilities?: PdfReviewChatCapabilities;
  settings: PdfReviewChatSettings;
  onSettingsChange: (settings: PdfReviewChatSettings) => void;
}) {
  const providers = capabilities?.providers ?? [];
  const provider = providers.find((item) => item.id === settings.provider) ?? providers[0];
  const models = provider?.models ?? [];
  const model = models.find((item) => item.id === settings.model) ?? models.find((item) => item.default) ?? models[0];
  const reasoningEfforts = model?.reasoningEfforts ?? [
    { id: "auto", label: "Auto" },
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
  ];

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-t border-border/50 px-2 py-1.5 text-xs">
      <div className="flex min-w-0 items-center gap-1.5 rounded-md bg-muted px-1.5 py-1">
        <ProviderIcon providerId={provider?.id ?? settings.provider} className="size-4 shrink-0 text-primary" />
        <select
          aria-label="AI provider"
          value={provider?.id ?? settings.provider}
        onChange={(event) => {
          const nextProvider = capabilities?.providers.find((item) => item.id === event.target.value);
          const nextModel = nextProvider?.models.find((item) => item.default) ?? nextProvider?.models[0];
          onSettingsChange({
            ...settings,
            provider: event.target.value,
            model: nextModel?.id ?? "",
            reasoning: "auto",
          });
        }}
          className="max-w-20 truncate bg-transparent pr-1 text-foreground outline-none focus:ring-1 focus:ring-primary/60"
        >
          {(providers.length ? providers : [{ id: settings.provider, label: settings.provider, models: [], capabilities: { tools: true, streaming: true, fork: false, resume: false } }]).map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
      </div>
      <select
        aria-label="AI model"
        value={model?.id ?? settings.model}
        onChange={(event) => onSettingsChange({ ...settings, model: event.target.value })}
        className="min-w-0 truncate rounded-md bg-muted px-2 py-1.5 text-foreground outline-none focus:ring-1 focus:ring-primary/60"
      >
        {(models.length ? models : [{ id: settings.model, label: settings.model || "Provider default" }]).map((item) => (
          <option key={item.id} value={item.id}>{item.label}</option>
        ))}
      </select>
      <select
        aria-label="AI reasoning"
        value={settings.reasoning}
        onChange={(event) => onSettingsChange({ ...settings, reasoning: event.target.value as PdfReviewChatSettings["reasoning"] })}
        className="max-w-24 truncate rounded-md bg-muted px-2 py-1.5 text-foreground outline-none focus:ring-1 focus:ring-primary/60"
      >
        {reasoningEfforts.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </div>
  );
}

function ChatInput({
  value,
  onChange,
  onSubmit,
  isStreaming,
  onStop,
  canAsk,
  disabledHint,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  isStreaming: boolean;
  onStop?: (() => void) | undefined;
  canAsk: boolean;
  disabledHint: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [value]);

  return (
    <div className="border-t border-border/50 p-2">
      <div className="flex items-end gap-1.5">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={canAsk ? "Ask about this document..." : disabledHint}
          rows={1}
          disabled={isStreaming || !canAsk}
          style={{ maxHeight: 120 }}
          className="flex-1 resize-none rounded-md bg-muted px-2.5 py-1.5 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-primary/50"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && !isStreaming && canAsk) {
              e.preventDefault();
              onSubmit();
            }
          }}
        />
        {isStreaming && onStop ? (
          <button
            type="button"
            onClick={onStop}
            title="Stop generating"
            aria-label="Stop generating"
            className="mb-px flex-shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <svg className="size-3.5" fill="currentColor" viewBox="0 0 24 24">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          </button>
        ) : (
          <button
            type="button"
            onClick={onSubmit}
            disabled={!value.trim() || !canAsk}
            title={`Send (${SUBMIT_HINT})`}
            aria-label="Send AI question"
            className="mb-px flex-shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
          >
            <svg className="size-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5"
              />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
