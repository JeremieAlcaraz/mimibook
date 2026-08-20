# PDF Review chat workspace

Isolated Node/TypeScript workspace for the contextual chat epic. It builds a browser-only client bundle and the default Hono gateway that serves public viewer assets and orchestrates the canonical Python rebuild worker. The existing Python server remains available through the explicit rollback command.

The gateway implements `/__health`, `/__build-status`, `/__rebuild`, the typed local `/__review/*` API, and a separately configured read-only `/__chat`. It does not change `_legacy/index.html` or replace any Python transformation.

## Requirements

- Node.js 22.14.0 or newer (required by the built-in Review Core SQLite adapter);
- pnpm 11.5.0 through Corepack or a compatible local installation;
- network access to the public-read Gitea npm registry over Tailscale.

All direct dependencies are pinned exactly. The five `@jeremie/chat-*` packages are fixed at `0.2.0`.

## Public registry access and credentials

The committed `.npmrc` contains only the scoped-registry URL. The published Chat SDK packages are readable without authentication, so installs and CI must not inject a PAT or persist a package credential:

```bash
cd apps/book-pdf-review/chat
NPM_CONFIG_USERCONFIG=/dev/null pnpm install --frozen-lockfile
```

`pnpm check:registry` rejects `_authToken`, username, password, or token environment names in the project configuration. Publishing packages remains outside this repository's scope and still requires separately managed credentials.

Gitea's npm metadata currently omits the `time` field used by pnpm's `minimumReleaseAge` policy. Do not disable supply-chain checks globally to hide that warning. Exact versions plus the integrity hashes in `pnpm-lock.yaml` are the current mitigation.

Gitea's automatic Actions job token does not currently provide package-repository authorization. This workspace deliberately avoids a broad PAT because public read access is sufficient. If the packages become private later, provision a dedicated read-only package PAT as an Actions secret rather than reusing an administrative token.

## Commands

From `apps/book-pdf-review/chat/`:

```bash
pnpm typecheck       # strict TypeScript check
pnpm build           # browser bundle + compiled server
pnpm test            # build and Node tests
pnpm schema:generate # rebuild committed Review Core JSON Schema v1 artifacts
pnpm check:schemas   # reject missing or stale Review Core schema artifacts
pnpm check:registry  # require public registry routing with no credentials
pnpm check:bundle    # reject secrets, React, and Node built-ins in the bundle
pnpm smoke           # start the compiled gateway and probe health + Review API
pnpm check           # all isolated workspace checks
pnpm dev             # Hono gateway on 127.0.0.1:8766
```

Repository-level aliases are available through the root `justfile`. The supported integrated launcher is `just pdf-review` (`just pdf-review-hono` is the explicit equivalent); it installs this workspace on first use, builds both outputs, waits for gateway health, opens the viewer, and owns process cleanup. `just pdf-review-python` bypasses Node completely for rollback.

## Read-only review chat runtime

The consuming application uses the Pi coding-agent SDK by default. Pi reuses the local provider and authentication configuration from `~/.pi/agent`; the repository does not require an OpenAI key or a provider secret in `.env`.

Then run:

```bash
just pdf-review-hono
```

Set `PDF_REVIEW_CHAT_ENABLED=false` to exercise the disabled-chat boundary. `PDF_REVIEW_VISUAL_INPUT` is currently false because the agentic Pi session accepts text only; visual evidence remains a deferred capability until image input is wired through explicitly. Provider credentials stay in Pi's local configuration and are never sent to the browser or included in HTTP errors. Direct `pnpm dev` usage still does not load the repository `.env`; it uses the same local Pi configuration from the current environment.

The Review Core API stores operational state under `apps/book-pdf-review/data/<book-id>/review.sqlite` by default, keeping each book's sessions isolated. `PDF_REVIEW_DATABASE_PATH` may point automation at an isolated database, and `PDF_REVIEW_HUMAN_ID` changes the server-injected local human ID without allowing the browser to choose its actor type. The complete route and error contract is documented in [`../docs/review-core-http.md`](../docs/review-core-http.md).

After `pnpm build:server`, the explicit `scripts/export-review-handoff.mjs` and `scripts/archive-review-session.mjs` commands can export ready annotations to the historical schema v2 inbox or archive a fully terminal session. Root `just` recipes provide the supported invocation; see [`../docs/review-core-archive.md`](../docs/review-core-archive.md).

The viewer’s visual context is opt-in per question and never enabled automatically. A visual-looking question or uncertain source match may display a suggestion, but only the checkbox can attach an image. The browser creates one WebP page preview at send time, capped at 900×1200 and 200 KB, and strips it from local chat history after the request. The server verifies the actual WebP payload and accepts files only on the latest user message when matching visual metadata and server capability are present. `GET /__chat-capabilities` exposes the current visual-input capability and limits without revealing provider credentials or configuration details.

Requests use the portable Chat SDK envelope:

```json
{
  "resource": {
    "pageNumber": 42,
    "visibleText": "Bounded PDF text",
    "selectedText": "Optional bounded selection",
    "sourceBlockIds": ["chapter-04-b0012"]
  },
  "messages": [
    {"id": "question-1", "role": "user", "parts": [{"type": "text", "text": "Ce passage est-il clair ?"}]}
  ]
}
```

The server bounds the resource, resolves IDs through `public/source-map.json`, reloads the corresponding Markdown lines, and injects canonical review-phase and voice constraints. The adapter exposes an empty tool set: it can advise, but cannot edit, patch, rebuild, or execute commands.

## Continuous integration

The pull-request workflow installs pnpm `11.5.0`, clears `node_modules`, uses an isolated pnpm store, and runs an unauthenticated frozen install followed by `pnpm check`. `NPM_CONFIG_USERCONFIG=/dev/null` proves that the build does not depend on credentials from the runner profile.

`just review-check` now includes the Hono/Python parity smoke, both launcher paths, a contextual mock-model cutover smoke, the real rebuild/browser/annotation checks, and the handoff checks. CI also proves that intentionally corrupted annotation and cutover fixtures fail as expected.

## Outputs

- `apps/book-pdf-review/_legacy/chat-client.js`: ignored generated browser bundle for the legacy viewer, built as an IIFE without React;
- `apps/book-pdf-review/chat/dist/server/`: ignored compiled server output;
- `apps/book-pdf-review/chat/dist/meta/client-meta.json`: ignored esbuild dependency metadata.

The client bundle exposes `window.pdfReviewChatClient`, including `createPdfReviewChat()`. The viewer loads it lazily when the Chat tab is opened, so an absent generated bundle cannot regress Annotation mode. Hono serves only `/public/*`, never the Python scripts or other tool internals. `GET /__health` is the supported gateway healthcheck; `GET /__review/capabilities` reports the Review Core schema/actor boundary; the temporary scaffold endpoint was removed.

## Isolation guarantees

- no root Node workspace;
- no changes to the manuscript or publication pipeline;
- no replacement or mutation of Python workers;
- no provider API key in browser code;
- no React dependency;
- the chat route is unavailable only when `PDF_REVIEW_CHAT_ENABLED=false` or Pi cannot start a configured provider;
- validated block IDs are resolved to canonical Markdown server-side;
- the Pi adapter exposes only the scoped `read_file`, `edit_file`, `rebuild`, `git_log`, and `git_diff` tools;
- edits and rebuilds require an explicit user request and remain subject to human review;
- rebuild behavior delegates to the unchanged Python worker;
- existing Python review commands continue to work without Node running.
