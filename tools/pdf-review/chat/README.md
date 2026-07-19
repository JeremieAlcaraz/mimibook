# PDF Review chat workspace

Isolated Node/TypeScript workspace for the contextual chat epic. It prepares a browser-only client bundle and a minimal Hono server build while the existing Python PDF Review server remains the default and fallback.

This scaffold does **not** add `/__chat`, proxy `/__rebuild`, load a provider key, or change `public/index.html`. Those integrations belong to later issues in epic #45.

## Requirements

- Node.js 20 or newer;
- pnpm 11.5.0 through Corepack or a compatible local installation;
- a Gitea package token with read access to Jérémie's npm registry.

All direct dependencies are pinned exactly. The five `@jeremie/chat-*` packages are fixed at `0.2.0`.

## Registry authentication without committed secrets

The committed `.npmrc` contains only the public scoped-registry URL. Never add `_authToken`, `GITEA_NPM_TOKEN`, provider keys, or credentials to that file.

pnpm 11 protects credentials by expanding environment placeholders only from a trusted user-level auth file. Prepare one outside the repository:

```bash
mkdir -p ~/.config/pnpm
cp tools/pdf-review/chat/.npmrc.example ~/.config/pnpm/pdf-review-gitea.npmrc
chmod 600 ~/.config/pnpm/pdf-review-gitea.npmrc
export GITEA_NPM_TOKEN='...'
export NPM_CONFIG_USERCONFIG="$HOME/.config/pnpm/pdf-review-gitea.npmrc"
```

Then install from the workspace:

```bash
cd tools/pdf-review/chat
pnpm install --frozen-lockfile
```

The example keeps `${GITEA_NPM_TOKEN}` as a placeholder. Do not replace it inside the repository. For one-off automation, generate an ephemeral user config, run pnpm with `NPM_CONFIG_USERCONFIG` pointing to it, then delete it.

## Commands

From `tools/pdf-review/chat/`:

```bash
pnpm typecheck       # strict TypeScript check
pnpm build           # browser bundle + compiled server
pnpm test            # build and Node tests
pnpm check:bundle    # reject secrets, React, and Node built-ins in the bundle
pnpm smoke           # start the compiled server and probe its health endpoint
pnpm check           # all workspace checks
pnpm dev             # temporary isolated server on 127.0.0.1:8766
```

Repository-level aliases are available through the root `justfile`.

## Outputs

- `tools/pdf-review/public/chat-client.js`: ignored generated browser bundle, built as an IIFE without React;
- `tools/pdf-review/chat/dist/server/`: ignored compiled server output;
- `tools/pdf-review/chat/dist/meta/client-meta.json`: ignored esbuild dependency metadata.

The client bundle currently exposes `window.pdfReviewChatClient` but is not loaded by the viewer yet. The server exposes only `GET /__workspace-health`; the final unified gateway routes are deliberately deferred.

## Isolation guarantees

- no root Node workspace;
- no changes to the manuscript or publication pipeline;
- no replacement or mutation of Python workers;
- no provider dependency or API key in browser code;
- no React dependency;
- no chat or rebuild route contract introduced by this scaffold;
- existing Python review commands continue to work without Node running.
