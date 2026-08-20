# PDF Review Core schema v1

PDF Review Core uses one versioned vocabulary for the viewer, persistence layer, integrated assistant, and future MCP surface. The runtime source of truth is the Zod module in `chat/src/review/`; portable JSON Schema snapshots are committed under `schema/v1/`.

This contract defines data only. The separate SQLite layer persists validated records, but the schema itself does not mutate the manuscript, implement workflow transitions, or replace the existing annotation export. See [`review-core-storage.md`](review-core-storage.md).

## Versioning

Every durable envelope carries:

```json
{ "schemaVersion": 1 }
```

Readers must reject unknown major versions. A future incompatible format requires a new version and an explicit migration; the meaning of v1 fields must not be changed in place.

Identifiers use a prefixed ULID:

| Object | Prefix |
| --- | --- |
| Review session | `rev_` |
| Annotation | `ann_` |
| Thread message | `msg_` |
| Event | `evt_` |
| Bounded visual asset | `ast_` |

The prefixes make accidental cross-object references fail validation.

## Session anchors

A session records the exact review inputs:

- repository-relative PDF path, SHA-256, byte size, and page count;
- full Git commit hash;
- source-map version and SHA-256;
- lifecycle status: `active`, `closed`, or `archived`.

These anchors will let the persistence layer detect stale sessions when the PDF, source commit, or source map changes. The stale-session calculation itself belongs to the persistence/workflow issues, not to schema v1.

## Annotation targets

Annotations use a discriminated `target`.

### Text target

A text target contains the selected quote, PDF pages, normalized selection rectangles, and an optional source-map candidate.

### Layout target

A layout target contains one page, one normalized region, a layout category, nearby text, and zero or more source candidates.

Normalized coordinates are independent of zoom:

```text
0 <= x, y, width, height <= 1
x + width <= 1
y + height <= 1
```

## Reliability is not workflow

Mapping reliability describes how trustworthy the PDF-to-source identification is:

```text
reliable | verify | unsupported
```

Workflow describes what humans and agents have done with the annotation:

```text
draft
ready
acknowledged
in_progress
needs_clarification
dismissed
agent_resolved
human_verified
```

The two fields remain independent. An unsupported source mapping can still be manually resolved and human-verified.

`agent_resolved` and `human_verified` records require resolution evidence. `dismissed` and `needs_clarification` require a reason. The transition matrix and actor permissions are enforced by the service documented in [`review-core-workflow.md`](review-core-workflow.md).

## Resolution evidence

Resolution evidence records:

- a human-readable summary;
- repository-relative changed files;
- tests and their results;
- build status and optional artifact;
- optional full commit hash and HTTPS pull-request URL.

Absolute paths, Windows paths, path traversal such as `../`, malformed hashes, and unknown result states are rejected.

Evidence records describe work; they do not authorize applying or saving changes. Human verification remains a separate explicit workflow state.

## Bounded visual assets

Visual evidence uses `ast_` IDs and records its session, annotation, page, crop kind, WebP media type, dimensions, byte size, SHA-256, and creation time. Binary bytes remain in SQLite operational state and become generated `.webp` files in the durable archive. The schema caps assets at 900×1200 and 200 KB; signature, dimensions, size, and hash are verified separately against the bytes.

## Threads and events

Thread messages belong to one session and one annotation and identify their human, assistant, agent, or system author.

Events use immutable envelopes with a timestamp, actor, event type, session, optional annotation, and bounded string metadata. Session lifecycle events include `session.created`, `session.closed`, `session.resumed`, and terminal `session.archived`. SQLite persists events append-only, and the workflow service creates them atomically with each mutation.

## Portable artifacts

Generate the committed JSON Schema files after changing the Zod source:

```bash
cd apps/book-pdf-review/chat
pnpm run schema:generate
```

Verify that committed artifacts are current:

```bash
pnpm run check:schemas
```

The full PDF Review check includes schema validation:

```bash
just review-check
```

## Compatibility boundary

Schema v1 does not change the current browser annotation export or `prepare_ai_handoff.py`. Review Core can emit the historical `schema_version: 2` pending handoff explicitly, while its versioned session archive remains a separate durable format.
