---
name: analyze-trajectory
description: Analyze whether recent book work is moving toward the thesis, drifting from it, or blocked, and identify one corrective next move.
tools: [bash, read_file, write_file]
origin: creator
---

# Analyze Trajectory

Use this skill when judging the direction of the book over multiple sessions, especially after several research, planning, drafting, or revision steps.

The goal is not to summarize activity. The goal is to decide whether the book is becoming more coherent, more grounded, and more alive.

## Required context

Before analyzing trajectory, read when available:

- `book/project/thesis.md`
- `book/project/outline.md`
- `book/project/progress.md`
- recent entries in `agent/journals/JOURNAL.md`
- recent notes, drafts, or reviews that the journal identifies as important

If a file is missing or stale, say so explicitly instead of filling the gap with confidence.

## Questions to answer

- Is recent work strengthening the central thesis or creating drift?
- Is the book moving from abstract intention toward concrete chapters, scenes, evidence, and revisions?
- Are research, drafting, planning, and review in a healthy balance?
- What repeated uncertainty or blocker is appearing across sessions?
- What is the smallest corrective move that would improve the book's direction?

## Trajectory signals

Look for these signals:

- **Momentum**: recent work creates usable manuscript text, clearer structure, stronger evidence, or a more precise next step.
- **Drift**: recent work adds scope, sources, concepts, or plans without making the thesis or chapters clearer.
- **Blockage**: the same missing decision, citation gap, weak transition, or voice problem appears repeatedly.
- **Imbalance**: the project is researching without drafting, drafting without evidence, revising without direction, or planning without execution.

## Required output

End each trajectory analysis with:

`Trajectory Verdict: <momentum/drift/blockage/imbalance> | Evidence: <specific project evidence> | Corrective Move: <one concrete next action>`

Rules:

- Choose exactly one verdict.
- Ground the evidence in named project files or journal patterns.
- Make the corrective move small enough for one focused session.
- If evidence is insufficient, choose `blockage` and name the missing project state as the corrective move.
