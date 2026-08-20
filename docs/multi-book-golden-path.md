# Golden path: add and validate a book project

A book is added as a self-contained directory under `books/<book-id>/` (or as a
fixture under `tests/fixtures/books/<name>/`). The human-authored sources are
`book.yaml`, `publication/`, `cover/`, and the scoped manuscript/research files.

## Compile and validate

```bash
pnpm install --frozen-lockfile
just book-project-validate books/<book-id>
just book-project-compile books/<book-id> build
```

The derived registry is written to:

```text
build/<book-id>/book.registry.json
```

## Build and review

```bash
just pdf books/<book-id> reader-pocket
python3 apps/book-pdf-review/scripts/launch.py \
  --build --book-root books/<book-id> --server hono --ui webapp
```

Book PDF Review state, generated assets, source maps and handoffs must remain
under the selected book-id namespace. Book Cover consumes the same registry and
keeps its visual editor state separate from declarative panel content.

## Prove isolation

The repository's second-book proof uses the tiny fixture at
`tests/fixtures/books/second-book/`:

```bash
just multi-book-check
```

The check compiles both registries, builds both reader PDFs and source maps,
and asserts distinct identities, cover faces and PDF Review namespaces. It does
not create or modify a second real manuscript or release.
