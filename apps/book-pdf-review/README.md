# PDF Review Tool

Integrated PDF review tool for `mimibook`. It renders the reader PDF with PDF.js, lets a reviewer annotate selected text, maps annotations back to the active book project's `manuscript/chapters/*.md`, and exports AI-ready review packages.

This tool was imported from `pdf-review-poc` with history preserved under `apps/book-pdf-review/`.

It is the viewer in the active review workflow. Read the selected book's `project/workflows.md` for its phase contract, annotation-batch lifecycle, and the scope of AI-assisted corrections.

## Quick start

From the repository root:

```bash
just pdf-review  # documented convenience shortcut for the canonical book

# Explicit context for every other book
just pdf-review-book tests/fixtures/books/second-book
```

Hono is the validated default. The equivalent explicit command is `just pdf-review-hono`. This supported path builds the canonical reader PDF and source map, installs the isolated pnpm workspaces on first use, builds the webapp, browser client, and Hono server, waits for `GET /__health`, and only then opens the webapp at `/`. `Ctrl-C` or `SIGTERM` stops the complete process tree.

The Hono gateway uses the Pi coding-agent SDK by default. It reuses the providers and credentials already configured for the local Pi installation (`~/.pi/agent`); no OpenAI key is required for the normal Pi path. The project-local default is `clover/gpt-5.6-luna` (override with `PDF_REVIEW_PI_MODEL` without changing `~/.pi/agent`), and Codex defaults to `gpt-5.6-sol`. Set `PDF_REVIEW_CHAT_ENABLED=false` to test the disabled-chat boundary. The agentic runtime is intentionally text-only for now: visual-context requests are rejected until Pi image input is wired through explicitly.

The legacy viewer is archived under `apps/book-pdf-review/_legacy/` and remains available as an explicit consultation/rollback path:

```bash
just pdf-review-legacy
```

The active webapp and the archived viewer intentionally use separate roots; shared generated assets remain under `apps/book-pdf-review/public/`.

The Python server remains available as the documented server rollback:

```bash
just pdf-review-python
```

`just pdf-review-legacy` keeps the Hono/Review Core gateway but serves the vanilla viewer. `just pdf-review-python` bypasses Node and serves the legacy viewer through the Python fallback.

To review a specific existing PDF, choose the server explicitly:

```bash
# Canonical current manuscript (default)
python3 apps/book-pdf-review/scripts/launch.py --server hono

# Historical or external PDF only when explicitly requested
python3 apps/book-pdf-review/scripts/launch.py --server hono --book-root books/le-monde-va-vite-pas-nous --pdf books/le-monde-va-vite-pas-nous/releases/v1/le-monde-va-vite-pas-nous-v1-lecture.pdf
```

## Runtime assets

Generated files live under `apps/book-pdf-review/public/<book-id>/` and are ignored by git. Each active book gets its own runtime directory:

- `book.pdf` — canonical 108 × 175 mm Lulu Pocket composition
- `work.pdf` — A4 reading and annotation composition
- `source-map.json`
- `build-status.json`

SQLite state lives under `apps/book-pdf-review/data/<book-id>/` and generated
handoffs under `apps/book-pdf-review/out/ai-handoff/<book-id>/`. Remove only one
selected book's ignored runtime state with:

```bash
just pdf-review-clean-runtime <book-root>
```

The alternating wide margin visible in `book.pdf` is the intentional binding gutter of the mirrored Pocket composition, not viewer padding. Its dimensions, odd/even behavior, and official Lulu evidence are owned by [`books/le-monde-va-vite-pas-nous/publication/lulu-pocket-interior.md`](../../books/le-monde-va-vite-pas-nous/publication/lulu-pocket-interior.md).

## Rebuild behavior

The viewer's **Rebuild PDF** button calls `POST /__rebuild`, which rebuilds both compositions and the source map inside the active book's isolated runtime directory:

```bash
python3 apps/book-pdf-review/scripts/rebuild_pdf.py \
  --book-root books/le-monde-va-vite-pas-nous
```

The floating **Travail A4 / Livre Pocket** selector swaps these already-built artifacts without invoking Typst. The choice is remembered locally. Pocket remains the canonical release; annotations are reflowed from their quote before geometry from another profile is shown.

The frozen HTTP, static-serving, worker-process, error, and rollback baseline for the Python fallback is documented in [`docs/server-contracts.md`](docs/server-contracts.md). Run its isolated executable checks with:

```bash
just pdf-review-contracts
```

Hono passed the equivalent contracts and complete review smoke suite before becoming the launcher default. The Python reference remains covered as the rollback baseline.

## Architecture

The supported path has four layers:

