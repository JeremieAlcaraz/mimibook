# Buttercup Copilot certification — 2026-09-11

Book root: `books/le-monde-va-vite-pas-nous`  
Book ID: `le-monde-va-vite-pas-nous`  
Issue: `mimibook#198`

## Result

**PASS — hosted Copilot activated and certified end to end.**

The first activation attempt failed closed because Pi had no dedicated writable agent directory. Buttercup now uses `/var/lib/mimibook/pi-agent` with a scoped MiniMax identity outside Git, Mutagen and proposal worktrees. The human UI canary completed request, isolated edit, PDF rebuild, exact-preview acceptance and publication as commit `0f640ce24d56c74dd19fb819008bdbede3f24c18` on its derived `copilot/*` branch while `main` stayed unchanged.

## Live evidence

- Disposable controller canary published commit `cc2a4b434a8362e1a31fd75d91c22181956f9ec0` to its derived `copilot/review-*` branch.
- Gitea rejected the same bot commit on `main`; remote `main` stayed unchanged.
- The canary branch and workspace were deleted after verification.
- Mutagen was paused to simulate Marigold being unavailable. Buttercup restarted and recovered the Mimibook and workspace-controller services independently. Mutagen was then resumed and checked in `one-way-replica` mode.
- The runtime smoke rebuilt the canonical PDF, recovered a killed backend child, then recovered Process Compose through systemd.
- Restic snapshot `3fd2f5709460` restored successfully into an isolated directory. Review Core and workspace-system state validated; live data was not replaced.

## Failure and concurrency evidence

The final #197 suites passed 209 backend and 228 webapp tests. They cover concurrent acceptance, stale base/revision/content/diff/PDF/source-map evidence, interrupted publication retry, controller/Git failures, malformed responses, forbidden branch evidence, interrupted rebuilds and isolated proposal sessions. The controller's ten local-bare-repository tests also passed.

## Boundaries retained

- Accept remains a separate exact-preview action; chat text cannot approve.
- Reject and Regenerate do not commit or push.
- Publication has no caller-selected branch and is limited to the derived `copilot/*` branch.
- Merge and `main` remain human-only.
- Credentials remain controller-only.
- Hosted chat is enabled with the dedicated Pi state path; merge and `main` remain human-only.
