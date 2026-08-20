---
name: book-workflow
description: Operates the book factory with an explicit book-root and book-id. Use for book registry compilation, reader PDF rebuilds, PDF Review handoffs, and Book Cover work. Never infer a book from a legacy path or edit outside the active book scope.
---

# Book workflow resources

This project is in the `review` phase. Work starts from an explicit book root,
for example `books/le-monde-va-vite-pas-nous`, and a registry compiled under
`build/<book-id>/book.registry.json`.

## Required context

Before reading or changing a book, resolve and record:

```text
book-root: books/<book-id>
book-id: <the id from book.yaml>
registry: build/<book-id>/book.registry.json
```

Reject absolute paths, `..` traversal, paths outside the selected book root,
and any request that silently falls back to `book/` or `releases/`.

## Safe operations

- Compile and validate the registry with `just book-project-compile <book-root> build`.
- Build the reader PDF with `just pdf <book-root> <profile>`.
- Launch PDF Review with the same explicit `--book-root`.
- Keep generated PDFs, source maps, sessions, handoffs, and assets in the
  selected book namespace.
- In review phase, edit only files explicitly mapped by a human annotation lot.

The PDF Review agent tools already enforce the read/edit/rebuild boundary. Do
not add generic shell, filesystem, or cross-book tools to this workflow.

## Forbidden

- Do not use the archived runtime under `archive/legacy-writing-agent/`.
- Do not load credentials or sessions from Git-tracked files.
- Do not inspect, edit, rebuild, or export a second book in the same operation.
- Do not write autonomous prose or mutate skills while the project contract says
  `current_phase: review`.
