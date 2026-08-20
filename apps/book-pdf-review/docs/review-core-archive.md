# PDF Review Core handoff and archive

Review Core distinguishes operational state from durable editorial history:

```text
SQLite                                 operational local state
book/editorial/review-sessions/**      durable Git-reviewable archive
```

Nothing is exported or archived automatically. Both commands require an explicitly selected session.

## Export an active handoff

Annotations in `ready` can be converted to the unchanged browser export contract:

```bash
just pdf-review-export-session-handoff \
  rev_01... \
  book/editorial/annotation-batches/pending/2026-08-04-chapter-6.json
```

The generated file uses `schema_version: 2` and remains accepted by:

```bash
just pdf-review-handoff book/editorial/annotation-batches/pending/2026-08-04-chapter-6.json
```

The adapter preserves quote/layout context, reliability, canonical source file/range, warnings, normalized selection regions, and any bounded WebP visual evidence. Paths must remain inside `annotation-batches/pending/`, and existing files are never overwritten.

The original `prepare_ai_handoff.py` contract and historical fixtures remain unchanged.

## Archive a completed session

```bash
just pdf-review-archive-session rev_01... chapter-6
```

Archival requires:

- at least one annotation;
- every annotation to be `human_verified` or `dismissed`;
- a human actor;
- a safe lowercase slug.

`agent_resolved` is deliberately non-terminal.

The command writes:

```text
book/editorial/review-sessions/YYYY-MM-DD-<slug>/
├── session.json
├── annotations.json
├── application-report.md
└── assets/
    ├── manifest.json
    └── ast_*.webp
```

`session.json` contains the session and ordered events. `annotations.json` contains annotation targets, reliability, final workflow, messages, transitions, evidence, and asset metadata. `application-report.md` provides a concise review summary.

## Visual assets

Review visual evidence is stored through migration `003_visual_assets` and validated before persistence and again during reads/exports:

- WebP signature and dimensions must be verifiable;
- maximum dimensions are 900×1200;
- maximum size is 200 KB;
- byte size and SHA-256 must match metadata;
- asset/session/annotation identities are protected by foreign keys.

The archive stores binary files under generated `ast_*.webp` names. JSON contains relative archive paths and hashes, never arbitrary filesystem paths. The legacy handoff temporarily embeds the same bounded bytes as a data URL because that is the existing schema v2 contract; `prepare_ai_handoff.py` continues to omit those data URLs from its normalized agent packet.

## Atomicity and retries

Archive files are assembled and validated in a temporary sibling directory, then atomically renamed into place. SQLite is marked `archived` only after the durable directory exists.

If the final SQLite update fails, the complete archive remains recoverable. Re-running the same session/slug recognizes the matching session, completes the SQLite state transition, refreshes `session.json`, and returns an idempotent result.

Write failures before the rename clean the temporary directory and leave SQLite unchanged. Existing destinations for another session and unsafe paths are refused.

## Scope boundary

Archival does not:

- modify manuscript files;
- invoke an agent;
- run the PDF build;
- stage or commit files;
- decide that `agent_resolved` is human verification;
- replace the current pending/applied workflow.

After review, the human still decides whether and when to commit the generated archive.

## Validation

```bash
cd apps/book-pdf-review/chat
pnpm run check
npx --yes node@22.14.0 --test tests/review-archive.test.mjs

cd ../../..
python3 apps/book-pdf-review/scripts/ai_handoff_smoke_check.py
just review-check
```
