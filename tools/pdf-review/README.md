# PDF Review Tool

Integrated PDF review tool for `book-generator`. It renders the reader PDF with PDF.js, lets a reviewer annotate selected text, maps annotations back to `book/manuscript/chapters/*.md`, and exports AI-ready review packages.

This tool was imported from `pdf-review-poc` with history preserved under `tools/pdf-review/`.

It is the viewer in the active review workflow. See [`book/project/workflows.md`](../../book/project/workflows.md) for the phase contract, annotation-batch lifecycle, and the scope of AI-assisted corrections.

## Quick start

From the repository root:

```bash
just pdf-review
```

Hono is the validated default. The equivalent explicit command is `just pdf-review-hono`. This supported Chat path builds the canonical reader PDF and source map, installs the isolated public-read pnpm workspace on first use, builds the browser client and Hono server, loads the root `.env` only into Node, waits for `GET /__health`, and only then opens the viewer. It reuses `OPENAI_API_KEY` directly through `@ai-sdk/openai`; optional `OPENAI_MODEL` defaults to `gpt-4.1-mini` (see the tracked `.env.example`). `Ctrl-C` or `SIGTERM` stops the complete process tree.

The Python server remains available as the documented rollback:

```bash
just pdf-review-python
```

To review a specific existing PDF, choose the server explicitly:

```bash
python3 tools/pdf-review/scripts/launch.py --server hono --pdf releases/v1/le-monde-va-vite-pas-nous-v1-lecture.pdf
```

## Runtime assets

Generated files live under `tools/pdf-review/public/` and are ignored by git:

- `book.pdf`
- `source-map.json`
- `build-status.json`

## Rebuild behavior

The viewer's **Rebuild PDF** button calls `POST /__rebuild`, which runs the canonical reader build:

```bash
python3 scripts/build_reader_pdf.py --output tools/pdf-review/public/book.pdf
```

Then it regenerates the source map and reloads the viewer with a `pdfBust` cache-busting query.

The frozen HTTP, static-serving, worker-process, error, and rollback baseline for the Python fallback is documented in [`docs/server-contracts.md`](docs/server-contracts.md). Run its isolated executable checks with:

```bash
just pdf-review-contracts
```

Hono passed the equivalent contracts and complete review smoke suite before becoming the launcher default. The Python reference remains covered as the rollback baseline.

## Isolated Node chat workspace

The contextual chat epic uses a standalone pnpm/TypeScript workspace under [`chat/`](chat/). It builds a framework-neutral browser bundle and Hono server while keeping Node entirely optional for the explicit Python fallback.

Registry authentication, exact dependency pins, commands, outputs, and isolation guarantees are documented in [`chat/README.md`](chat/README.md). Common commands from the repository root are:

```bash
just pdf-review-chat-install
just pdf-review-chat-build
just pdf-review-chat-check
just pdf-review-chat-smoke
just pdf-review-hono-smoke
```

`tools/pdf-review/public/chat-client.js` is an ignored generated browser artifact. It exposes the Chat SDK client primitives without React or credentials and is loaded lazily when the Chat tab opens.

The Hono gateway provides static `/public/*`, `GET /__health`, `GET /__build-status`, `POST /__rebuild`, and the separately configured `POST /__chat`. The launcher validates its port and prerequisites, builds the ignored assets, waits for readiness before opening the browser, and owns child-process shutdown. Hono is the default; `just pdf-review-python` is the rollback.

## Review Core data contract

The versioned session, annotation, workflow, thread, evidence, and event vocabulary is documented in [`docs/review-core-schema.md`](docs/review-core-schema.md). Zod is the runtime source of truth under `chat/src/review/`, with portable generated JSON Schema snapshots under `schema/v1/`.

Active local review state is persisted through the isolated SQLite layer documented in [`docs/review-core-storage.md`](docs/review-core-storage.md). All workflow mutations, claim ownership, idempotency, and audit events pass through the service documented in [`docs/review-core-workflow.md`](docs/review-core-workflow.md). The Hono gateway exposes these capabilities under the typed local API documented in [`docs/review-core-http.md`](docs/review-core-http.md).

The viewer now creates, selects, closes, and resumes versioned Review Core sessions. It displays annotation counts and abbreviated PDF, source-map, and Git anchors, remembers only the selected session ID in browser storage, and warns when canonical inputs drift. Review API failures disable these controls without deleting or replacing local Annotation and Chat drafts. The existing schema v2 annotation export remains unchanged.