1. `scripts/launch.py` prepares the reader PDF/source map, builds ignored runtime assets, selects `webapp` or `legacy`, waits for readiness, and owns process cleanup.
2. `webapp/` is the React/Vite/Tailwind Plannotator-style front. It renders the PDF, source sidebar, Annotation panel, Review Core session controls, and Chat panel.
3. `chat/` is the isolated Node/TypeScript Hono gateway. It serves the webapp at `/`, legacy assets at `/public/*`, the typed Review Core API at `/__review/*`, health/build routes, and `/__chat`.
4. The Pi coding-agent SDK handles chat requests with the scoped `read_file`, `edit_file`, `rebuild`, `git_log`, and `git_diff` tools. Manuscript edits and rebuilds remain explicit user-requested actions.

The supported default is `webapp` + Hono + Pi. The supported rollback is `legacy` + Hono; the Python server is an additional server-level fallback.

## Isolated Node chat workspace

The contextual chat epic uses a standalone pnpm/TypeScript workspace under [`chat/`](chat/). It builds the browser bundle and Hono server while keeping Node entirely optional for the explicit Python fallback.

Registry authentication, exact dependency pins, commands, outputs, and isolation guarantees are documented in [`chat/README.md`](chat/README.md). Common commands from the repository root are:

```bash
just pdf-review-chat-install
just pdf-review-chat-build
just pdf-review-chat-check
just pdf-review-chat-smoke
just pdf-review-hono-smoke
```

`apps/book-pdf-review/_legacy/chat-client.js` is an ignored generated browser artifact for the archived viewer. It exposes the Chat SDK client primitives without React or credentials and is loaded lazily when the Chat tab opens.

The Hono gateway provides `/`, static `/assets/*` for the webapp, static `/public/*` for legacy assets, `GET /__health`, `GET /__build-status`, `POST /__rebuild`, typed `/__review/*`, and `POST /__chat`. The launcher validates its port and prerequisites, builds the ignored assets, waits for readiness before opening the browser, and owns child-process shutdown.

## Review Core data contract

The versioned session, annotation, workflow, thread, evidence, and event vocabulary is documented in [`docs/review-core-schema.md`](docs/review-core-schema.md). Zod is the runtime source of truth under `chat/src/review/`, with portable generated JSON Schema snapshots under `schema/v1/`.

Active local review state is persisted through the isolated SQLite layer documented in [`docs/review-core-storage.md`](docs/review-core-storage.md). All workflow mutations, claim ownership, idempotency, and audit events pass through the service documented in [`docs/review-core-workflow.md`](docs/review-core-workflow.md). The Hono gateway exposes these capabilities under the typed local API documented in [`docs/review-core-http.md`](docs/review-core-http.md). The durable, uncommitted-first Copilot proposal lifecycle and its product/Buttercup workspace boundary are documented in [`docs/copilot-proposals.md`](docs/copilot-proposals.md).

The viewer now creates, selects, closes, and resumes versioned Review Core sessions. It displays annotation counts and abbreviated PDF, source-map, and Git anchors, remembers only the selected session ID in browser storage, and warns when canonical inputs drift. Review API failures disable these controls without deleting or replacing local Annotation and Chat drafts. The existing schema v2 annotation export remains unchanged.

## Visible reading context

The viewer tracks the principally visible PDF page and displays a small context summary in the sidepanel. `window.pdfReviewPoc.getVisibleContext()` returns only a bounded page-text excerpt, an optional bounded PDF selection, and validated source block IDs. It never returns a manuscript path.

The sidepanel now has accessible Annotation and Chat tabs. Annotation remains the default and preserves draft quote/comment state across mode changes. Chat displays the exact page, selection size, and source IDs that accompany the next message, streams Pi responses through the browser client, and provides Stop plus safe unavailable/error states. The ignored `_legacy/chat-client.js` bundle is loaded only by the archived viewer when Chat is opened; if it has not been built, Annotation remains fully usable.

The Pi runtime can explicitly read files, edit only the allowed manuscript/publication paths, rebuild the PDF, and inspect scoped Git history/diffs. It cannot run arbitrary shell commands or touch unrelated files. Every edit/rebuild remains subject to an explicit user request and human validation.

Chat answers are not automatically converted into annotations in the current cutover. T13's chat-to-annotation conversion and visual one-shot context remain deferred pending real-world usage feedback.

The annotation/export pipeline can preserve bounded visual evidence, but the current Pi chat runtime does not forward images to the agent. Visual-context support is therefore an explicit deferred capability, not something the manual golden path should rely on.

## Annotation export package

Exports use `schema_version: 2` and are designed for an AI agent to verify before editing. Each annotation includes:

