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

- [x] T03 Export AI-ready annotation packages
  Depends on: T01,T02
  Changes: `public/index.html`, `README.md`, `docs/reliability-notes.md`
  Benefits: Lets an AI agent consume comments with enough visual, PDF, and source context to act even when mapping is imperfect.
  Tests: Browser-backed smoke; Python mirror; create/export annotation packages for single-block, multi-block, generated TOC, and cross-page scenarios; inspect source context, PDF context, visual rect metadata, reliability, and warnings; `git diff --check`.
  Commit: feat(annotations): export enriched review packages

- [x] T04 Add rebuild and hot-reload experiment
  Depends on: T01,T02,T03
  Changes: `scripts/dev_server.py`, `scripts/rebuild_pdf.py`, `public/index.html`, `README.md`, `.gitignore`
  Benefits: Moves toward a collaborative edit/rebuild loop.
  Tests: Rebuild script regenerates PDF and source map; dev server `POST /__rebuild` returns JSON; viewer **Rebuild PDF** triggers rebuild and reloads with `pdfBust`; browser smoke passes; Python mirror passes; `git diff --check`.
  Commit: feat(dev): prototype pdf rebuild loop

- [x] T05 Evaluate reliability on real manuscript annotations
  Depends on: T03
  Changes: `docs/reliability-notes.md`, `README.md`, `public/index.html` warning/status copy
  Benefits: Documents where the POC is robust vs brittle and prevents the UI from overclaiming precision.
  Tests: Representative title, body, partial-word, multi-block, generated TOC, and cross-page selections; record match confidence, status, warnings, and failures. Cross-page support is intentionally limited to two pages.
  Commit: docs(eval): record pdf review poc reliability

- [x] T06 Add reliability regression fixtures for PDF source matching
  Depends on: T05
  Changes: `scripts/reliability_smoke_check.py`, `docs/reliability-notes.md`, `README.md`
  Benefits: Keeps the V1 reliability contract from regressing while annotation export and reload features evolve.
  Tests: `python3 scripts/build_blocks.py`; `python3 scripts/reliability_smoke_check.py`; `git diff --check`.
  Commit: test(mapping): add reliability regression fixtures

- [x] T07 Reduce drift between viewer matcher and reliability smoke check
  Depends on: T06
  Changes: `public/index.html`, `public/reliability-fixtures.js`, `scripts/reliability_smoke_check.py`, `README.md`, `docs/reliability-notes.md`
  Benefits: Ensures the authoritative reliability check exercises the same behavior as the real viewer, not a stale mirror.
  Tests: Browser-backed `?reliabilitySmoke=1` check passes through `window.pdfReviewPoc`; `python3 scripts/reliability_smoke_check.py`; browser console clean; `git diff --check`.
  Commit: test(mapping): align reliability smoke check with viewer logic

- [x] T08 Add one-command browser-backed reliability smoke runner
  Depends on: T07
  Changes: `scripts/browser_reliability_smoke_check.py`, `README.md`, `docs/reliability-notes.md`, `public/index.html`
  Benefits: Makes the authoritative browser-backed smoke check runnable by future agents with one local command and a reliable exit code.
  Tests: `python3 scripts/browser_reliability_smoke_check.py`; `python3 scripts/reliability_smoke_check.py`; browser console error capture; `git diff --check`.
  Commit: test(mapping): add browser-backed smoke runner

- [x] T09 Capture console.error in browser-backed smoke runner
  Depends on: T08
  Changes: `public/index.html`, `scripts/browser_reliability_smoke_check.py`, `README.md`, `docs/reliability-notes.md`
  Benefits: Ensures explicit viewer `console.error(...)` calls fail the authoritative browser-backed smoke check, not only thrown errors and unhandled rejections.
  Tests: Normal browser smoke remains green; `--inject-console-error` fails; Python mirror still passes; `git diff --check`.
  Commit: test(browser): capture console error smoke failures

- [x] T10 Add visual crop snapshots to exported annotations
  Depends on: T03
  Changes: `public/index.html`, `README.md`, `docs/reliability-notes.md`
  Benefits: Gives agents a small visual proof of the annotated PDF area in addition to source/PDF text context.
  Tests: Selected PDF text exports bounded visual crop(s); manual quote/no-rect annotations export `crop_status: unavailable`; browser smoke passes; Python mirror passes; `git diff --check`.
  Commit: feat(annotations): add visual crop snapshots

- [x] T11 Add browser smoke coverage for annotation export packages
  Depends on: T03,T10
  Changes: `public/index.html`, `scripts/browser_reliability_smoke_check.py`, `README.md`, `docs/reliability-notes.md`
  Benefits: Prevents future regressions in schema v2 export fields and visual crop fallback behavior from slipping past the source-matching smoke.
  Tests: Browser-backed command verifies selected-text crop availability and manual/no-rect unavailable fallback; temporary missing-helper break fails the command; browser and Python reliability smoke checks pass; `git diff --check`.
  Commit: test(annotations): cover export package smoke

- [x] T12 Add smoke coverage for rebuild dev loop
  Depends on: T04
  Changes: `scripts/rebuild_loop_smoke_check.py`, `README.md`, `.gitignore`
  Benefits: Prevents regressions in the rebuild endpoint, status JSON, generated artifacts, and viewer reload behavior from relying on manual checks only.
  Tests: Smoke starts dev server, triggers `POST /__rebuild`, checks `GET /__build-status`, verifies artifacts, loads viewer with cache busting, restores tracked artifacts, and exits non-zero on injected missing-field failure; existing browser and Python reliability smoke checks pass; `git diff --check`.
  Commit: test(dev): cover rebuild loop smoke

- [ ] T13 Evaluate canonical reader PDF build parity for POC rebuild
  Depends on: T04,T12
  Changes: `scripts/rebuild_pdf.py`, `README.md`, maybe copied publishing templates or docs
  Benefits: Decides whether the POC rebuild loop is intentionally approximate or should match the canonical reader-facing PDF build before final proofing use.
  Tests: Compare current POC rebuild against canonical reader build behavior; if parity is implemented, rebuild loop smoke and browser/Python smoke checks pass; `git diff --check`.
  Commit: docs(dev): decide canonical pdf build parity
