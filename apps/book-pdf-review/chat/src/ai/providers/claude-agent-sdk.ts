/**
 * Claude provider, built on the official `@anthropic-ai/claude-agent-sdk`.
 *
 * `tools: []` disables every one of Claude's own built-in tools (Read, Edit,
 * Write, Bash, ...); combined with `mcpServers` exposing only T03's scoped
 * functions and `allowedTools` auto-approving exactly those, Claude gets the
 * same technical scoping guarantee as Pi (T04) — it cannot reach anything
 * outside book/manuscript/chapters/*.md and book/publication/reader.typ, and
 * has no shell/commit/push capability by construction, not by instruction.
 *
 * Tool visibility (tool_use/tool_result) is emitted directly by our own
 * tool handlers via a push callback, not reverse-engineered from the SDK's
 * message stream — self-contained and doesn't depend on exactly how the SDK
 * happens to surface MCP tool calls in a given version.
 *
 * `context` is expected to already be the fully-built system prompt string,
 * same convention as the Pi provider (T04).
 */
import { createSdkMcpServer, query, tool, type Query } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import { BaseSession } from "../base-session.js";
import { registerProviderFactory } from "../provider.js";
import { editFileTool, gitDiffTool, gitLogTool, readFileTool, rebuildTool, type ToolContext } from "../tools.js";
import type {
  AIMessage,
  AIProvider,
  AIProviderCapabilities,
  ClaudeAgentSDKConfig,
  CreateSessionOptions,
} from "../types.js";

const PROVIDER_NAME = "claude-agent-sdk";
const MCP_SERVER_NAME = "pdfReview";
const TOOL_NAMES = ["read_file", "edit_file", "rebuild", "git_log", "git_diff"] as const;
const ALLOWED_MCP_TOOL_NAMES = TOOL_NAMES.map((name) => `mcp__${MCP_SERVER_NAME}__${name}`);

