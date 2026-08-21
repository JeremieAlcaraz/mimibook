# PDF Review chat — agentic tool scope and safety model

Status as of epic #107 (`epic/107-pdf-review-agent-tools`): T01-T05b, T07,
T08 delivered here; T06 (UI permission cards + provider picker) lives on
`epic/87-pdf-review-plannotator-ui`, where the chat panel itself was built
(T12). This document covers the backend contract — what a session can and
cannot do, and why — not the UI.

## Lineage

`/__chat` used to be deliberately read-only (`epic/45-pdf-review-contextual-chat`,
PR #60): adapter id `"pdf-review-read-only"`, `tools: {}`, a system prompt
that explicitly told the model it had no write/rebuild capability. See
`docs/agent-tools-baseline.md` for the exact frozen snapshot of that
contract. This epic replaces it with real edit + rebuild tools, while
keeping every constraint the selected book's active review-phase governance
already requires (`<book-root>/project/workflows.md`, "Phase active : review"
— implemented here from a second surface: the embedded chat, alongside the
terminal-session path that already worked).

## The five tools (`src/ai/tools.ts`)

| Tool | What it does | Read/write |
| --- | --- | --- |
| `read_file` | Read one file inside the allowed scope | read |
| `edit_file` | Exact, unique `oldString` → `newString` replacement | write |
| `rebuild` | Regenerate `book.pdf`/`source-map.json` | write (build output only) |
| `git_log` | List commits touching the allowed scope (T05b) | read |
| `git_diff` | Diff a commit or the uncommitted state, scoped (T05b) | read |

**Allowlist**, enforced in code, checked on the *resolved* absolute path
(never the raw input string, so a traversal attempt is caught after
normalization):
- `<book-root>/manuscript/chapters/*.md`
- `<book-root>/publication/reader.typ`

Review Core may expose these files through the stable logical `book/...`
namespace in source maps and legacy fixture payloads. That namespace is not a
filesystem fallback: when `bookRoot` is selected, resolution stays inside that
book.

`edit_file` fails loudly — never guesses — if `oldString` is missing or
found more than once in the target file; it never rewrites a whole file.
`git_log`/`git_diff` are always invoked with a `--` pathspec restricted to
the same two locations, so they can't leak information about the rest of
the repository; `git_diff`'s optional `ref` is validated against a strict
character set and rejected outright if it starts with `-`, so it can never
be smuggled in as a `git` flag.

**No commit/push tool exists.** This is the actual boundary between "the
agent edits" and "the human commits" — enforced by the tool's absence, not
by a prompt instruction that could be ignored or hallucinated past. A human
reviews `git diff`/`git status` and commits manually, every time.

## The three providers

| Provider | Package | Scoping guarantee | Status |
| --- | --- | --- | --- |
| Pi (default) | `@earendil-works/pi-coding-agent` | `noTools:"builtin"` + allowlist + `customTools` = the five tools above. Pi's own file/shell tools are disabled entirely. | Built, not yet wired into `/__chat` as selectable (T06) |
| Claude | `@anthropic-ai/claude-agent-sdk` | `tools: []` disables every built-in tool; an in-process MCP server (`createSdkMcpServer`) exposes only the five tools, auto-approved via `allowedTools` (no permission prompt — consistent with Pi; T06 will add visible permission cards uniformly once built). | Built, not yet wired |
| Codex | `@openai/codex-sdk` | **Reduced scope, deliberate.** No verified way to disable Codex's own built-in tools while keeping custom ones, so it doesn't get the five tools at all. `sandboxMode: "read-only"` instead — a real OS/CLI-level guarantee that it cannot write anything. Read-only: can answer questions, cannot edit or rebuild. | Built, not yet wired |

OpenCode is explicitly excluded (user decision, not evaluated).

Pi is genuinely the odd one architecturally: Plannotator's own Pi
integration (`pi-sdk-node.ts`) spawns the `pi` CLI as a subprocess over
JSONL and has **no** tool restriction at all — it keeps its own file/shell
tools and never emits a permission request, unlike Claude/Codex/OpenCode in
Plannotator's own code (verified by grep). This epic's Pi provider
deliberately does not copy that: it uses the official in-process SDK
instead, specifically so Pi gets the same real scoping guarantee as Claude.
See issue #114 for the full writeup of that decision.

## What's stateless, and what survives a closed tab or a restart

Every `/__chat` request creates a **fresh** session — no session is kept
alive across HTTP requests. Continuity while a browser tab stays open comes
from the client resending the full conversation each time; `runtime.ts`
folds prior text *and* prior tool calls/results back into one prompt
string, so the provider is told what already happened rather than needing
to remember it itself.

This was a deliberate choice over building real cross-request session
persistence: a long-lived session risks trusting stale memory over the
actual file state (especially since the human may edit files outside the
chat between turns), and persistence infrastructure is disproportionate for
a review-chat's short, page-scoped conversations.

Beyond a single browser tab (tab closed, server restarted), nothing tries
to resume the live conversation. Instead:
- **Git itself is the durable record.** Every kept change is a normal
  commit with a message — `git log`/`git diff` (available to the agent
  as tools) already answer "what changed and when" without any new
  infrastructure.
- **A short recap file** is written to
  `book/editorial/chat-sessions/<date>-<slug>-<timestamp>.md` after every
  chat-triggered `rebuild` that succeeds (never after a failed one):
  the original request, the files touched, and the rebuild result. Mirrors
  the existing annotation-batch "application report" pattern
  (`book/editorial/annotation-batches/`).

A future conversation can therefore ask "what did we do last time on
chapter 3?" and get an answer grounded in real history, without resending
an arbitrarily-capped transcript on every message.

## Explicitly out of scope for this epic

- **Visual (WebP page screenshot) context is not forwarded to any
  provider.** `AISession.query()` (T02's contract, shared by all three
  providers) only takes a plain string prompt. A chat request with visual
  context enabled now fails with a clear validation error instead of being
  silently dropped.
- **Fork/resume session support.** All three providers throw explicitly
  rather than silently no-op.
- **Permission-card UI.** Exists in Plannotator's own
  `DocumentAIChatPanel.tsx` and will be restored on `epic/87` (T06) as the
  visible layer on top of the guarantees documented above — the scoping
  itself does not depend on that UI existing.
