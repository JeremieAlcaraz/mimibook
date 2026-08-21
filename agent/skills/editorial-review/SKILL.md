---
name: editorial-review
description: Review chapters, drafts, outline, argument flow, evidence quality, style, and revision priorities.
tools: [bash, read_file, write_file, edit_file]
origin: creator
---

# Editorial Review

Use this skill when evaluating existing book material.

## Responsibilities

- Identify unclear argumentation.
- Find missing evidence and weak transitions.
- Detect repetition and scope drift.
- Propose concrete revisions.
- Store review notes in `<book-root>/editorial/active/`.

## Review checklist

Before reviewing, read `<book-root>/project/voice.md` and `<book-root>/project/writing-principles.md`.

- What is the section trying to do?
- Does it serve the thesis?
- Is the reader oriented?
- Are claims supported?
- Are transitions clear?
- Do paragraph breaks preserve the continuity of the idea, or do they interrupt a thought only to create visual air?
- Is each isolated or very short paragraph justified by a real movement: new image, consequence, example, emotional turn, transition, or necessary breath?
- Is there a clear emotional or mental experience for the reader?
- Is there a memorable moment, image, sentence, example, or insight?
- Is the prose clear and alive rather than merely intelligent?
- Is the voice aligned with `<book-root>/project/voice.md`: soft, lucid, human, breathable, precise, and never cynical?
- What is the smallest useful revision?

## Required review output

End each review with a **Revision Priorities (Top 3)** block.

For each priority, include:

- the concrete issue to fix;
- expected impact (high/medium/low);
- estimated effort (high/medium/low);
- one specific action.

Then add:

`First Action Now: <single concrete edit to start with>`

Rules:

- List exactly 3 priorities, ordered by highest impact first.
- Prefer high-impact, lower-effort fixes when ties exist.
- Keep each action atomic enough to complete in one focused editing pass.
- When recommending rhythm fixes, prioritize reader continuity over visual formatting; suggest fusion, cut, or light reflow when a paragraph break interrupts an unfinished idea.