type PushEvent = (message: AIMessage) => void;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function runScopedTool<TInput>(
  toolName: string,
  input: TInput,
  push: PushEvent,
  execute: () => Promise<string>,
) {
  const toolUseId = crypto.randomUUID();
  push({ type: "tool_use", toolName, toolInput: input as Record<string, unknown>, toolUseId });
  try {
    const text = await execute();
    push({ type: "tool_result", toolUseId, result: text });
    return { content: [{ type: "text" as const, text }] };
  } catch (error) {
    const message = errorText(error);
    push({ type: "tool_result", toolUseId, result: `[Error] ${message}` });
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}

export function buildClaudeTools(repoRoot: string, push: PushEvent, scopedContext?: ToolContext) {
  const toolContext: ToolContext = scopedContext ?? { repoRoot };
  return [
    tool(
      "read_file",
      "Read a file inside the allowed manuscript/publication scope.",
      { path: z.string().describe("Path relative to the repository root.") },
      async (args) =>
        runScopedTool("read_file", args, push, async () => (await readFileTool(args, toolContext)).content),
    ),
    tool(
      "edit_file",
      "Replace an exact, unique occurrence of oldString with newString in an allowed file. " +
        "Fails if oldString is missing or found more than once.",
      {
        path: z.string().describe("Path relative to the repository root."),
        oldString: z.string().describe("Exact text to replace; must occur exactly once."),
        newString: z.string().describe("Replacement text."),
      },
      async (args) =>
        runScopedTool("edit_file", args, push, async () => `Edited ${(await editFileTool(args, toolContext)).path}.`),
    ),
    tool(
      "rebuild",
      "Regenerate book.pdf and source-map.json from the current manuscript state.",
      {},
      async (args) =>
        runScopedTool("rebuild", args, push, async () => {
          const result = await rebuildTool({}, toolContext);
          const status = result.returncode === 0 ? "Rebuild succeeded" : "Rebuild failed";
          return `${status} (return code ${result.returncode}, ${result.elapsedMs}ms).\n${result.stdout}${result.stderr}`;
        }),
    ),
    tool(
      "git_log",
      "List recent commits touching the allowed manuscript/publication scope (read-only).",
      { maxCount: z.number().optional().describe("Maximum number of commits to return (default 20, capped at 100).") },
      async (args) =>
        runScopedTool("git_log", args, push, async () => {
          const input = args.maxCount === undefined ? {} : { maxCount: args.maxCount };
          const { entries } = await gitLogTool(input, toolContext);
          return entries.length
            ? entries.map((entry) => `${entry.hash.slice(0, 12)}  ${entry.date}  ${entry.subject}`).join("\n")
            : "Aucun commit ne touche ce périmètre.";
        }),
    ),
    tool(
      "git_diff",
      "Show the diff of a commit, or of the current uncommitted state against HEAD, " +
        "restricted to the allowed manuscript/publication scope (read-only).",
      {
        ref: z.string().optional().describe("Commit hash/ref to show; omit for the current uncommitted diff."),
        path: z.string().optional().describe("Restrict to one allowed file instead of the whole scope."),
      },
      async (args) =>
        runScopedTool("git_diff", args, push, async () => {
          const input = {
            ...(args.ref === undefined ? {} : { ref: args.ref }),
            ...(args.path === undefined ? {} : { path: args.path }),
          };
          return (await gitDiffTool(input, toolContext)).diff || "Aucune différence.";
        }),
    ),
  ];
}

export class ClaudeAgentSDKProvider implements AIProvider<string> {
  readonly name = PROVIDER_NAME;
  readonly models = [{ id: "", label: "Provider default", default: true }];
  readonly capabilities: AIProviderCapabilities = {
    fork: false,
    resume: false,
    streaming: true,
    tools: true,
  };

  private readonly config: ClaudeAgentSDKConfig;

  constructor(config: ClaudeAgentSDKConfig) {
    this.config = config;
  }

  async createSession(options: CreateSessionOptions<string>): Promise<ClaudeAgentSDKSession> {
    const cwd = options.cwd ?? this.config.cwd ?? process.cwd();
    return new ClaudeAgentSDKSession(cwd, options.context, {
      ...this.config,
      ...(options.model === undefined ? {} : { model: options.model }),
    }, options.toolContext);
  }

  async forkSession(): Promise<never> {
    throw new Error("Claude Agent SDK forking is not supported in this cut.");
  }

  async resumeSession(): Promise<never> {
    throw new Error("Claude Agent SDK session resuming is not supported in this cut.");
  }

  dispose(): void {
    // Sessions spawn no long-lived process/handle beyond a single query() call.
  }
}

class ClaudeAgentSDKSession extends BaseSession {
  private activeQuery: Query | undefined;

  constructor(
    private readonly cwd: string,
    private readonly systemPrompt: string,
    private readonly config: ClaudeAgentSDKConfig,
    private readonly toolContext?: ToolContext,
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

    const queue: AIMessage[] = [];
    let wake: (() => void) | null = null;
    let done = false;
    const push: PushEvent = (message) => {
      queue.push(message);
      wake?.();
    };
    const finish = () => {
      done = true;
      wake?.();
    };

    const effectivePrompt = this._firstQuerySent ? prompt : `${this.systemPrompt}\n\n${prompt}`;
    const sdkQuery = query({
      prompt: effectivePrompt,
      options: {
        cwd: this.cwd,
        ...(this.config.model ? { model: this.config.model } : {}),
        tools: [],
        mcpServers: { [MCP_SERVER_NAME]: createSdkMcpServer({ name: MCP_SERVER_NAME, tools: buildClaudeTools(this.cwd, push, this.toolContext) }) },
        allowedTools: ALLOWED_MCP_TOOL_NAMES,
        permissionMode: this.config.permissionMode ?? "default",
      },
    });
    this.activeQuery = sdkQuery;

    const drain = (async () => {
      try {
        for await (const message of sdkQuery) {
          if (message.type === "assistant") {
            for (const block of message.message.content) {
              if (block.type === "text" && block.text) push({ type: "text_delta", delta: block.text });
            }
          } else if (message.type === "result") {
            push({ type: "result", sessionId: message.session_id, success: !message.is_error });
          }
        }
      } catch (error) {
        push({ type: "error", error: errorText(error), code: "provider_error" });
      } finally {
        finish();
      }
    })();

    this._firstQuerySent = true;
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
      await drain.catch(() => {});
      this.activeQuery = undefined;
      this.endQuery(gen);
    }
  }

  abort(): void {
    void this.activeQuery?.return?.(undefined);
    super.abort();
  }
}

registerProviderFactory(PROVIDER_NAME, async (config) => new ClaudeAgentSDKProvider(config as ClaudeAgentSDKConfig));
