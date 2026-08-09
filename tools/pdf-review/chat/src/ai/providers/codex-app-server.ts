/**
 * Codex provider, built on the official `@openai/codex-sdk`.
 *
 * Deliberately reduced scope relative to Pi (T04) and Claude (T07): this
 * provider does NOT wire in T03's scoped edit/rebuild tools. The Codex SDK
 * exposes no verified equivalent of Pi's `noTools:"builtin"` or Claude's
 * `tools: []` ("disable every built-in tool, only allow mine"), and its
 * `workspace-write` sandbox mode would let Codex's own built-in tools write
 * anywhere under `cwd` — not just book/manuscript/chapters/*.md and
 * book/publication/reader.typ. Building and verifying a real custom-tool
 * restriction for Codex (e.g. a standalone stdio MCP server) was judged
 * disproportionate for the lowest-priority provider (Pi default, Claude
 * second, Codex third — see spec.md).
 *
 * Instead: `sandboxMode: "read-only"` (default). Codex can read and answer
 * questions about the manuscript, but cannot write anything at all — a real
 * OS/CLI-level guarantee, not a prompt instruction. It has no edit/rebuild
 * capability in this cut. If real editing support is wanted later, it needs
 * its own follow-up task, not a silent scope-creep here.
 */
import { Codex, type Thread, type ThreadEvent } from "@openai/codex-sdk";

import { BaseSession } from "../base-session.js";
import { registerProviderFactory } from "../provider.js";
import type { AIMessage, AIProvider, AIProviderCapabilities, CodexSDKConfig, CreateSessionOptions } from "../types.js";

const PROVIDER_NAME = "codex-sdk";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function mapCodexEvent(event: ThreadEvent, sessionId: string): AIMessage[] {
  switch (event.type) {
    case "item.completed": {
      const item = event.item;
      if (item.type === "agent_message" && item.text) return [{ type: "text_delta", delta: item.text }];
      if (item.type === "error") return [{ type: "error", error: item.message, code: "provider_error" }];
      return [];
    }
    case "turn.completed":
      return [{ type: "result", sessionId, success: true }];
    case "turn.failed":
      return [{ type: "error", error: event.error.message, code: "provider_error" }];
    case "error":
      return [{ type: "error", error: event.message, code: "provider_error" }];
    default:
      return [];
  }
}

export class CodexSDKProvider implements AIProvider<string> {
  readonly name = PROVIDER_NAME;
  readonly models = [
    { id: "gpt-5.6-sol", label: "GPT-5.6 Sol", default: true, reasoningEfforts: [{ id: "auto", label: "Auto" }, { id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] },
    { id: "gpt-5.6-terra", label: "GPT-5.6 Terra", reasoningEfforts: [{ id: "auto", label: "Auto" }, { id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] },
  ];
  readonly capabilities: AIProviderCapabilities = {
    fork: false,
    resume: false,
    streaming: true,
    tools: false,
  };

  private readonly config: CodexSDKConfig;
  private readonly client: Codex;

  constructor(config: CodexSDKConfig) {
    this.config = config;
    this.client = new Codex({
      ...(config.codexExecutablePath ? { codexPathOverride: config.codexExecutablePath } : {}),
    });
  }

  async createSession(options: CreateSessionOptions<string>): Promise<CodexSDKSession> {
    const cwd = options.cwd ?? this.config.cwd ?? process.cwd();
    const thread = this.client.startThread({
      workingDirectory: cwd,
      sandboxMode: this.config.sandboxMode ?? "read-only",
      ...(options.model ?? this.config.model ? { model: options.model ?? this.config.model } : {}),
    });
    return new CodexSDKSession(thread, options.context);
  }

  async forkSession(): Promise<never> {
    throw new Error("Codex session forking is not supported in this cut.");
  }

  async resumeSession(): Promise<never> {
    throw new Error("Codex session resuming is not supported in this cut.");
  }

  dispose(): void {
    // Thread instances hold no long-lived process/handle beyond a single run.
  }
}

class CodexSDKSession extends BaseSession {
  private currentAbort: AbortController | undefined;

  constructor(
    private readonly thread: Thread,
    private readonly systemPrompt: string,
  ) {
    super({ parentSessionId: null });
  }

  async *query(prompt: string): AsyncIterable<AIMessage> {
    const started = this.startQuery();
    if (!started) {
      yield BaseSession.BUSY_ERROR;
      return;
    }
    const { gen } = started;

    const effectivePrompt = this._firstQuerySent ? prompt : `${this.systemPrompt}\n\n${prompt}`;
    const controller = new AbortController();
    this.currentAbort = controller;
    try {
      const { events } = await this.thread.runStreamed(effectivePrompt, { signal: controller.signal });
      this._firstQuerySent = true;
      if (typeof this.thread.id === "string") this.resolveId(this.thread.id);
      for await (const event of events) {
        for (const message of mapCodexEvent(event, this.id)) yield message;
      }
    } catch (error) {
      yield { type: "error", error: errorText(error), code: "provider_error" };
    } finally {
      this.currentAbort = undefined;
      this.endQuery(gen);
    }
  }

  abort(): void {
    this.currentAbort?.abort();
    super.abort();
  }
}

registerProviderFactory(PROVIDER_NAME, async (config) => new CodexSDKProvider(config as CodexSDKConfig));
