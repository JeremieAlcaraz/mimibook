# PDF Review POC

A small proof of concept for reviewing the **actual generated PDF** while keeping comments actionable for Markdown edits.

## Goal

Build toward a collaborative workflow where a human can:

1. inspect the real PDF rendering;
2. select text or mark a page area;
3. write a comment;
4. get a probable Markdown source file/line mapping;
5. let an AI apply edits;
6. rebuild and review again.

## V1/V2/V3 scope

### V1 — useful and robust

- Display the exact PDF (`public/book.pdf`) with PDF.js.
- Allow text selection and comments.
- Match selected text to copied Markdown blocks (`chapters/*.md`) using simple normalized text search.
- Export annotations as JSON.

This is deliberately an **assisted mapping**, not a perfect source map.

### V2 — better source assistance

- Add confidence scores and fuzzy matching.
- Re-anchor annotations after rebuild using source file + quote.
- Add page/rect annotations for layout comments.

### V3 — live collaborative loop

- Watch Markdown changes.
- Rebuild the PDF automatically.
- Reload the viewer.
- Preserve annotations across rebuilds.
- Let the AI consume exported annotations and apply source edits.

## Quick start

```bash
cd ~/Downloads/pdf-review-poc
python3 scripts/build_blocks.py
python3 scripts/dev_server.py
```

Then open:

```text
http://localhost:8765/public/index.html
```

The dev server behaves like a static server and also exposes `POST /__rebuild`, which the viewer's **Rebuild PDF** button uses to run:

```bash
python3 scripts/rebuild_pdf.py
```

That command rebuilds `public/book.pdf` from the local copied `chapters/*.md` files and regenerates `public/source-map.json`. It is intentionally scoped to this POC repository.

### Rebuild parity decision

The POC rebuild is intentionally **approximate**. It is good enough for fast local review-loop experiments, but it is not the source of truth for final reader-facing PDF proofing.

For final reader PDF output, use the canonical `book-generator` workflow instead:

```bash
python3 scripts/build_reader_pdf.py --output <path>
```

If visual parity between this POC rebuild and the canonical reader PDF becomes necessary, handle that as a separate focused issue rather than coupling the POC to the full publishing pipeline now.

To smoke-test the rebuild loop end-to-end:

```bash
python3 scripts/rebuild_loop_smoke_check.py
```

The smoke starts the dev server on a free port, triggers `POST /__rebuild`, checks `GET /__build-status`, verifies generated artifacts, opens the viewer in headless Chrome with `pdfBust`, and restores tracked generated files before exiting. Use `--inject-smoke-failure` to verify the smoke exits non-zero when a required rebuild response field is missing.

## How to test V1

1. Select text directly in the PDF viewer. The viewer renders each page with a PDF.js canvas layer plus a selectable text layer.
2. Click **Use selected text**.
3. Confirm the selected quote appears in the side panel.
4. Write a comment.
5. Click **Save annotation**.
6. Click **Export JSON** to download `review-annotations.json`.
7. Use **Reset annotations** to clear local test annotations between sessions.

If the selected text matches copied chapter content, the annotation gets a probable source location. Short selections usually map to a single Markdown block; longer selections can map to a multi-block source range.

## Annotation export package

Exports use `schema_version: 2` and are designed for an AI agent to verify before editing. Each annotation includes:

- `quote` and `comment`;
- `selection` metadata with page numbers, char count, and page-relative selection rects;
- `reliability` status and warnings;
- `source` probable file/range/match type/score;
- `source_context` with nearby Markdown blocks before/matched/after;
- `pdf_context` with selected text and page text excerpts;
- `visual_context` with page/rect metadata plus bounded visual crop previews when the annotation came from rendered PDF text selection;
- `agent_instructions.verify_before_editing` derived from reliability.

Visual crops are intentionally small, capped previews generated from the existing PDF canvas. Manual quotes or selections without rectangle metadata export safely with `crop_status: "unavailable"` and warnings instead of failing.

## Source matching behavior

The POC uses assisted matching, not a perfect PDF source map. See `docs/reliability-notes.md` for the current test matrix and limits.

- `single_block`: one Markdown block is the best source candidate.
- `multi_block`: the selection appears to span a contiguous range of Markdown blocks.
- `generated_toc_heading`: generated table-of-contents text mapped to a likely Markdown heading.
- low-confidence candidates are shown as hints instead of silently failing.
- cross-page selections are supported only as assisted ranges; selections over two pages should be split.
- risky matches show warnings and should be verified before editing.

## Reliability smoke checks

Browser-backed source of truth:

```bash
python3 scripts/browser_reliability_smoke_check.py
```

This starts a temporary local server and headless Chromium/Chrome, loads the real viewer, calls `window.pdfReviewPoc.runReliabilitySmoke()` and `window.pdfReviewPoc.runAnnotationExportSmoke()`, prints fixture results, and exits non-zero on source-matching failures, export package/crop failures, thrown browser errors, unhandled rejections, or explicit `console.error(...)` calls. Use `--inject-export-smoke-failure` to verify the export smoke fails when a required crop field is missing.

For manual debugging, open the viewer with the smoke flag:

```text
http://localhost:8765/public/index.html?reliabilitySmoke=1
```

Fast local mirror check:

```bash
python3 scripts/build_blocks.py
python3 scripts/reliability_smoke_check.py
```

The `reliability_smoke_check.py` script is useful for quick CLI feedback, but `browser_reliability_smoke_check.py` is the source of truth because it exercises the actual viewer logic.

## Validation checklist

- The PDF visually renders from `public/book.pdf`.
- Text can be selected on the title page, table of contents, and body pages.
- **Use selected text** copies the browser selection into the quote field.
- A short paragraph selection produces a `single_block` match.
- A long multi-paragraph selection produces a `multi_block` range.
- Saved annotations retain quote, comment, match type, probable source metadata, selection metadata, and reliability warnings.
- **Reset annotations** clears saved local annotations after confirmation.
- **Rebuild PDF** works when served by `python3 scripts/dev_server.py`, then reloads the viewer with a cache-busting PDF URL.
- `python3 scripts/reliability_smoke_check.py` passes.

## Current limitations

- Mapping is text-search based and can fail on hyphenation, quotes, line breaks, or text split across pages.
- Layout-only comments are stored but do not map reliably to source yet.
- The POC uses a static PDF copied into `public/book.pdf`; rebuild automation is future work.
