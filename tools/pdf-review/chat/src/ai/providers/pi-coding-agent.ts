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
  SessionManager,
  type AgentSessionEvent,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { BaseSession } from "../base-session.js";
import { registerProviderFactory } from "../provider.js";
import { editFileTool, readFileTool, rebuildTool, type ToolContext } from "../tools.js";
import type {
  AIMessage,
  AIProvider,
  AIProviderCapabilities,
  CreateSessionOptions,
  PiCodingAgentConfig,
} from "../types.js";

const PROVIDER_NAME = "pi-coding-agent";
const TOOL_NAMES = ["read_file", "edit_file", "rebuild"] as const;

export function buildCustomTools(repoRoot: string): ToolDefinition[] {
  const toolContext = (signal: AbortSignal | undefined): ToolContext =>
    signal ? { repoRoot, signal } : { repoRoot };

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
        const status = result.returncode === 0 ? "succeeded" : "failed";
        return {
          content: [
            {
              type: "text",
              text: `Rebuild ${status} (return code ${result.returncode}, ${result.elapsedMs}ms).\n${result.stdout}${result.stderr}`,
            },
          ],
          details: undefined,
        };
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

  constructor(config: PiCodingAgentConfig) {
    this.config = config;
  }

  async createSession(options: CreateSessionOptions<string>): Promise<PiCodingAgentSession> {
    const cwd = options.cwd ?? this.config.cwd ?? process.cwd();
    const { session } = await createAgentSession({
      cwd,
      ...(this.config.agentDir ? { agentDir: this.config.agentDir } : {}),
      noTools: "builtin",
      tools: [...TOOL_NAMES],
      customTools: buildCustomTools(cwd),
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
