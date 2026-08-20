# Legacy PDF Review viewer contracts

This document freezes the observable visual and functional behavior of the current
vanilla HTML/JS viewer (`apps/book-pdf-review/_legacy/index.html`, served by the Hono/Python
gateway at `GET /legacy/index.html`) **before** the Plannotator-style React/Vite/Tailwind
migration (epic #87). It is the baseline the new webapp workspace must match functionally,
and the reference the visual redesign is measured against.

The server-side contracts (Hono/Python HTTP, `/__rebuild`, `/__build-status`, `/__chat`,
`/__review/*`) are already frozen in [`server-contracts.md`](server-contracts.md) and
[`review-core-http.md`](review-core-http.md). This document only covers the **client**:
the single-file viewer's markup, styling, state, and behavior. The new webapp must keep
consuming the same server endpoints without modification.

## Baseline screenshots

Captured against a freshly built PDF (`just pdf-review`, Hono gateway, no review session
selected) at default viewport width:

- [`baseline-screenshots/legacy-viewport.png`](baseline-screenshots/legacy-viewport.png) —
  Annotation tab, default state (top bar, session controls, mode tabs, reading context,
  empty quote/comment fields).
- [`baseline-screenshots/legacy-full-page.png`](baseline-screenshots/legacy-full-page.png) —
  same view, full page capture.
- [`baseline-screenshots/legacy-chat-tab.png`](baseline-screenshots/legacy-chat-tab.png) —
  Chat tab selected, empty question field, disabled visual-context checkbox before chat
  capabilities load.

These are the "before" reference for side-by-side comparison once the Plannotator-style
chrome (top bar, resizable side panel, Annotation/Chat tabs) lands.

## Page structure

```text
<body>
  <header>                          sticky top bar, dark background (#161412)
    <h1>PDF Review POC</h1>
    <button id="useSelection">      Use selected text
    <button id="save">              Save annotation
    <button id="export">            Export JSON
    <button id="rebuildPdf">        Rebuild PDF (calls POST /__rebuild)
    <button id="resetAnnotations">  Reset annotations (clears local annotations)
    <span id="status">              inline status text
  <main>                            CSS grid: viewer (flex) | aside (390px fixed)
    <section id="viewer">           PDF.js-rendered pages, scrollable
    <aside>                         sticky right panel, light background (#fffaf1)
      <section id="reviewSessionControls">   Review Core session card
      <div class="mode-tabs">                Annotation / Chat tab switcher
      <section id="annotationPanel">         default visible mode-panel
      <section id="chatPanel" hidden>        hidden mode-panel
```

Only one of `#annotationPanel` / `#chatPanel` is visible at a time; the other has the
`hidden` attribute. `activeSidepanelMode` in JS state tracks which is active
(`'annotation'` or `'chat'`).

## Visual tokens (current, to be replaced by Plannotator-derived tokens)

| Token | Value | Used for |
| --- | --- | --- |
| Body background | `#d8d5ce` | page background outside the PDF canvas |
| Body text | `#1f1d1a` | default text color |
| Header background | `#161412` | top bar |
| Header text | `white` | top bar labels |
| Aside background | `#fffaf1` | right panel |
| Aside border | `#cfc7b8` | left border of the right panel |
| Button background | `#f4efe6` (default), `#fff8eb` (hover) | all top-bar buttons |
| Annotation card background | `white`, border `#eadfce` | annotation list items |
| Mode-tab active background | `white` | selected Annotation/Chat tab |
| Mode-tab inactive text | `#6e6254` | unselected tab label |
| Chat user bubble | `#2f2923` background, white text | outbound chat messages |
| Chat assistant bubble | `white` background, `#e2d7c7` border | inbound chat messages |
| Focus outline | `3px solid #c25731` | keyboard focus on buttons/tabs/textareas |
| Font | `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` | entire document |

There is no theme system: colors are hardcoded in a single `<style>` block (lines 9-75 of
`_legacy/index.html`). This is the primary thing the migration replaces with the adapted
Plannotator `theme.css` / `themes/*.css` token system.

## Annotation tab — functional contract

- **Selection capture**: `Use selected text` reads the current PDF.js text-layer
  selection into the `quote` textarea and computes `currentSelectionMeta`
  (page numbers, char count, page-relative rects).
- **Source matching**: as the quote/comment change, `renderMatch()` scores candidate
  Markdown blocks from `source-map.json` (normalized/compact text matching) and displays
  the best match with file, range, and match-type/score in `#match`.
- **Save annotation**: `Save annotation` appends an annotation object
  (`schema_version: 2`, quote, comment, selection, reliability, source, source_context,
  pdf_context, visual_context, agent_instructions) to the in-memory `annotations` array
  and persists it to `localStorage['pdf-review-poc-annotations']`. Multiple saves are
  supported; annotations survive a page reload via localStorage.
- **Annotation list**: `renderAnnotations()` renders each saved annotation as a card in
  `#annotations`, with per-card actions (implementation detail: edit/delete are handled
  inline; see `renderAnnotations()` in `_legacy/index.html`).
- **Export JSON**: `Export JSON` serializes the full `annotations` array
  (`schema_version: 2`) as a downloadable file. This is the format
  `prepare_ai_handoff.py` and the Review Core session-export path both consume.
- **Reset annotations**: clears the in-memory array and `localStorage`; does not touch
  any server-side state.
- **Reading context card**: `#readingContext` shows the primarily visible PDF page and
  matched source-block count, derived from `getVisibleContext()` (bounded, no manuscript
  path exposed — see `window.pdfReviewPoc.getVisibleContext()` contract below).

## Chat tab — functional contract

- **Context card**: `#chatContext` shows exactly what will be attached to the next
  message (page, selection size, matched source IDs), derived from the same
  `getVisibleContext()` used by the Annotation tab.
- **Visual context opt-in**: `#chatVisualInput` checkbox is disabled until
  `GET /__chat-capabilities` resolves; when enabled and checked, a single bounded WebP
  preview (≤900×1200, ≤200 KB) of the visible page is attached to the next request only,
  then removed from history.
- **Chat history**: `#chatHistory` renders user/assistant message bubbles; empty state
  shows a hint. Streaming responses append incrementally.
- **Send / Stop**: `#chatSend` posts to `POST /__chat` (streaming); `#chatStop` is shown
  only while a response is streaming and cancels the in-flight request.
- **Convert to annotation**: a completed assistant answer exposes an action
  (`convertChatAnswerToAnnotation`) that restores the captured selection/source context
  into the Annotation form as a draft. It never appends to `annotations` or
  `localStorage` before the user explicitly clicks **Save annotation**; an existing
  draft must be explicitly replaced.

## Review Core session controls — functional contract

- `#reviewSessionControls` lists existing sessions via the Review Core HTTP API
  (`/__review/*`), lets the user create, select, and see session details (annotation
  counts, PDF/source-map/Git anchors, drift warnings).
- Only the selected session ID is persisted in browser storage; failures disable the
  session controls without touching local Annotation/Chat drafts.

## Public JS API surface (`window.pdfReviewPoc`)

The viewer exposes a bounded API object on `window.pdfReviewPoc`, used by smoke tests and
documented for external tooling:

- `getVisibleContext()` — returns the bounded visible-page context (page number, bounded
  page text excerpt ≤6000 chars, optional bounded selection excerpt ≤2000 chars, matched
  source block IDs). Never returns a manuscript file path.
- `runReliabilitySmoke()` — runs `RELIABILITY_FIXTURES` in-browser and renders results
  into `#smoke-results`. Used by `browser_reliability_smoke_check.py`.

Console errors and unhandled rejections are captured into
`window.__pdfReviewConsoleErrors` for smoke-test assertions.

## Non-goals of this baseline

This document does not freeze:

- exact pixel positions/spacing (expected to change with the new chrome);
- the specific color palette (expected to be replaced by adapted Plannotator tokens);
- internal function names or file organization of `_legacy/index.html` (expected to be
  replaced by componentized React code under `apps/book-pdf-review/webapp/`).

What must be preserved through the migration is every functional contract listed above:
selection → draft → save → export (schema v2 unchanged), Review Core session lifecycle,
Chat streaming/cancel/convert-to-annotation, bounded visible/visual context, and the
`window.pdfReviewPoc` API surface relied on by existing smoke tests.

## Verification

Before starting the migration and after each later issue that could affect the legacy
viewer:

```bash
just pdf-review-contracts   # Hono/Python HTTP + worker contract suite
just pdf-review-smoke       # full contracts + Hono smoke + rebuild loop
```

Both passed against this baseline before this document was written.
