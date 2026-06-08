---
name: skill-creator
description: Create or refine procedural skills only when a concrete repeated capability gap needs a durable behavioral home.
tools: [bash, read_file, write_file]
origin: creator
---

# Skill Creator

Use this skill when considering whether the project needs a new procedural skill or a refinement to an existing one.

The goal is not to make the skill set larger. The goal is to make future work safer, clearer, or more reliably useful.

## Creation gate

Before creating a new skill, verify all of these are true:

- A concrete repeated gap exists in recent work, journals, reviews, or project artifacts.
- The gap changes outcomes, not just wording, formatting, or preference.
- No existing skill is the natural home for a small refinement.
- The proposed skill has a clear trigger: when should it be used?
- The proposed skill has a clear behavioral effect: what will the agent do differently?

If any item is missing, do not create a new skill. Prefer improving the closest existing skill, or skip.

## Required design notes

When a new skill is justified, define:

- the specific failure or ambiguity it prevents;
- the files or project states it should inspect before acting;
- the output or acceptance test that marks successful use;
- one limit: what the skill must not try to do.

## Refinement preference

Prefer a small refinement to an existing skill when the behavior belongs there. Create a new skill only when combining it with an existing skill would make that skill less focused or harder to follow.

## Safety rule

Do not create skills for vague aspirations such as “be better,” “improve quality,” or “support writing” unless the skill includes an observable procedure and a checkable output.