- `quote` and `comment`;
- `selection` metadata with page numbers, char count, and page-relative selection rects;
- `reliability` status and warnings;
- `source` probable file/range/match type/score;
- `source_context` with nearby Markdown blocks before/matched/after;
- `pdf_context` with selected text and page text excerpts;
- `visual_context` with bounded visual crop previews when the annotation came from rendered PDF text selection;
- `agent_instructions.verify_before_editing` derived from reliability.

## AI handoff for one annotation batch

The viewer only exports evidence; it never invokes an LLM or edits the manuscript. To prepare one explicitly named batch for a human-requested agent session:

```bash
# First place the exported JSON in the review inbox.
just pdf-review-handoff <batch.json> <book-root>
```

The command validates the schema and source paths, then writes an ignored packet under `apps/book-pdf-review/out/ai-handoff/<book-id>/<timestamp>/`:

- `brief.md`: grouped files, comments, quotes, source ranges, warnings, and the rebuild checklist;
- `annotations.normalized.json`: a compact, evidence-preserving form of the export without visual-crop data URLs.

Give this packet to an agent only when you explicitly want it to apply that named batch. `verify` and `unsupported` annotations remain warnings requiring source/context or human verification before any edit. After accepted edits, move the original batch and a concise application report to `books/le-monde-va-vite-pas-nous/editorial/annotation-batches/applied/`, rebuild with `just pdf`, inspect with `just review`, then run `just review-check` before the PR.

Review Core sessions can generate the same schema v2 inbox format without changing `prepare_ai_handoff.py`:

```bash
just pdf-review-export-session-handoff \
  <session-id> \
  <pending-json-path> \
  <book-root>
```

When every annotation is `human_verified` or `dismissed`, archive the complete session explicitly:

```bash
just pdf-review-archive-session <session-id> <slug> <book-root>
```

The durable JSON, Markdown report, and bounded WebP assets are written under `books/le-monde-va-vite-pas-nous/editorial/review-sessions/`. SQLite remains operational state. See [`docs/review-core-archive.md`](docs/review-core-archive.md).

## Manual golden path

Use this sequence for the first real end-to-end review. It deliberately uses Pi's existing local authentication and does not require pasting an API key.

```bash
# From the repository root
just pdf-review
```

1. Wait for the webapp to open at `http://127.0.0.1:8765/`.
2. Confirm the PDF is visible, the left source sidebar opens, and the right Annotation panel opens/closes.
3. Select a short sentence in the PDF. Confirm the annotation draft popover contains the selected quote and source context.
4. Save the annotation. Switch to Chat and back; confirm the annotation/draft state is preserved.
5. In Chat, ask a read-only question about the visible passage. Confirm Pi streams an answer and the page/source context is shown.
6. Ask Pi to edit a clearly identified manuscript passage only when you explicitly want a real edit. Confirm the proposed tool activity, inspect the diff, and confirm the PDF rebuild result.
7. Switch or create a Review Core session, confirm the annotation count, close it, then resume it.
8. Click **Rebuild PDF** and confirm the viewer reloads with the updated PDF.
9. Stop with `Ctrl-C`; confirm no launcher process remains.

Rollback checks, if needed:

```bash
just pdf-review-legacy   # Hono + legacy viewer
just pdf-review-python   # Python server + legacy viewer
```

Do not treat the automated smoke suite as a substitute for this manual pass: smoke tests use fixtures/mocked providers for deterministic CI, while this runbook validates the real browser, Pi installation, provider, and review workflow.

## Smoke checks

From the repository root:

```bash
just pdf-review-smoke
```

Or run individual checks:

```bash
just pdf-review-contracts
python3 apps/book-pdf-review/scripts/rebuild_loop_smoke_check.py
python3 apps/book-pdf-review/scripts/browser_reliability_smoke_check.py
python3 apps/book-pdf-review/scripts/reliability_smoke_check.py
python3 apps/book-pdf-review/scripts/ai_handoff_smoke_check.py
```

The browser-backed smoke validates source matching, export package shape, visual crop behavior, Review Core session creation/switching/reload/close/resume behavior, draft preservation, console errors, and the rebuild/reload loop.

## Pull-request CI

The pull-request workflow runs `just review-check` after the Rust checks. It installs Pandoc, Typst, and Chrome for Testing; the browser path is passed through `CHROME` so the same smoke scripts exercise a deterministic browser binary. CI also runs an intentionally invalid annotation-export fixture and requires it to fail, proving the export smoke is not a false positive.

## Current limitations

- Mapping is assisted text search, not a perfect PDF source map.
- Cross-page selections require verification; selections over two pages should be split.
- Layout-only comments are stored but do not map reliably to source yet.
