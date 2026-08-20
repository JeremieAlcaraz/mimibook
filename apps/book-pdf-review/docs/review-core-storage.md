# PDF Review Core SQLite storage

PDF Review Core stores active local review state in SQLite. The store is implemented in `chat/src/review/sqlite-store.ts`; migrations live in `chat/src/review/migrations.ts`.

This layer is operational persistence only. It does not expose HTTP routes, update the manuscript, or replace the explicit JSON/Markdown archive planned for completed sessions. The separate [`review-core-workflow.md`](review-core-workflow.md) service enforces the transition matrix above this store.

## Runtime and location

The adapter uses the official `node:sqlite` `DatabaseSync` API available in the CI-pinned Node.js 22.14.0 runtime. Node 22 documents this module at stability level 1, so all direct API usage remains isolated behind `ReviewStore` and the minimum runtime is pinned explicitly.

The Hono runtime opens:

```text
apps/book-pdf-review/data/<book-id>/review.sqlite
```

using:

```ts
const databasePath = defaultReviewDatabasePath(repositoryRoot);
const store = openReviewStore({ databasePath });
```

`apps/book-pdf-review/data/` is ignored by Git. SQLite database, WAL, and shared-memory files must never be committed.

Tests always use temporary directories or `:memory:` databases.

## SQLite configuration

Each connection enables:

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
```

Startup also runs `PRAGMA quick_check` and `PRAGMA foreign_key_check`. A failed integrity check stops startup rather than returning partially trusted review data.

The store uses synchronous transactions because PDF Review has one local Node gateway and small bounded records. `BEGIN IMMEDIATE` serializes writers; WAL still allows safe readers. Nested transactions are rejected explicitly.

## Schema

Migration `001_initial_review_store` creates:

| Table | Purpose |
| --- | --- |
| `review_migrations` | Applied versions, names, checksums, and timestamps |
| `review_sessions` | Versioned session payloads and stale-detection anchors |
| `review_annotations` | Text/layout annotations and indexed workflow status |
| `review_messages` | Annotation thread messages |
| `review_transitions` | Ordered status changes and resolution evidence |
| `review_claims` | At most one active claimant per annotation |
| `review_events` | Append-only Review Core event envelopes |

Canonical Review Core objects are stored as validated JSON while frequently queried identity, status, timestamp, and anchor fields are stored in indexed relational columns. Reads parse JSON through the v1 Zod schemas and verify that relational identities still match the payload.

Claims use `annotation_id` as their primary key. A conditional `INSERT ... ON CONFLICT DO UPDATE` provides atomic first-claim and expired-claim replacement for the Review Core service.

Migration `002_workflow_audit` adds the normalized action, request fingerprint, and linked audit event ID to transitions, plus a durable insertion sequence for events. This lets service retries survive process restarts without duplicating or ambiguously ordering workflow history.

Migration `003_visual_assets` stores validated bounded WebP evidence as SQLite BLOBs with versioned metadata, hashes, dimensions, and annotation/session foreign keys. Assets remain capped at 200 KB and are copied into the durable archive when a session completes.

## Migration rules

Migrations are contiguous from version 1 and contain a SHA-256 checksum of their SQL.

At startup the migrator:

1. creates the migration ledger if missing;
2. verifies all applied versions, names, and checksums;
3. refuses a database newer than the code;
4. applies each pending migration in `BEGIN IMMEDIATE`;
5. records the migration only after its SQL succeeds;
6. rolls back the whole migration on failure.

Never edit an applied migration. Add a new migration with the next integer version. Checksum drift is treated as a startup error because silently accepting changed history would make local databases irreproducible.

## Store boundary

The store currently provides typed primitives for:

- create, update, get, and list sessions;
- create, update, get, and list annotations;
- append and list thread messages;
- append and list transitions;
- atomically create, read, and release claims;
- append and list events;
- execute one atomic application transaction.

The following remain outside this issue:

- Hono `/__review/*` routes;
- viewer session and workflow controls;
- MCP access;
Completed-session export and the durable Git archive are documented in [`review-core-archive.md`](review-core-archive.md).

## Human-control boundary

SQLite records review state but grants no authority to change the manuscript. Agent evidence remains descriptive. `agent_resolved` and `human_verified` are separate states, and final verification remains an explicit human action.

## Validation

From `apps/book-pdf-review/chat/`:

```bash
pnpm typecheck
pnpm test
pnpm check:schemas
```

Store tests cover fresh creation, migrations, restart persistence, WAL, foreign keys, transaction rollback, writer contention, claims, checksum drift, newer databases, failed migration rollback, malformed evidence, and semantically corrupted JSON.

The repository-level regression suite remains:

```bash
just review-check
```