## Visible reading context

The viewer tracks the principally visible PDF page and displays a small context summary in the sidepanel. `window.pdfReviewPoc.getVisibleContext()` returns only a bounded page-text excerpt, an optional bounded PDF selection, and validated source block IDs. It never returns a manuscript path.

The sidepanel now has accessible Annotation and Chat tabs. Annotation remains the default and preserves draft quote/comment state across mode changes. Chat displays the exact page, selection size, and source IDs that will accompany the next message, streams responses through the framework-neutral browser client, and provides Stop plus safe unavailable/error states. The ignored `public/chat-client.js` bundle is loaded only when Chat is opened; if it has not been built, Annotation remains fully usable.

A completed assistant answer can be turned into an annotation draft with **Transformer en annotation**. The viewer restores the selection, source match, and reliability context captured when the question was sent, even if the reviewer has since scrolled or cleared the browser selection. Existing annotation text must be explicitly replaced, and conversion only prefills the Annotation form: it never appends to local storage or the export until the reviewer clicks **Save annotation**.

Visual page context is optional and one-shot. **Inclure un aperçu visuel pour cette question** is off by default; the viewer only suggests it for likely layout questions or uncertain text mappings. When enabled, it generates at send time a single WebP preview of the visible page, capped at 900×1200 and 200 KB, displays what will be sent, and removes the file from chat history after that request so later turns cannot resend it. The server independently verifies the WebP signature, dimensions, byte size, latest-message placement, metadata, and explicit opt-in before the model is called. Set `PDF_REVIEW_VISUAL_INPUT=false` for a text-only model; Annotation and text Chat remain available.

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
just pdf-review-handoff book/editorial/annotation-batches/pending/2026-07-13-rythme-ch4.json
```

The command validates the schema and source paths, then writes an ignored packet under `tools/pdf-review/out/ai-handoff/<timestamp>/`:

- `brief.md`: grouped files, comments, quotes, source ranges, warnings, and the rebuild checklist;
- `annotations.normalized.json`: a compact, evidence-preserving form of the export without visual-crop data URLs.

Give this packet to an agent only when you explicitly want it to apply that named batch. `verify` and `unsupported` annotations remain warnings requiring source/context or human verification before any edit. After accepted edits, move the original batch and a concise application report to `book/editorial/annotation-batches/applied/`, rebuild with `just pdf`, inspect with `just review`, then run `just review-check` before the PR.

Review Core sessions can generate the same schema v2 inbox format without changing `prepare_ai_handoff.py`:

```bash
just pdf-review-export-session-handoff \
  <session-id> \
  book/editorial/annotation-batches/pending/<name>.json
```

When every annotation is `human_verified` or `dismissed`, archive the complete session explicitly:

```bash
just pdf-review-archive-session <session-id> <slug>
```

The durable JSON, Markdown report, and bounded WebP assets are written under `book/editorial/review-sessions/`. SQLite remains operational state. See [`docs/review-core-archive.md`](docs/review-core-archive.md).

## Smoke checks

From the repository root:

```bash
just pdf-review-smoke
```

Or run individual checks:

```bash
just pdf-review-contracts
python3 tools/pdf-review/scripts/rebuild_loop_smoke_check.py
python3 tools/pdf-review/scripts/browser_reliability_smoke_check.py
python3 tools/pdf-review/scripts/reliability_smoke_check.py
python3 tools/pdf-review/scripts/ai_handoff_smoke_check.py
```

The browser-backed smoke validates source matching, export package shape, visual crop behavior, Review Core session creation/switching/reload/close/resume behavior, draft preservation, console errors, and the rebuild/reload loop.

## Pull-request CI

The pull-request workflow runs `just review-check` after the Rust checks. It installs Pandoc, Typst, and Chrome for Testing; the browser path is passed through `CHROME` so the same smoke scripts exercise a deterministic browser binary. CI also runs an intentionally invalid annotation-export fixture and requires it to fail, proving the export smoke is not a false positive.

## Current limitations

- Mapping is assisted text search, not a perfect PDF source map.
- Cross-page selections require verification; selections over two pages should be split.
- Layout-only comments are stored but do not map reliably to source yet.
