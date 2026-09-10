/**
 * Pi provider, built on the official `@earendil-works/pi-coding-agent` SDK
 * (the same package that ships the `pi` CLI binary), not on a spawned
 * subprocess talking JSONL like Plannotator's `pi-sdk-node.ts`.
 *
 * `noTools: "builtin"` disables Pi's own file/shell tools; combined with the
 * `tools` allowlist, Pi can only call the three scoped functions from T03
 * (`read_file`/`edit_file`/`rebuild`) — the same technical scoping
 * guarantee as the Claude Agent SDK provider, not just a prompt
 * instruction. See _factory/epic-pdf-review-agent-tools/tasks-plan.md (T04)
 * for the full rationale.
 *
 * `context` is expected to already be the fully-built system prompt string;
 * turning `PdfReviewContext` into that string is T05's job when this
 * provider is wired into `/__chat`.
 */
import {
  createAgentSession,
  defineTool,
  ModelRuntime,
  SessionManager,
  type AgentSessionEvent,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { BaseSession } from "../base-session.js";
import { registerProviderFactory } from "../provider.js";
import { editFileTool, gitDiffTool, gitLogTool, readFileTool, rebuildTool, type ToolContext } from "../tools.js";
import type {
  AIMessage,
  AIProvider,
  AIProviderCapabilities,
  CreateSessionOptions,
  PiCodingAgentConfig,
} from "../types.js";

const PROVIDER_NAME = "pi-coding-agent";
const TOOL_NAMES = ["read_file", "edit_file", "rebuild", "git_log", "git_diff"] as const;

/** Shared with runtime.ts, which greps the rebuild tool_result text for this to decide whether to write a session recap file (T05b). */
export const REBUILD_SUCCEEDED_PREFIX = "Rebuild succeeded";
export const REBUILD_FAILED_PREFIX = "Rebuild failed";

export function buildCustomTools(repoRoot: string, bookRoot?: string, proposalLifecycle?: ToolContext["proposalLifecycle"]): ToolDefinition[] {
  const toolContext = (signal: AbortSignal | undefined): ToolContext => ({
    repoRoot,
    ...(bookRoot ? { bookRoot } : {}),
    ...(proposalLifecycle ? { proposalLifecycle } : {}),
    ...(signal ? { signal } : {}),
  });

  return [
    defineTool({
      name: "read_file",
      label: "Read file",
      description: "Read a file inside the allowed manuscript/publication scope.",
      parameters: Type.Object({
        path: Type.String({ description: "Path relative to the repository root." }),
      }),
      async execute(_toolCallId, params, signal) {
        const { content } = await readFileTool({ path: params.path }, toolContext(signal));
        return { content: [{ type: "text", text: content }], details: undefined };
      },
    }),
    defineTool({
      name: "edit_file",
      label: "Edit file",
      description:
        "Replace an exact, unique occurrence of oldString with newString in an allowed file. " +
        "Fails if oldString is missing or found more than once.",
      parameters: Type.Object({
        path: Type.String({ description: "Path relative to the repository root." }),
        oldString: Type.String({ description: "Exact text to replace; must occur exactly once." }),
        newString: Type.String({ description: "Replacement text." }),
      }),
      async execute(_toolCallId, params, signal) {
        const result = await editFileTool(params, toolContext(signal));
        return { content: [{ type: "text", text: `Edited ${result.path}.` }], details: undefined };
      },
    }),
    defineTool({
      name: "rebuild",
      label: "Rebuild the PDF",
      description: "Regenerate book.pdf and source-map.json from the current manuscript state.",
      parameters: Type.Object({}),
      async execute(_toolCallId, _params, signal) {
        const result = await rebuildTool({}, toolContext(signal));
        const status = result.returncode === 0 ? REBUILD_SUCCEEDED_PREFIX : REBUILD_FAILED_PREFIX;
        return {
          content: [
            {
              type: "text",
              text: `${status} (return code ${result.returncode}, ${result.elapsedMs}ms).\n${result.stdout}${result.stderr}`,
            },
          ],
          details: undefined,
        };
      },
    }),
    defineTool({
      name: "git_log",
      label: "Git log",
      description:
        "List recent commits touching the allowed manuscript/publication scope " +
        "(read-only — cannot see or affect anything outside that scope).",
      parameters: Type.Object({
        maxCount: Type.Optional(Type.Number({ description: "Maximum number of commits to return (default 20, capped at 100)." })),
      }),
      async execute(_toolCallId, params) {
        const { entries } = await gitLogTool(params, toolContext(undefined));
        const text = entries.length
          ? entries.map((entry) => `${entry.hash.slice(0, 12)}  ${entry.date}  ${entry.subject}`).join("\n")
          : "Aucun commit ne touche ce périmètre.";
        return { content: [{ type: "text", text }], details: undefined };
      },
    }),
    defineTool({
      name: "git_diff",
      label: "Git diff",
      description:
        "Show the diff of a commit, or of the current uncommitted state against HEAD, " +
        "restricted to the allowed manuscript/publication scope (read-only).",
      parameters: Type.Object({
        ref: Type.Optional(Type.String({ description: "Commit hash/ref to show; omit for the current uncommitted diff." })),
        path: Type.Optional(Type.String({ description: "Restrict to one allowed file instead of the whole scope." })),
      }),
      async execute(_toolCallId, params) {
        const { diff } = await gitDiffTool(params, toolContext(undefined));
        return { content: [{ type: "text", text: diff || "Aucune différence." }], details: undefined };
      },
    }),
  ];
}

export class PiCodingAgentProvider implements AIProvider<string> {
  readonly name = PROVIDER_NAME;
  readonly capabilities: AIProviderCapabilities = {
    fork: false,
    resume: false,
    streaming: true,
    tools: true,
  };

  private readonly config: PiCodingAgentConfig;
  private readonly modelRuntime: Promise<ModelRuntime>;

  constructor(config: PiCodingAgentConfig) {
    this.config = config;
    this.modelRuntime = ModelRuntime.create({
      ...(config.agentDir ? { authPath: `${config.agentDir}/auth.json`, modelsPath: `${config.agentDir}/models.json` } : {}),
      refreshOnCreate: false,
    });
  }

  async getModelCatalog(): Promise<ReadonlyArray<NonNullable<AIProvider<string>["models"]>[number]>> {
    const runtime = await this.modelRuntime;
    const models = (await runtime.getAvailable()).filter((model) => model.provider !== "openai-codex");
    return models.map((model) => ({
      id: `${model.provider}/${model.id}`,
      label: `${model.name ?? model.id} (${model.provider})`,
      default: `${model.provider}/${model.id}` === this.config.model || (this.config.model === undefined && model === models[0]),
      reasoningEfforts: model.reasoning
        ? [{ id: "auto", label: "Auto" }, ...["low", "medium", "high"].map((id) => ({ id, label: id.charAt(0).toUpperCase() + id.slice(1) }))]
        : [{ id: "auto", label: "Auto" }],
      defaultReasoningEffort: "medium",
    }));
  }

  async createSession(options: CreateSessionOptions<string>): Promise<PiCodingAgentSession> {
    const cwd = options.cwd ?? this.config.cwd ?? process.cwd();
    const runtime = await this.modelRuntime;
    const requestedModel = options.model ?? this.config.model;
    const separator = requestedModel?.indexOf("/") ?? -1;
    const providerId = separator >= 0 ? requestedModel!.slice(0, separator) : undefined;
    const modelId = separator >= 0 ? requestedModel!.slice(separator + 1) : undefined;
    const selectedModel = requestedModel && providerId && modelId
      ? runtime.getModel(providerId, modelId)
      : (await runtime.getAvailable())[0];
    if (requestedModel && !selectedModel) throw new Error(`Pi model is unavailable: ${requestedModel}`);
    const thinkingLevel = options.reasoningEffort && options.reasoningEffort !== "auto"
      ? options.reasoningEffort === "minimal" || options.reasoningEffort === "xhigh" ? "high" : options.reasoningEffort
      : undefined;
    const { session } = await createAgentSession({
      cwd,
      ...(this.config.agentDir ? { agentDir: this.config.agentDir } : {}),
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(thinkingLevel ? { thinkingLevel } : {}),
      modelRuntime: runtime,
      noTools: "builtin",
      tools: [...TOOL_NAMES],
      customTools: buildCustomTools(
        options.toolContext?.repoRoot ?? this.config.cwd ?? cwd,
        options.toolContext?.bookRoot ?? cwd,
        options.toolContext?.proposalLifecycle,
      ),
      sessionManager: SessionManager.inMemory(),
    });
    return new PiCodingAgentSession(session, options.context);
  }

  async forkSession(): Promise<never> {
    throw new Error("Pi does not support session forking.");
  }

  async resumeSession(): Promise<never> {
    throw new Error("Pi does not support session resuming (in-memory sessions only).");
  }

  dispose(): void {
    // Sessions are in-memory; there is no shared process/handle to release here.
  }
}

type AgentSession = Awaited<ReturnType<typeof createAgentSession>>["session"];

class PiCodingAgentSession extends BaseSession {
  constructor(
    private readonly session: AgentSession,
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

    const queue: AIMessage[] = [];
    let wake: (() => void) | null = null;
    let done = false;

    const push = (message: AIMessage) => {
      queue.push(message);
      wake?.();
    };
    const finish = () => {
      done = true;
      wake?.();
    };

    const unsubscribe = this.session.subscribe((event: AgentSessionEvent) => {
      const mapped = mapPiCodingAgentEvent(event, this.id);
      for (const message of mapped) push(message);
      if (event.type === "agent_end") finish();
    });

    try {
      this._firstQuerySent = true;
      const promptPromise = this.session.prompt(effectivePrompt).catch((error: unknown) => {
        push({
          type: "error",
          error: error instanceof Error ? error.message : String(error),
          code: "pi_prompt_rejected",
        });
        finish();
      });

      try {
        while (!done || queue.length > 0) {
          if (queue.length > 0) {
            yield queue.shift()!;
          } else {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            wake = null;
          }
        }
      } finally {
        await promptPromise;
      }
    } finally {
      unsubscribe();
      this.endQuery(gen);
    }
  }

  abort(): void {
    void this.session.abort();
    super.abort();
  }
}

/** Our own tools resolve to `{ content: [{ type: "text", text }], details? }` (AgentToolResult). */
function extractResultText(result: unknown): string {
  if (result == null) return "";
  if (typeof result === "string") return result;
  if (typeof result === "object" && result !== null && "content" in result) {
    const content = (result as { content?: unknown }).content;
    if (Array.isArray(content)) {
      return content
        .map((block) => (typeof block === "object" && block !== null && "text" in block ? String((block as { text: unknown }).text) : ""))
        .join("\n");
    }
  }
  return JSON.stringify(result);
}

/**
 * Map an AgentSession event (from `session.subscribe()`) to our AIMessage
 * union. Mirrors the shape of Plannotator's `mapPiEvent`, adapted to the
 * SDK's in-process event names instead of the JSONL wire protocol's.
 */
export function mapPiCodingAgentEvent(event: AgentSessionEvent, sessionId: string): AIMessage[] {
  switch (event.type) {
    case "message_update": {
      const ame = event.assistantMessageEvent;
      if (ame.type === "text_delta") {
        return [{ type: "text_delta", delta: ame.delta }];
      }
      return [];
    }
    case "message_end": {
      const message = event.message;
      if (message.role === "assistant" && message.stopReason === "error") {
        return [{
          type: "error",
          error: message.errorMessage ?? "Pi could not get a response from the selected model.",
          code: "provider_error",
        }];
      }
      return [];
    }
    case "tool_execution_start": {
      return [
        {
          type: "tool_use",
          toolName: event.toolName,
          toolInput: (event.args as Record<string, unknown>) ?? {},
          toolUseId: event.toolCallId,
        },
      ];
    }
    case "tool_execution_end": {
      const resultStr = extractResultText(event.result);
      return [
        {
          type: "tool_result",
          toolUseId: event.toolCallId,
          result: event.isError ? `[Error] ${resultStr || "Tool execution failed"}` : resultStr,
        },
      ];
    }
    case "agent_end":
      return [{ type: "result", sessionId, success: true }];
    default:
      return [];
  }
}

registerProviderFactory(PROVIDER_NAME, async (config) => new PiCodingAgentProvider(config as PiCodingAgentConfig));
