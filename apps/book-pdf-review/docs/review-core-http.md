# PDF Review Core HTTP API

The Hono gateway mounts the typed local Review Core API under `/__review/*`. Routes translate bounded HTTP payloads into the Review Core service; they never update SQLite directly.

This API is available only from the Hono gateway. The Python fallback remains a rebuild/viewer rollback and does not implement Review Core persistence.

## Trust boundary

The gateway injects the current actor. Request bodies cannot provide or override actor type, actor ID, timestamps, generated IDs, PDF paths, Git commits, source-map hashes, manuscript paths, or Markdown line ranges.

The default local actor is:

```json
{ "type": "human", "id": "local-reviewer" }
```

`PDF_REVIEW_HUMAN_ID` may change the local ID. The API still fixes its type to `human`. Future assistant and MCP adapters must inject their own actor server-side or call `ReviewService` directly.

All JSON request bodies are limited to 256 KiB. Unknown properties are rejected.

## Canonical inputs

Creating a session accepts only a title and viewer-observed page count. The server derives:

- canonical `apps/book-pdf-review/public/book.pdf` path;
- PDF SHA-256 and byte size;
- current full Git commit;
- source-map version and SHA-256.

Annotation payloads send source block IDs, score, and match type. The server loads the selected book's namespaced `public/source-map.json`, verifies each block remains within the logical manuscript namespace `book/manuscript/chapters/`, validates line bounds against that book's canonical Markdown file, and reconstructs file/line candidates. The `book/...` prefix is a stable Review Core source-map namespace; it does not mean the repository still has a root `book/` directory. Browser-provided paths are not part of the request schema.

## Response envelope

Success:

```json
{ "data": {} }
```

Failure:

```json
{
  "error": {
    "code": "validation_error",
    "message": "The review request is invalid."
  }
}
```

Expected domain messages are exposed; unexpected errors, local paths, stack traces, SQLite details, and canonical file diagnostics are not.

## Capabilities

```http
GET /__review/capabilities
```

Returns schema version, injected actor identity, and request-body limit.

## Current inputs

```http
GET /__review/inputs?pageCount=82
```

Returns the server-derived PDF and source-map anchors for the viewer's current page count. The session controls compare the rendered PDF and source-map anchors with the selected session. The Git commit remains visible as provenance, but an unrelated commit alone does not produce a visual-staleness warning.

## Sessions

```http
POST /__review/sessions
Content-Type: application/json

{
  "title": "Review PDF du 4 août",
  "pageCount": 82
}
```

```http
GET /__review/sessions
GET /__review/sessions/:sessionId
GET /__review/sessions/:sessionId/annotations
GET /__review/sessions/:sessionId/events
```

Session creation is human-only and writes `session.created` in the same SQLite transaction.

Human-only close and resume actions use the same audited service boundary:

```http
POST /__review/sessions/:sessionId/actions
Content-Type: application/json

{ "action": "close" }
```

`resume` changes a closed session back to active. Repeating an already-satisfied action is an idempotent replay without another event. Archived sessions cannot be resumed or closed. Successful changes append `session.closed` or `session.resumed` atomically.

## Annotations

```http
POST /__review/annotations
Content-Type: application/json

{
  "sessionId": "rev_...",
  "target": {
    "type": "text",
    "quote": "Passage sélectionné",
    "pages": [42],
    "selectionRects": [],
    "source": {
      "score": 0.92,
      "matchType": "single_block",
      "blockIds": ["chapter-04-b0012"]
    }
  },
  "comment": "À clarifier",
  "reliability": {
    "status": "verify",
    "score": 0.92,
    "warnings": []
  }
}
```

```http
GET /__review/annotations/:annotationId
```

The server creates the ID, actor, timestamps, canonical source candidate, and initial `draft` workflow.

Layout annotations use `type: "layout"`, one normalized region, a layout category, nearby text, and bounded source references.

## Messages

```http
POST /__review/annotations/:annotationId/messages
GET  /__review/annotations/:annotationId/messages
```

The server stamps the message ID, session, annotation, actor, and timestamp. Message insertion and `annotation.message_added` are atomic.

## Transitions and claims

```http
POST /__review/annotations/:annotationId/transitions
```

Example:

```json
{
  "action": "mark_ready",
  "idempotencyKey": "viewer-ready-ann-42"
}
```

Reasons and evidence are required by their corresponding action schemas. The injected actor is passed to `ReviewService`; the HTTP layer cannot bypass the transition matrix.

```http
POST /__review/annotations/:annotationId/release
GET  /__review/annotations/:annotationId/claim
```

Transition retries with the same normalized request and idempotency key return the existing result. Reusing a key for different content returns `409`.

## Status codes

| Status | Meaning |
| --- | --- |
| `200` | Read, transition, claim lookup, or idempotent replay succeeded |
| `201` | Session, annotation, or message created |
| `400` | Invalid JSON, schema, ID, or canonical source reference |
| `403` | Injected actor lacks permission |
| `404` | Session or annotation does not exist |
| `409` | Invalid workflow state, claim conflict, or idempotency conflict |
| `413` | Request body exceeds 256 KiB |
| `415` | Request is not `application/json` |
| `503` | Review persistence unavailable, canonical inputs unavailable, or SQLite temporarily busy |
| `500` | Safe unexpected/store integrity failure |

## Runtime files

The server opens `apps/book-pdf-review/data/review.sqlite` by default. Override it for isolated automation with:

```dotenv
PDF_REVIEW_DATABASE_PATH=/tmp/pdf-review.sqlite
```

Smoke tests always use temporary database files and remove SQLite, WAL, and shared-memory artifacts after shutdown.

If the Review Store cannot open during gateway startup, Hono keeps Chat, rebuild, health, and static routes available. `/__review/*` returns a safe `503 review_unavailable` until persistence is repaired; the gateway does not silently create alternate review state.

## Viewer integration

The Hono viewer consumes the current-input, session, annotation-count, close, and resume routes through `_legacy/review-sessions.js` and its webapp adaptation. The selected session ID is the only Review Core value stored in browser storage; canonical session records remain in SQLite. If the API is unavailable, the controls disable safely while existing local Annotation drafts, Chat, rebuild, static serving, and the Python rollback remain usable.

## Validation

```bash
cd apps/book-pdf-review/chat
pnpm run check
npx --yes node@22.14.0 --test tests/review-canonical.test.mjs tests/review-http.test.mjs

cd ../../..
just review-check
```
