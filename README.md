# mimibook

The tooling I built to write a book with an AI agent, while keeping a human in charge of every change.

It started as **Book Sprout**, an autonomous agent that grew a book a little every day and evolved its own skills. Once the manuscript existed, the work moved to review: I read the typeset PDF, annotate it, and an agent proposes corrections that map back to the Markdown sources, which I accept or reject.

> The manuscript itself (*Le monde va vite, pas nous*, an essay in French) is not part of this repository. Use the sample book in `tests/fixtures/books/second-book` to try the tools.

## What's inside

| Path | What it is |
|---|---|
| `apps/book-pdf-review` | PDF review app: PDF.js viewer, text annotations mapped back to `manuscript/chapters/*.md`, review sessions, and an AI chat that works on the exact passage you selected (Hono gateway, React, Pi coding-agent SDK) |
| `apps/book-cover` | Print cover generator: Lulu specs as code (spine width, bleed, safe zones), a constrained editor for texts and images, and print-ready PDF export |
| `packages/book-project` | Shared contracts for multi-book projects: strict YAML descriptors (`book.yaml`, `publication.yaml`, `cover.yaml`), validation and a compiled registry, as a library and a CLI |
| `.pi/` | Project-scoped agent resources: review skills (voice revision, evidence review, web research…), a path-guard extension and isolation tests |
| `scripts/` | Reader PDF build (Typst), paragraph rhythm and word-count audits, runtime preparation and smoke checks |
| `archive/legacy-writing-agent` | The original autonomous agent: a Rust runner, self-evolving skills and the evolution scripts it ran on a schedule |

## How the review loop works

1. Build the reader PDF from the Markdown manuscript.
2. Read it in **PDF Review**, select text and leave an annotation, or ask the agent about that passage.
3. Annotations are grouped into batches; the agent proposes edits on the source Markdown, within the scope of the book's workflow contract.
4. I review each proposal; nothing reaches the manuscript without an explicit OK.

## Run it

```bash
pnpm install
just mimibook-build && just mimibook-serve      # http://127.0.0.1:8765
just pdf-review-book tests/fixtures/books/second-book
```

Requires Node with pnpm, Python 3, [Pandoc](https://pandoc.org), [Typst](https://typst.app) and [just](https://just.systems). The AI chat uses the providers configured for your local [Pi](https://github.com/badlogic/pi-mono) installation.

## Credits

Parts of the review UI are ported from [Plannotator](https://github.com/backnotprop/plannotator) (MIT OR Apache-2.0); see the `NOTICE.md` files in `apps/book-pdf-review`.

## License

Code: [MIT](LICENSE).
