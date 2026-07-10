# Tasks Plan — [EPIC] Build live PDF review POC

## Objectif

Ship a small local proof of concept for exact-PDF review with assisted Markdown source mapping.

## Phases

- V1: static exact-PDF viewer with annotations and selected-text source matching.
- V2: confidence scoring, better fuzzy matching, and exported AI-ready annotation reports.
- V3: rebuild/hot-reload loop and annotation re-anchoring.

## Détail des tâches

- [ ] T01 Create static PDF review viewer
  Depends on: -
  Changes: `public/index.html`, `public/book.pdf`, `README.md`
  Benefits: Allows immediate visual review of the real PDF.
  Tests: Open local server, load PDF pages, select text.
  Commit: feat(viewer): add exact PDF review UI

- [ ] T02 Build Markdown source block index
  Depends on: -
  Changes: `scripts/build_blocks.py`, `public/source-map.json`, `chapters/*.md`
  Benefits: Gives annotations a probable source file and line range.
  Tests: Run script and inspect generated source map.
  Commit: feat(mapping): index markdown source blocks

- [ ] T03 Export AI-ready annotation JSON
  Depends on: T01,T02
  Changes: `public/index.html`, `README.md`
  Benefits: Lets an AI agent consume comments and apply edits.
  Tests: Create annotation, export JSON, inspect source mapping fields.
  Commit: feat(annotations): export source-aware review comments

- [ ] T04 Add rebuild and hot-reload experiment
  Depends on: T01,T02,T03
  Changes: `scripts/dev_server.py`, `scripts/rebuild_pdf.py`, `README.md`
  Benefits: Moves toward a collaborative edit/rebuild loop.
  Tests: Edit a chapter, rebuild PDF, refresh viewer.
  Commit: feat(dev): prototype pdf rebuild loop

- [ ] T05 Evaluate reliability on real manuscript annotations
  Depends on: T03
  Changes: `docs/reliability-notes.md`, maybe matching code
  Benefits: Documents where the POC is robust vs brittle.
  Tests: Try 10 annotations across chapters; record match confidence and failures.
  Commit: docs(eval): record pdf review poc reliability
