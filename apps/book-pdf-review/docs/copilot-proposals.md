# Copilot proposal contract

Mimibook represents every remote editorial change as a durable, versioned proposal before a real Git workspace is involved. The runtime source of truth is `chat/src/proposals/`; Review Core persists the records and their immutable transition snapshots in SQLite.

## Product invariant

The workflow is working-tree first and commit last:

```text
agent edit -> visible revision/diff -> PDF rebuild -> human review
                                                   |-> reject/regenerate (no commit)
                                                   `-> explicit accept -> later commit/push
```

A content edit increments `revision` and invalidates previous preview and approval evidence. Every accepted action increments the separate optimistic-concurrency `version`. A future publication action is valid only after a human approves the exact current revision, content digest, and preview diff digest.

Issue #194 defines only this durable contract. It does not create a Git worktree, edit a manuscript, run a build, commit, push, or activate hosted writes.

## Lifecycle

- `draft`: durable proposal exists, without workspace changes.
- `editing`: an isolated workspace may produce an uncommitted revision.
- `rebuilding`: the current revision is being rendered.
- `preview_ready`: PDF and diff evidence match the current revision.
- `approved`: a human explicitly accepted that exact preview.
- `published`: a later adapter recorded a commit on the proposal's `copilot/*` branch.
- `rejected`: the human rejected the proposal without publication.
- `failed` / `conflict`: work stopped with explicit, recoverable evidence.

`regenerate` returns a rejected, failed, conflicted, or previewed proposal to `editing`. The next content change increments the revision and remains uncommitted.

## Persistence

Migration 4 adds:

- `review_proposals`: current proposal snapshots, creation idempotency, optimistic version, content revision, base commit, and `copilot/*` branch;
- `review_proposal_transitions`: immutable resulting snapshots for audit and idempotent replay.

Creation and transition keys are idempotent. Reusing a key with different input fails with a conflict instead of silently replaying unrelated work. SQLite updates compare the expected version so stale browser or agent requests cannot overwrite newer state.

## HTTP surface

When `ProposalService` is configured, Review Core exposes:

- `POST /__review/proposals`
- `GET /__review/proposals?bookId=<book-id>`
- `GET /__review/proposals/:proposalId`
- `GET /__review/proposals/:proposalId/transitions`
- `POST /__review/proposals/:proposalId/actions` for Reject and Regenerate only
- `POST /__review/proposals/:proposalId/accept` for a separate exact-preview acceptance
- `GET /__review/proposals/:proposalId/preview`
- `GET /__review/proposals/:proposalId/artifacts/pdf`
- `GET /__review/proposals/:proposalId/artifacts/source-map`

The preview route returns only repository-relative changed files, a bounded textual diff, revision/digest evidence, and revision-locked artifact URLs. Artifact requests repeat the revision, content digest, and diff digest; the server re-inspects the workspace and verifies the file hash before returning bytes with `private, no-store` caching. Stale, missing, binary, or oversized evidence fails explicitly and never falls back to the runtime mirror.

Proposal creation accepts a title, page count, and idempotency key. The server supplies the active book ID and resolves the base commit from canonical Review Core inputs; the browser cannot choose either authority boundary.

Requests are strictly validated and responses contain repository-relative artifacts only. Absolute host paths, credentials, and workspace implementation details are outside the contract.

## Workspace boundary

`ProposalWorkspacePort` is the narrow product/infra boundary. `UnixProposalWorkspace` speaks the bounded newline-JSON protocol on `/run/mimibook-workspaces/controller.sock`; tests use `FakeProposalWorkspace`.

In hosted mode, `/__chat` requires `x-mimibook-proposal-id`. The server never treats that header as authority on its own: `ProposalExecutionCoordinator` loads the durable proposal, verifies the active book and editable state, then asks the controller to prepare the exact proposal ID, base commit, and derived branch. Missing, stale, cross-book, concurrent, or mismatched contexts fail before an agent session starts.

The resolved absolute worktree and book paths exist only inside the server process so providers can set their working directory. They are never serialized in HTTP responses, prompts, controller requests, proposal evidence, or logs. Credentials remain solely in the controller service.

Each successful edit asks the controller to inspect the worktree and records its content digest and repository-relative changed files. The webapp polls the matching bounded diff every 750 ms, independently of PDF generation, so observed edits normally become visible within one second. Rebuild starts and finishes are attached to the same proposal; successful PDF and source-map artifacts are both hashed from that worktree. The browser switches to those artifacts only when their revision, content digest, diff digest, and on-disk hashes still match. A failed, aborted, timed-out, binary, or oversized result marks or presents the proposal as non-approvable.

The proposal panel exposes status, revision, base commit, changed files, textual diff, rebuild progress, Reject, Regenerate, and the separate Accept boundary added by #197. Accept first opens an explicit confirmation naming the exact revision and derived `copilot/*` branch. It is absent for stale or failed previews. The chat composer remains disabled until a durable editable proposal is selected, and every chat request carries that proposal ID for the server-side checks from #195.

## Publication boundary

Chat text and the generic proposal action route cannot approve or publish. `POST /accept` requires the literal `accept_exact_preview` confirmation plus the proposal version, base commit, revision, content digest, diff digest, PDF digest, source-map digest, and an idempotency key. `ProposalPublicationCoordinator` re-reads both artifacts before the first approval, persists the exact human acceptance, then asks the controller to publish with a derived idempotency key and one-line contextual commit title.

The product never supplies a branch to the controller's publish operation. Both sides derive `copilot/review-<proposal-ulid>`, and mismatched or `main` evidence fails closed. Only the controller owns Gitea credentials. The product persists the returned commit, branch, credential-free commit URL, and branch URL before requesting published-worktree cleanup.

A push failure leaves the proposal `approved` and visibly retryable. The persisted acceptance key lets a browser restart resume the same controller attempt without creating a divergent commit. A lost response after a successful push replays through the controller and proposal transition idempotently. Merge and integration into `main` remain human-only.

The agent still has no commit or push tool. Reject and Regenerate do not publish anything.
