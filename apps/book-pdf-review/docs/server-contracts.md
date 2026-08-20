# PDF Review Python server contracts

This document freezes the observable behavior of `scripts/dev_server.py` before the Hono gateway migration in epic #45. The executable reference is `tests/test_dev_server_contract.py`.

The Python server remains the fallback until the Hono gateway passes these contracts and the full PDF Review smoke suite. This baseline records existing behavior; it does not require a replacement server to preserve accidental exposure of non-public files or prevent deliberate, reviewed improvements.

## Process contract

The launcher starts the server from the repository root:

```bash
python3 apps/book-pdf-review/scripts/dev_server.py --host 127.0.0.1 --port 8765
```

| Property | Current behavior |
| --- | --- |
| Server | Python `ThreadingHTTPServer` |
| Default bind | `127.0.0.1:8765` |
| Static root | `apps/book-pdf-review/` |
| Viewer URL | `/legacy/index.html` |
| Worker command | `[sys.executable, "apps/book-pdf-review/scripts/rebuild_pdf.py"]` |
| Worker `cwd` | Repository root |
| Worker I/O | Text mode, stdout and stderr captured |
| Worker timeout | None |
| Rebuild serialization | None; concurrent requests can start concurrent workers |
| Request body | Ignored by `POST /__rebuild` |
| Credentials | None accepted or exposed by the Python server |

Only assets beneath `/public/` are part of the intended static compatibility contract. The Python static root currently includes the entire tool directory, but the Hono gateway should narrow static serving to public assets rather than reproduce that incidental exposure.

## Common JSON response contract

JSON endpoint responses are UTF-8 documents with a trailing newline and these headers:

```text
Content-Type: application/json; charset=utf-8
Content-Length: <encoded byte length>
```

`Date` and `Server` are implementation-specific and are not parity requirements.

Query strings are ignored when matching `GET /__build-status` and `POST /__rebuild`.

## `GET /__build-status`

The endpoint reads `apps/book-pdf-review/public/build-status.json` on every request.

### Before any status file exists

Status: `200 OK`

```json
{
  "status": "unknown",
  "message": "No rebuild has run yet."
}
```

### When the status file exists

Status: `200 OK`

The response is the complete JSON object currently stored in `build-status.json`. The rebuild worker normally writes one of the following states:

- `running`, with `updated_at` and `output`;
- `failed`, with `updated_at`, `step`, `returncode`, and bounded `stderr`;
- `ok`, with the successful rebuild fields described below.

The server does not cache, reshape, or validate the persisted object.

## `POST /__rebuild`

The endpoint synchronously runs the Python rebuild worker. The HTTP connection remains open until the process exits. The request body is ignored.

### Successful worker with JSON stdout

Status: `200 OK`

The server returns the worker's JSON object and overwrites/adds a server-measured integer `elapsed_ms`. A canonical response contains at least:

```json
{
  "status": "ok",
  "pdf": "public/book.pdf",
  "source_map": "public/source-map.json",
  "pdf_bytes": 123456,
  "elapsed_ms": 1000,
  "mode": "canonical-reader-build",
  "stdout": "..."
}
```

The executable rebuild-loop smoke additionally requires:

- `pdf_bytes` to be an integer greater than 100,000;
- the PDF and source map files to exist;
- the source map to be greater than 100,000 bytes;
- `GET /__build-status` to report `status: ok` and the PDF path;
- the cache-busted viewer to render at least one page with selectable PDF text.

### Successful worker with non-JSON stdout

Status: `200 OK`

This compatibility fallback is returned:

```json
{
  "status": "ok",
  "stdout": "<complete worker stdout>",
  "elapsed_ms": 1000
}
```

### Failed worker

Status: `500 Internal Server Error`

```json
{
  "status": "failed",
  "elapsed_ms": 1000,
  "returncode": 1,
  "stdout": "<last 4000 characters>",
  "stderr": "<last 4000 characters>"
}
```

Worker failures are represented as JSON and do not expose a Python traceback through this endpoint.

## Static asset contract

The gateway must preserve these intended behaviors:

