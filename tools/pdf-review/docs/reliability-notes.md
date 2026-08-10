# PDF-to-source matching reliability notes

This POC uses assisted text matching. It is not a perfect PDF sourcemap. The UI should help a reviewer and an AI agent decide whether a match is safe to edit directly or needs verification.

## Reliability contract

| Scenario | Expected status | Notes |
| --- | --- | --- |
| Short title or paragraph selection | reliable | Usually maps to one Markdown block with high confidence. |
| Selection starting mid-word | reliable when confidence is high | Normalization tolerates partial PDF selections. |
| Multi-paragraph selection in one local section | reliable / verify depending on span | Maps to `multi_block`; verify if confidence is below 0.75 or range is large. |
| Generated table of contents text | verify | May map to a likely Markdown heading, but the selected text is generated PDF text. |
| Cross-page selection, up to 2 pages | verify | Supported as an assisted range only; reviewer/agent must verify before editing. |
| Selection over more than 2 pages | unsupported | Split into smaller annotations for V1. |
| Very long selection | verify or unsupported | Source range may be incomplete; split if possible. |

## Repeatable smoke checks

Browser-backed source of truth:

```bash
python3 scripts/browser_reliability_smoke_check.py
```

The command starts a temporary local server and headless Chromium/Chrome, loads the real viewer, and runs `window.pdfReviewPoc.runReliabilitySmoke()` plus `window.pdfReviewPoc.runAnnotationExportSmoke()`. It fails on source-matching fixture failures, annotation export package failures, missing visual crop/fallback fields, thrown browser errors, unhandled rejections, and explicit `console.error(...)` calls. Use `--inject-export-smoke-failure` to verify missing export fields fail the runner. For manual debugging, open `http://localhost:8765/legacy/index.html?reliabilitySmoke=1`.

The viewer imports `_legacy/reliability-fixtures.js` and runs those fixtures through the actual `window.pdfReviewPoc.findMatch()` and `window.pdfReviewPoc.assessMatch()` functions used by the UI.

Fast local mirror:

```bash
python3 scripts/build_blocks.py
python3 scripts/reliability_smoke_check.py
```

The Python mirror remains useful for quick CLI feedback, but `browser_reliability_smoke_check.py` is the authoritative check for UI behavior.

Exported annotation packages include the same reliability status and warnings. Agents should treat `verify` and `unsupported` annotations as requiring source/context inspection before editing.

Visual crop previews in `visual_context` are bounded convenience evidence generated from the currently rendered PDF canvas. They help a reviewer verify the visible annotation area, but the source range and reliability warnings remain the editing contract. Missing crops are valid for manual quotes, unavailable canvases, or selections without rectangle metadata.

## Validation matrix

These are representative smoke tests used while implementing issue #6 and covered by both the browser-backed smoke check and `scripts/reliability_smoke_check.py`.

| Case | Quote shape | Expected source | Observed status |
| --- | --- | --- | --- |
| Title | `Le monde va vite, pas nous` | `chapters/06-le-monde-va-vite-pas-nous.md:1-1` | reliable, `single_block`, high confidence |
| TOC heading | `L’aide réelle respecte... 63 ...` | `chapters/08-technologie-outil-ou-climat-mental.md:61-61` | verify, `generated_toc_heading` |
| Partial mid-word | `aits limités, des batteries... Snake...` | `chapters/00-introduction-avant-meme-de-sortir-du-lit.md:13-13` | reliable, `single_block`, high confidence |
| Long intro section | `et une valise... regarder le plafon` | `chapters/00-introduction-avant-meme-de-sortir-du-lit.md:19-31` | reliable, `multi_block`, high confidence |
| Chapter 2 hyphenated passage | `récompense condi- tionnelle...` | `chapters/02-la-performance-est-devenue-une-ambiance.md:55-67` | reliable, `multi_block`, high confidence |
| Simulated cross-page drag | page 7 into page 8 | approximate intro range | verify; cross-page warning shown |
| Over two pages | page count > 2 | any source candidate | unsupported; split-selection warning shown |

## UI warnings

The viewer now labels risky matches instead of overclaiming precision:

- low confidence: verify before editing;
- generated TOC text: mapped to likely heading only;
- cross-page selection: verify source range;
- more than 2 pages: unsupported / split selection;
- very long selection: source range may be incomplete.

## Current recommendation

For editorial use, keep annotations small and local:

- ideal: one paragraph or one local section;
- acceptable: a multi-paragraph range on one page;
- acceptable with warning: drag across two pages;
- avoid: selecting more than two pages at once.
