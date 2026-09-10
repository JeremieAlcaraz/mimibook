import type { ToolContext } from "./tools.js";

/**
 * Adapted from Plannotator (github.com/backnotprop/plannotator),
 * packages/ai/types.ts, licensed MIT OR Apache-2.0. See ../../NOTICE.md.
 *
 * Core types for a pluggable agent-provider layer — epic #107 (giving
 * PDF Review's chat real edit + rebuild tools, replacing the read-only
 * runtime from epic/45). Ported near-verbatim: this is a stable, generic
 * abstraction with no Plannotator-specific coupling once its own
 * `AIContext`/`PlanContext`/`CodeReviewContext`/`AnnotateContext` types are
 * removed — PDF Review has its own context shape (`PdfReviewContext`,
 * `../resources.ts`), so `CreateSessionOptions`/`AIProvider` are
 * parameterized over a generic `Context` instead of importing Plannotator's.
 */

// ---------------------------------------------------------------------------
// Messages — what streams back from the AI
// ---------------------------------------------------------------------------

export interface AITextMessage {
  type: "text";
  text: string;
}

export interface AITextDeltaMessage {
  type: "text_delta";
  delta: string;
}

export interface AIToolUseMessage {
  type: "tool_use";
  toolName: string;
  toolInput: Record<string, unknown>;
  toolUseId: string;
}

export interface AIToolResultMessage {
  type: "tool_result";
  toolUseId?: string;
  result: string;
}

export interface AIErrorMessage {
  type: "error";
  error: string;
  code?: string;
}

export interface AIResultMessage {
  type: "result";
  sessionId: string;
  success: boolean;
  /** The final text result (if success). */
  result?: string;
  /** Total cost in USD (if available). */
  costUsd?: number;
  /** Number of agentic turns used. */
  turns?: number;
}

export interface AIPermissionRequestMessage {
  type: "permission_request";
  requestId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  title?: string;
  displayName?: string;
  description?: string;
  toolUseId: string;
}

export interface AIUnknownMessage {
  type: "unknown";
  /** The raw message from the provider, for debugging/transparency. */
  raw: Record<string, unknown>;
}

export type AIMessage =
  | AITextMessage
  | AITextDeltaMessage
  | AIToolUseMessage
  | AIToolResultMessage
  | AIErrorMessage
  | AIResultMessage
  | AIPermissionRequestMessage
  | AIUnknownMessage;

// ---------------------------------------------------------------------------
// Session — a live conversation with the AI
// ---------------------------------------------------------------------------

export interface AISession {
  /** Unique identifier for this session. */
  readonly id: string;

  /**
   * The parent session this was forked from, if any.
   * Null for fresh sessions.
   */
  readonly parentSessionId: string | null;

  /**
   * Send a prompt and stream back messages.
   * The returned async iterable yields messages as they arrive.
   */
  query(prompt: string): AsyncIterable<AIMessage>;

  /**
   * Abort the current in-flight query.
   * Safe to call if no query is running (no-op).
   */
  abort(): void;

  /** Whether a query is currently in progress. */
  readonly isActive: boolean;

  /**
   * Respond to a permission request from the provider.
   * Called when the user approves or denies a tool use in the UI.
   */
  respondToPermission?(requestId: string, allow: boolean, message?: string): void;

  /**
   * Release any long-lived resources held by this session (e.g. a spawned
   * subprocess). Called when a session is evicted or removed. Optional —
   * providers without persistent resources omit it.
   */
  dispose?(): void;

  /**
   * Callback invoked when the real session ID is resolved from the provider.
   * Set by the session manager to remap its internal tracking key.
   */
  onIdResolved?: (oldId: string, newId: string) => void;
}

// ---------------------------------------------------------------------------
// Provider — the pluggable backend
// ---------------------------------------------------------------------------

export interface AIProviderCapabilities {
  /** Whether the provider supports forking from a parent session. */
  fork: boolean;
  /** Whether the provider supports resuming a prior session by ID. */
  resume: boolean;
  /** Whether the provider streams partial text deltas. */
  streaming: boolean;
  /** Whether the provider can execute tools (read files, search, etc.). */
  tools: boolean;
}

