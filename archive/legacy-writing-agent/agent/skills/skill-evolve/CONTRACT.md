# Skill Evolution Contract

The skill evolution loop improves the agent's procedural skills only when it can make a small, durable, behavior-changing mutation. It must skip cleanly rather than create placeholder commits.

## Cycle inputs

A cycle may inspect:

- `agent/skills/*/SKILL.md`
- `agent/skills/_journal.md`
- recent project journal entries and memory files when they explain repeated agent behavior
- repository checks needed to validate the mutation

## Required cycle output

A successful cycle must produce a structured result with these fields:

```json
{
  "target_skill": "agent/skills/<name>/SKILL.md",
  "observed_gap": "specific weakness, ambiguity, or repeated failure in the current skill",
  "mutation_summary": "one sentence describing the behavior-changing improvement",
  "strong_idea_title": "English Title Case, short, idea-focused title for the improvement",
  "journal_entry": "short note explaining what changed, why it helps, and one limitation or uncertainty",
  "files": [
    {"path": "agent/skills/<name>/SKILL.md", "content": "complete updated file content"}
  ]
}
```

## Success criteria

A cycle is successful only if all of these are true:

1. It targets exactly one skill.
2. It changes future agent behavior, not just formatting or wording preference.
3. It writes only allowed paths:
   - `agent/skills/<target-skill>/SKILL.md`
   - `agent/skills/_journal.md`
   - future contract or test files explicitly added by an implementation issue
4. It adds a meaningful journal entry when a real mutation is applied, including the target skill, observed gap, mutation applied, why it should help, remaining uncertainty, and changed files.
5. Repository checks pass before commit.

## Mandatory skip cases

The cycle must exit without committing when:

- no concrete skill weakness is found;
- the proposed mutation is cosmetic only;
- the proposed output is invalid or incomplete;
- the only changed file would be `agent/state/skill-evolve-counter`;
- the only journal text would be a placeholder;
- validation checks fail.

## Human-facing title rules

Skill evolution commit titles must come from the validated `strong_idea_title` field and describe the strongest idea created by the mutation. They must not describe how the action was produced. If the title is empty, vague, placeholder-like, or uses forbidden wording, the cycle must skip or refuse to commit rather than falling back to a generic title.

Good examples:

- `skill-evolve: Teach Research Notes To Reject Weak Sources`
- `skill-evolve: Make Journal Voice Admit Uncertainty`

Forbidden in human-facing titles:

- placeholder wording;
- vendor names;
- infrastructure labels;
- tool names;
- generic process phrases like `cycle`, `run`, `update skills`, `script`, `workflow`, `implementation`, or `commit`.

## Current implementation status

The targeted mutation loop exists and may write one validated skill mutation plus a meaningful skill journal entry. `scripts/skill_evolve.sh` commits only after repository checks pass, both the skill and journal changed, and the counter can be reset after the validated mutation.
