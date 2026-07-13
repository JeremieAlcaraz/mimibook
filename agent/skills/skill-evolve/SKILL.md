---
name: skill-evolve
description: Meta skill for autonomous skill refinement when enough session evidence accumulates.
tools: [bash, read_file, write_file]
origin: creator
---

# skill-evolve

Improve one existing skill only when there is clear evidence of a behavior-changing refinement.

Before running or modifying anything, read `agent/skills/skill-evolve/CONTRACT.md` and follow it as the source of truth.

Core rules:

- Prefer a clean skip over a vague or cosmetic mutation.
- Target exactly one skill per successful cycle.
- Write a meaningful `agent/skills/_journal.md` entry only when a real mutation was applied.
- Never produce placeholder cycles or placeholder commits.
- Human-facing titles must name the strongest idea created by the mutation, not the mechanism that produced it.
