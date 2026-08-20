# PDF Review Core workflow service

`chat/src/review/service.ts` is the single mutation boundary for annotation workflow state. Viewer routes, the integrated assistant, and the future MCP adapter must call this service rather than updating SQLite records directly.

The service does not expose HTTP endpoints, modify manuscript files, run builds, or decide that a result is human-verified on behalf of a person.

## Nominal lifecycle

```text
draft
  └─ human: mark_ready → ready
       └─ agent: acknowledge/claim → acknowledged
            └─ owning agent: start → in_progress
                 └─ owning agent + evidence: mark_agent_resolved → agent_resolved
                      └─ human + evidence: verify_human → human_verified
```

Alternative states:

```text
acknowledged | in_progress
  └─ owning agent + reason: request_clarification → needs_clarification
       └─ human: mark_ready → ready

non-terminal state
  └─ human + reason: dismiss → dismissed

dismissed | agent_resolved | human_verified
  └─ human + reason: reopen → ready
```

An owning agent may explicitly release `acknowledged` or `in_progress` work back to `ready` with a reason.

## Permissions

| Action | Required actor | Additional requirements |
| --- | --- | --- |
| `mark_ready` | Human | Current state is `draft` or `needs_clarification` |
| `acknowledge` / claim | Agent | Annotation is `ready`, or an existing claim has expired |
| `start` | Agent | Actor owns the active claim |
| `request_clarification` | Agent | Actor owns the active claim; reason required |
| `mark_agent_resolved` | Agent | Actor owns the active claim; evidence required |
| `dismiss` | Human | Reason required |
| `verify_human` | Human | Current state is `agent_resolved`; evidence required |
| `reopen` | Human | Reason required |
| release claim | Agent | Actor owns the active claim; reason required |

Assistant and system actors cannot change annotation workflow state. Human-created sessions and draft annotations, plus human/assistant/agent/system thread messages, already pass through separately audited service methods.

`human_verified` is not an alias for successful tests. It records an explicit human review of the rebuilt output.

## Session lifecycle, creation, and threads

New sessions must be active, human-created, and have no `closedAt` value. A human may close an active session and later resume it; each change updates the session and appends `session.closed` or `session.resumed` in one transaction. Repeating the current action is a replay without duplicate events. Archived sessions remain terminal and cannot be resumed.

New annotations must be human-created drafts inside an active session. Thread messages may be authored by any valid Review Core actor.

Session creation, session lifecycle changes, annotation creation, and message insertion each write their corresponding immutable audit event in the same SQLite transaction. A failed event insertion rolls back the changed record.

## Claims

Claims are stored atomically with one row per annotation. The default lease lasts 15 minutes and can be configured between one millisecond and 24 hours by the service owner.

- the first agent claim succeeds;
- another active claim conflicts;
- only the owner may start, resolve, request clarification, or release;
- an expired claim can be replaced atomically;
- takeover is audited even when the workflow status remains `acknowledged` or `in_progress`;
- clarification, resolution, dismissal, reopen, and explicit release clear the active claim where applicable.

The service uses SQLite `BEGIN IMMEDIATE`, so claim replacement, annotation update, transition insertion, and event insertion form one transaction.

## Idempotency

Every annotation workflow command requires an idempotency key. The service stores:

- the key;
- a SHA-256 fingerprint of the normalized request;
- the linked audit event ID.

Repeating the same normalized request with the same key returns the existing transition and event without adding records. Reusing the key for different content returns a conflict.

Idempotency survives gateway and store restarts because it is persisted in migration `002_workflow_audit`. The same migration gives events a durable insertion sequence for deterministic audit ordering. Session close/resume operations are state-idempotent: repeating an already satisfied action returns a replay without another event.

## Audit records

A successful mutation writes an ordered transition containing:

- session and annotation IDs;
- previous and next workflow states;
- action;
- actor;
- reason and evidence where applicable;
- idempotency key and request fingerprint;
- linked event ID and timestamp.

It also writes one immutable event:

```text
annotation.workflow_changed
annotation.claimed
annotation.released
```

Event metadata contains the action, previous state, next state, idempotency key, and transition sequence. Expired claim takeovers are explicitly marked.

If updating the annotation, changing the claim, inserting the transition, or inserting the event fails, SQLite rolls the entire operation back.

## Generated IDs

`review/ids.ts` generates prefixed ULIDs using a 48-bit timestamp and 80 bits of cryptographic entropy:

```text
rev_... session
ann_... annotation
msg_... message
evt_... event
ast_... bounded visual asset
```

The prefixes remain validated by the v1 schemas.

## Out of scope

This service is connected to the typed Hono `/__review/*` routes and the viewer's human session controls. It is not yet connected to:

- annotation thread UI;
- AI SDK tools;
- MCP;
- PDF rebuild or manuscript editing.

Completed-session export now calls the human-only `archiveSession` service transition after durable archive files have been validated. See [`review-core-archive.md`](review-core-archive.md).

Those callers must use this service when they are introduced.

## Validation

```bash
cd apps/book-pdf-review/chat
pnpm run check
npx --yes node@22.14.0 --test tests/review-service.test.mjs

cd ../../..
just review-check
```

The service tests cover the complete lifecycle, forbidden transitions, permissions, evidence, idempotent replay across restarts, claim conflicts and expiry, release, clarification, dismissal, reopen, audit contents, and transaction rollback after an audit failure.
