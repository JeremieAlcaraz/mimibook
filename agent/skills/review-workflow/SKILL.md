---
name: review-workflow
description: Apply explicitly requested manuscript corrections during the review phase.
---

# Review workflow

Read [`book/project/workflows.md`](../../../book/project/workflows.md) before acting. The current phase is `review`; autonomous writing, proactive research, and daily journaling are disabled.

## Direct correction

Use this only when a human explicitly names a file or correction.

1. Read the targeted chapter(s), `book/project/voice.md`, and relevant files in `book/editorial/active/`.
2. Apply the smallest useful correction. Do not add new long-form prose.
3. Rebuild the reader PDF with `just pdf` or through `just review`.
4. Ask for or perform visual verification in the PDF review tool.
5. Keep the change on a dedicated branch and open a PR before merging.

## Annotation batches

Use this only when a human explicitly asks to apply one named JSON lot from `book/editorial/annotation-batches/pending/`.

1. Read the named lot and only the source files mapped by it.
2. Treat `verify` and `unsupported` annotations as requiring contextual or human verification before editing.
3. Apply only the requested, mapped corrections.
4. Write a concise application report beside the lot in `book/editorial/annotation-batches/applied/`.
5. Rebuild and visually verify the PDF before proposing a PR.

The automatic handoff command is implemented separately by issue #34. Do not invent an autonomous batch processor or scan pending lots without an explicit request.
