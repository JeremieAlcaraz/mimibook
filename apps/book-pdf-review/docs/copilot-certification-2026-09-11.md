# Buttercup Copilot certification — 2026-09-11

Book root: `books/le-monde-va-vite-pas-nous`  
Book ID: `le-monde-va-vite-pas-nous`  
Issue: `mimibook#198`

## Result

**INFRASTRUCTURE PASS; ACTIVATION BLOCKED.**

The post-report activation attempt failed closed: Pi tried to initialize auth storage at `/srv/mimibook/.pi/agent`, but the hardened service cannot write there and no dedicated durable provider credential path has been provisioned. The runtime was immediately rolled back to chat-disabled and revalidated. End-to-end human UI certification therefore remains open.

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
- Hosted chat remains disabled until a dedicated durable, least-privilege Pi agent directory and provider credential are provisioned and the UI canary passes.