export interface CreateSessionOptions<Context = unknown> {
  /** The context (bounded PDF page/selection/source blocks) to seed the session with. */
  context: Context;
  /**
   * Working directory override for the agent session.
   * Falls back to the provider's configured cwd if omitted.
   */
  cwd?: string;
  /** Scoped file and proposal lifecycle context for custom tools. */
  toolContext?: ToolContext;
  /**
   * Model override. Provider-specific string.
   * Falls back to provider default if omitted.
   */
  model?: string;
  /**
   * Maximum agentic turns for the session.
   * Keeps inline chat cost-bounded.
   */
  maxTurns?: number;
  /**
   * Maximum budget in USD for this session.
   */
  maxBudgetUsd?: number;
  /**
   * Reasoning effort level (Codex only).
   * Controls how much thinking the model does before responding.
   */
  reasoningEffort?: "auto" | "minimal" | "low" | "medium" | "high" | "xhigh";
}

/**
 * An AI provider implements the bridge between PDF Review and a specific
 * agent runtime. The provider is responsible for:
 *
 * 1. Creating new AI sessions seeded with review context
 * 2. Forking from parent agent sessions to maintain conversation history
 * 3. Streaming responses back as AIMessage events
 *
 * Providers are registered by name and selected at runtime (T04/T07/T08:
 * "claude-agent-sdk", "pi-sdk", "codex-sdk").
 */
export interface AIProvider<Context = unknown> {
  /** Unique name for this provider (e.g. "claude-agent-sdk"). */
  readonly name: string;

  /** What this provider can do. */
  readonly capabilities: AIProviderCapabilities;

  /** Available models for this provider. */
  readonly models?: ReadonlyArray<{
    id: string;
    label: string;
    default?: boolean;
    /** Reasoning-effort options this model supports (provider-reported). */
    reasoningEfforts?: ReadonlyArray<{ id: string; label: string }>;
    /** The model's default reasoning effort. */
    defaultReasoningEffort?: string;
  }>;
  /** Optional async catalog for providers whose models come from local auth/config. */
  getModelCatalog?(): Promise<ReadonlyArray<NonNullable<AIProvider<Context>["models"]>[number]>>;

  /**
   * Create a fresh session (no parent history).
   * Context is injected via the system prompt.
   */
  createSession(options: CreateSessionOptions<Context>): Promise<AISession>;

  /**
   * Fork from a parent agent session, inheriting its conversation history.
   *
   * Providers that don't support real forking MUST throw. Callers check
   * `capabilities.fork` before calling this.
   */
  forkSession(options: CreateSessionOptions<Context>): Promise<AISession>;

  /**
   * Resume a previously created session by its ID.
   * If the provider doesn't support resuming, this should throw.
   */
  resumeSession(sessionId: string): Promise<AISession>;

  /**
   * Clean up any resources held by the provider.
   * Called when the server shuts down.
   */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Provider configuration
// ---------------------------------------------------------------------------

/**
 * Configuration passed to a provider factory.
 * Each provider type may extend this with its own fields.
 */
export interface AIProviderConfig {
  /** Provider type identifier (matches AIProvider.name). */
  type: string;
  /** Working directory for the agent. */
  cwd?: string;
  /** Default model to use. */
  model?: string;
}

export interface ClaudeAgentSDKConfig extends AIProviderConfig {
  type: "claude-agent-sdk";
  /**
   * Permission mode for the underlying `query()` call. Defaults to
   * "default" — combined with disabling all built-in tools and only
   * auto-approving T03's scoped MCP tools (T07's provider implementation),
   * this means exactly those tools run without a permission prompt, and
   * nothing else exists to prompt for.
   */
  permissionMode?: "default" | "plan" | "bypassPermissions";
}

export interface CodexSDKConfig extends AIProviderConfig {
  type: "codex-sdk";
  /**
   * Sandbox mode controls what the Codex agent's own built-in tools can do.
   * Defaults to "read-only" (T08's deliberate scope decision): unlike Pi
   * (T04) and Claude (T07), this provider does not wire in T03's scoped
   * edit/rebuild tools — the Codex SDK has no equivalent of "disable all
   * built-in tools, only allow mine" that this codebase could verify, and
   * `workspace-write` would let Codex's own tools write anywhere under
   * `cwd`, not just the two allowed paths. "read-only" makes that
   * irrelevant: Codex can read and answer, but cannot write at all — a
   * real OS/CLI-level guarantee, not a prompt instruction.
   */
  sandboxMode?: "read-only" | "workspace-write" | "danger-full-access";
  /** Explicit path to the codex CLI binary (maps to the SDK's codexPathOverride). */
  codexExecutablePath?: string;
}

export interface PiCodingAgentConfig extends AIProviderConfig {
  type: "pi-coding-agent";
  /**
   * Global Pi config directory (models/auth). Defaults to the SDK's own
   * default (`~/.pi/agent`) so it reuses whatever the user already
   * configured for the `pi` CLI, rather than asking again.
   */
  agentDir?: string;
}
