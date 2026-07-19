# PDF Review chat workspace

Isolated Node/TypeScript workspace for the contextual chat epic. It builds a browser-only client bundle and a Hono gateway that serves public viewer assets and orchestrates the canonical Python rebuild worker. The existing Python PDF Review server remains the default launcher and fallback.

The gateway implements `/__health`, `/__build-status`, and `/__rebuild`. It does **not** add `/__chat`, load a provider key, change `public/index.html`, or replace any Python transformation.

## Requirements

- Node.js 20 or newer;
- pnpm 11.5.0 through Corepack or a compatible local installation;
- network access to the public-read Gitea npm registry over Tailscale.

All direct dependencies are pinned exactly. The five `@jeremie/chat-*` packages are fixed at `0.2.0`.

## Public registry access and credentials

The committed `.npmrc` contains only the scoped-registry URL. The published Chat SDK packages are readable without authentication, so installs and CI must not inject a PAT or persist a package credential:

```bash
cd tools/pdf-review/chat
NPM_CONFIG_USERCONFIG=/dev/null pnpm install --frozen-lockfile
```

`pnpm check:registry` rejects `_authToken`, username, password, or token environment names in the project configuration. Publishing packages remains outside this repository's scope and still requires separately managed credentials.

Gitea's npm metadata currently omits the `time` field used by pnpm's `minimumReleaseAge` policy. Do not disable supply-chain checks globally to hide that warning. Exact versions plus the integrity hashes in `pnpm-lock.yaml` are the current mitigation.

Gitea's automatic Actions job token does not currently provide package-repository authorization. This workspace deliberately avoids a broad PAT because public read access is sufficient. If the packages become private later, provision a dedicated read-only package PAT as an Actions secret rather than reusing an administrative token.

## Commands

From `tools/pdf-review/chat/`:

```bash
pnpm typecheck       # strict TypeScript check
pnpm build           # browser bundle + compiled server
pnpm test            # build and Node tests
pnpm check:registry  # require public registry routing with no credentials
pnpm check:bundle    # reject secrets, React, and Node built-ins in the bundle
pnpm smoke           # start the compiled gateway and probe its health endpoint
pnpm check           # all isolated workspace checks
pnpm dev             # Hono gateway on 127.0.0.1:8766; Python launcher remains default
```

Repository-level aliases are available through the root `justfile`.

## Continuous integration

The pull-request workflow installs pnpm `11.5.0`, clears `node_modules`, uses an isolated pnpm store, and runs an unauthenticated frozen install followed by `pnpm check`. `NPM_CONFIG_USERCONFIG=/dev/null` proves that the build does not depend on credentials from the runner profile.

The existing Python `just review-check` remains a separate gate. CI also runs `just pdf-review-hono-smoke`, which compares static assets and build status against the Python fallback before performing one real rebuild through Hono. Both pipelines must pass on every epic commit.

## Outputs

- `tools/pdf-review/public/chat-client.js`: ignored generated browser bundle, built as an IIFE without React;
- `tools/pdf-review/chat/dist/server/`: ignored compiled server output;
- `tools/pdf-review/chat/dist/meta/client-meta.json`: ignored esbuild dependency metadata.

The client bundle currently exposes `window.pdfReviewChatClient` but is not loaded by the viewer yet. Hono serves only `/public/*`, never the Python scripts or other tool internals. `GET /__health` is the supported gateway healthcheck; the temporary scaffold endpoint was removed.

## Isolation guarantees

- no root Node workspace;
- no changes to the manuscript or publication pipeline;
- no replacement or mutation of Python workers;
- no provider dependency or API key in browser code;
- no React dependency;
- no chat route or provider integration yet;
- rebuild behavior delegates to the unchanged Python worker;
- existing Python review commands continue to work without Node running.
