# Spec — [EPIC] Build live PDF review POC

## Problem

The editorial workflow needs a way to review the final PDF rendering while still producing comments the AI can map back to Markdown source.

## Goal

Create a fast local POC that displays the exact generated PDF, captures review annotations, and provides assisted source mapping for selected text.

## Non-goals

- Perfect PDF-to-Markdown sourcemaps.
- Production authentication or multi-user collaboration.
- Full hot reload in the first version.

## Success criteria

- The PDF opens locally in a browser.
- A reviewer can select text and write a comment.
- The tool proposes a probable chapter file and line range.
- Annotations can be exported as JSON for an AI agent.
