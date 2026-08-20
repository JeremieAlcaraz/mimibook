# Notice

This workspace (`apps/book-pdf-review/webapp/`) adapts design tokens and UI component
structure from [Plannotator](https://github.com/backnotprop/plannotator)
(`backnotprop/plannotator`), used locally at `~/code/plannotator`, licensed under
`MIT OR Apache-2.0`.

This is a **reappropriation**, not a package dependency: the adapted code becomes
part of `book-generator` and is maintained here going forward, with no automated
sync against future Plannotator releases.

The adapted areas include:

- Catppuccin theme tokens and theme plumbing (T03 / issue #90);
- Button, Tabs, Tooltip, OverlayScrollArea, SparklesIcon, and class-name
  primitives (T04 / issue #91);
- the top-bar and resizable side-panel patterns (T05–T07 / issues #92–#94);
- Annotation and Chat panel presentation patterns, adapted to PDF Review's
  schema and server contracts (T10 / issue #97 and T12 / issue #99).

The PDF renderer, source sidebar, Review Core client, and PDF Review-specific
workflow are original integration code or migrations from the existing legacy
viewer, not copied Plannotator components. Deliberate divergences are documented
near their call sites when they are needed for PDF Review.

This notice covers the current committed adaptation. Future changes must retain
this attribution and must not imply that `book-generator` is an official
Plannotator distribution.

See `_factory/epic-pdf-review-plannotator-ui/spec.md` for the full migration
rationale and scope.
