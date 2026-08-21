---
name: review-workflow
description: Apply explicitly requested manuscript corrections during the review phase.
---

# Review workflow

Read `<book-root>/project/workflows.md` before acting. The current phase is `review`; autonomous writing, proactive research, and daily journaling are disabled.

## Direct correction

Use this only when a human explicitly names a file or correction.

1. Read the targeted chapter(s), `<book-root>/project/voice.md`, and relevant files in `<book-root>/editorial/active/`.
2. Apply the smallest useful correction. Do not add new long-form prose.
3. Rebuild the reader PDF with `just pdf` or through `just review`.
4. Ask for or perform visual verification in the PDF review tool.
5. Keep the change on a dedicated branch and open a PR before merging.

## Annotation batches

Use this only when a human explicitly asks to apply one named JSON lot from `<book-root>/editorial/annotation-batches/pending/`.

1. Run `just pdf-review-handoff <named-lot.json> <book-root>` to validate the lot and generate its brief under `apps/book-pdf-review/out/ai-handoff/<book-id>/`. This command does not invoke a model or edit files.
2. Read the generated brief and only the source files mapped by it.
3. Treat `verify` and `unsupported` annotations as requiring contextual or human verification before editing.
4. Apply only the requested, mapped corrections.
5. Write a concise application report beside the lot in `<book-root>/editorial/annotation-batches/applied/`.
6. Rebuild and visually verify the PDF before proposing a PR.

Do not invent an autonomous batch processor or scan pending lots without an explicit request.
