# Notice

This workspace (`apps/book-pdf-review/chat/`) adapts the agent-provider layer from
[Plannotator](https://github.com/backnotprop/plannotator) (`backnotprop/plannotator`),
used locally at `~/code/plannotator`, licensed under `MIT OR Apache-2.0`.

This is a **reappropriation**, not a package dependency: the adapted code becomes
part of `book-generator` and is maintained here going forward, with no automated
sync against future Plannotator releases.

Specific attributions are added file-by-file as providers are ported, starting
with the `AIProvider`/`AISession`/`AIMessage` contract layer (issue #109).

See `_factory/epic-pdf-review-agent-tools/spec.md` for the full migration
rationale and scope.
