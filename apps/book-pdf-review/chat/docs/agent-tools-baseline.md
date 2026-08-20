# `/__chat` baseline before agentic tools (epic #107)

Frozen before touching anything, so later changes can be judged against what
actually existed — not a memory of it. All of this was delivered by
`epic/45-pdf-review-contextual-chat` (PR #60, merged) and is deliberate, not
an oversight: its spec states *"This is a review-phase assistant. It does
not restore autonomous writing, make implicit edits [...]"*.

## Runtime configuration (`src/runtime.ts`)

```ts
const adapter = defineChatAdapter<...>({
  id: "pdf-review-read-only",
  contextSchema: reviewContextSchema,
  buildSystemPrompt: buildReviewPrompt,
  tools: {},
});
```

- Adapter id is literally `"pdf-review-read-only"`.
- `tools: {}` — no tool is registered with the AI SDK adapter, at all.
- The system prompt (`buildReviewPrompt`) tells the model directly, in
  French: *"Tu conseilles et analyses uniquement. Tu ne modifies aucun
  fichier et tu ne prétends jamais avoir appliqué une correction. Aucun
  outil d'écriture, de patch, de rebuild ou de commande système ne t'est
  accessible. La phase active est review : l'humain déclenche les
  modifications et conserve la validation finale."*

## Test that guards this (`tests/runtime.test.mjs`)

```
test("review runtime prepares canonical read-only context without tools", ...)
```

Asserts:
- `prepared.tools` deep-equals `{}`
- `prepared.prepared.tools` deep-equals `{}`
- the system prompt matches `/phase active est review/` and
  `/Tu ne modifies aucun fichier/`
- the system prompt does **not** mention `book/manuscript/chapters` (no file
  paths leaked into the model's context beyond the bounded canonical
  source-block text already injected via `sourceBlocks`)

## What the chat resource already carries (unchanged by this epic)

`PdfReviewResource`/`PdfReviewContext` (`src/resources.ts`): `pageNumber`,
`visibleText` (≤6000 chars), `selectedText` (≤2000 chars), `sourceBlockIds`
(≤12, resolved server-side to full block text from `source-map.json`,
capped at 12000 chars total), optional bounded `visualContext` (one WebP
crop, ≤900×1200, ≤200KB). This bounded-context contract is exactly what
T12 of `epic/87-pdf-review-plannotator-ui` already ported into the webapp
(`lib/visibleContext.ts`) and is **not** touched by this epic — only what
happens *after* the model has this context (whether it can act on it)
changes.

## What already exists and is reused, not rebuilt

- `defaultRebuildCommand()` / `runWorkerProcess()` (`src/python-worker.ts`)
  — already spawns `scripts/rebuild_pdf.py` for the `POST /__rebuild` route.
  The new `rebuild` tool (T03) calls the same functions, not a new
  mechanism.
- `inside(parent, candidate)` (`src/resources.ts`) — the path-containment
  check already used to keep canonical source blocks inside
  `book/manuscript/chapters/`. The new file-edit tool's allowlist (T03)
  reuses this same helper for `book/manuscript/chapters/*.md` and
  `book/publication/reader.typ`.

## Baseline check results (recorded before any change)

```
pnpm --dir apps/book-pdf-review/chat run typecheck   # clean
pnpm --dir apps/book-pdf-review/chat run test        # 93/93 passing
```

Anything this epic changes about `tools: {}`, the system prompt, or
`runtime.test.mjs`'s assertions is a deliberate, tracked change (T05) —
compare against this document, not against a re-reading of history.
