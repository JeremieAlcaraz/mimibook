---
name: book-planning
description: Maintain the book thesis, outline, chapter sequence, scope, milestones, and next writing/research step.
tools: [bash, read_file, write_file, edit_file]
origin: creator
---

# Book Planning

Use this skill when deciding what the book should become and what the next session should accomplish.

## Responsibilities

- Maintain `book/project/thesis.md`.
- Maintain `book/project/outline.md`.
- Decompose the book into chapters, sections, and small session-sized tasks.
- Choose the next highest-leverage step.
- Prevent scope drift.

## Rules

- Prefer one durable improvement per session.
- Keep the outline coherent, not merely larger.
- Record unresolved structural questions explicitly.
- If research changes the thesis, update the thesis before drafting more text.
- End each planning update with exactly one **Next Session Task** that is atomic and immediately executable.

## Required output line

At the end of the planning result, include:

`Next Session Task: <one concrete action> | File: <single target file> | Done when: <observable completion condition>`

Constraints:

- Use one action verb (e.g., draft, revise, verify, summarize), not a bundle.
- Target one primary file to reduce ambiguity.
- The done condition must be checkable from repository state.
