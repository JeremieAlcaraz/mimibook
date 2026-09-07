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
- `POST /__review/proposals/:proposalId/actions`

Proposal creation accepts a title, page count, and idempotency key. The server supplies the active book ID and resolves the base commit from canonical Review Core inputs; the browser cannot choose either authority boundary.

Requests are strictly validated and responses contain repository-relative artifacts only. Absolute host paths, credentials, and workspace implementation details are outside the contract.

## Workspace boundary

`ProposalWorkspacePort` is the narrow product/infra boundary. The #194 implementation includes only `FakeProposalWorkspace` for deterministic isolation tests. The Buttercup implementation belongs to infra#764 and the tool integration belongs to mimibook#195.

The port identifies workspaces by proposal ID and returns content digests, repository-relative changed files, and revision numbers. It must never return an absolute worktree path or credential.
