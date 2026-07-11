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
python3 -m http.server 8765
```

Then open:

```text
http://localhost:8765/public/index.html
```

## How to test V1

1. Select text directly in the PDF viewer. The viewer renders each page with a PDF.js canvas layer plus a selectable text layer.
2. Click **Use selected text**.
3. Confirm the selected quote appears in the side panel.
4. Write a comment.
5. Click **Save annotation**.
6. Click **Export JSON**.

If the selected text matches a copied chapter block, the annotation gets a probable source location.

## Validation checklist

- The PDF visually renders from `public/book.pdf`.
- Text can be selected on the title page, table of contents, and body pages.
- **Use selected text** copies the browser selection into the quote field.
- The source-match panel updates after selection.
- Saved annotations retain quote, comment, and probable source metadata.

## Current limitations

- Mapping is text-search based and can fail on hyphenation, quotes, line breaks, or text split across pages.
- Layout-only comments are stored but do not map reliably to source yet.
- The POC uses a static PDF copied into `public/book.pdf`; rebuild automation is future work.