- `/legacy/index.html` returns the archived viewer HTML with `200`;
- cache-busting query strings such as `?pdfBust=...` do not change file resolution;
- `/public/book.pdf`, `/public/source-map.json`, and other viewer assets remain accessible;
- missing static files return `404`;
- normal MIME types are emitted for HTML, JavaScript, JSON, PDF, and text assets.

The exact HTML body of a static `404`, directory listing behavior, stdlib `Server` header, and access to files outside `/public/` are not migration requirements.

## Unknown routes and unsupported methods

- An unknown `POST` returns the Python server's standard HTML `404` containing `Unknown endpoint`.
- Unknown `GET` requests fall through to static-file handling.
- No chat endpoint exists in the fallback server.
- `HEAD`, `PUT`, `PATCH`, `DELETE`, and `OPTIONS` have no custom API contract today.

The Hono gateway may return a structured error for new routes, but the parity suite must explicitly distinguish intentional changes from regressions.

## Executable checks

Run the isolated HTTP/worker contract suite:

```bash
just pdf-review-contracts
```

Run the Hono/Python static, status, and real-rebuild parity smoke on test ports:

```bash
just pdf-review-hono-smoke
```

Run the contract suite plus the real PDF build, browser, annotation, and handoff checks:

```bash
just review-check
```

The isolated suite uses a temporary static tree and mocks only the rebuild subprocess. It covers successful JSON output, legacy non-JSON output, worker failure, persisted build status, cache-busted static assets, missing assets, and unknown POST routes without modifying generated review artifacts.

## Current Hono gateway behavior

The test-port gateway under `chat/` now preserves the intended Python contracts for public static assets, build status, successful rebuilds, non-JSON success output, and bounded failure diagnostics. It invokes the unchanged `rebuild_pdf.py` worker from the repository root.

Intentional differences are explicit:

- Hono serves only `/public/*`; Python's accidental access to `scripts/` is not reproduced.
- `GET /__health` is a supported Hono-only healthcheck; the temporary `/__workspace-health` route was removed.
- `GET /__chat-capabilities` reports whether Chat and its one-shot bounded WebP input are available, plus public size/dimension limits; it exposes no provider credential or private configuration.
- `/__review/*` exposes the typed local Review Core API. It derives PDF/source anchors and manuscript source candidates server-side, injects actor identity, limits JSON bodies to 256 KiB, and maps validation, permission, conflict, busy, and unavailable states to structured errors. If persistence cannot open, only this namespace returns a safe `503`; Chat, rebuild, health, and static routes remain available. See [`review-core-http.md`](review-core-http.md).
- Hono supports request/shutdown cancellation and a configurable worker timeout. The default remains no timeout for Python parity.
- A cancelled request maps to `499`; an explicitly configured worker timeout maps to `504` with `error: worker_timeout`.
- Unknown route bodies may differ, but their status remains `404`.

The cutover is complete: `just pdf-review` and the launcher's default `--server` use Hono. `just pdf-review-hono` is the explicit equivalent. The canonical Python transformations remain unchanged behind Hono.

## Hono rollback contract

The validated rollback is intentionally simple:

```bash
just pdf-review-python
# or
python3 apps/book-pdf-review/scripts/launch.py --build --server python
```

The cutover proof is reproducible:

1. `just pdf-review-contracts` freezes the Python HTTP/worker reference.
2. `just pdf-review-hono-smoke` compares Python and Hono, exercises both launcher lifecycles, and streams a canonical-context Chat response through a mock model.
3. `just review-check` runs the Hono rebuild/viewer loop, browser reliability, annotation export, and AI handoff.
4. CI verifies that intentionally invalid annotation and cutover fixtures fail.
5. The Python server requires no Node installation and remains covered by an actual launcher/rebuild smoke.
6. Hono continues to orchestrate the existing Python workers; the cutover did not replace the publication or Markdown transformation pipeline.

If Hono fails startup, rebuild, status polling, static loading, Chat configuration, Review Core persistence, or browser readiness, stop it and run `just pdf-review-python`. The Python rollback keeps PDF review/rebuild available but intentionally has no persistent `/__review/*` API. Do not delete `dev_server.py` while this rollback contract is active.
