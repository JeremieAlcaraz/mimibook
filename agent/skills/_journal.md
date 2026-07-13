# Skill Evolution Journal

No real skill evolution cycle has been applied yet.

The previous placeholder cycle mechanism has been disabled. Future entries must describe a concrete skill mutation, why it improves future agent behavior, and one remaining limitation or uncertainty.
## Require Explicit Source Credibility Checks

Target: `agent/skills/book-research/SKILL.md`

Observed gap:
The skill asks for source capture but does not require any explicit credibility check, which can lead to weak or biased sources being treated too similarly to strong ones.

Mutation applied:
Added a mandatory quick source reliability check so each research note records why the source is trustworthy, limited, or uncertain before using its claims.

Why it should help / remaining uncertainty:
Updated book-research to require a short credibility assessment per source (authority, evidence type, likely bias, confidence) so future notes better separate reliable grounding from shaky material. This should improve claim quality and citation judgment; limitation: fast assessments can still be wrong when source context is incomplete.

Files changed:
- `agent/skills/book-research/SKILL.md`
## Close Each Draft With Open Citation Tracking

Target: `agent/skills/chapter-drafting/SKILL.md`

Observed gap:
The skill requires citation placeholders but does not require tracking unresolved placeholders, so unsupported claims can persist unnoticed across drafting sessions.

Mutation applied:
Added a mandatory end-of-draft open-citation checklist that lists unresolved evidence needs before considering a section complete.

Why it should help / remaining uncertainty:
Updated chapter-drafting to require a short unresolved-citations block at the end of each drafted section, so uncertain claims are explicitly carried forward instead of being forgotten. This should improve factual follow-through between drafting and research; limitation: the checklist still depends on honest self-detection of weak claims.

Files changed:
- `agent/skills/chapter-drafting/SKILL.md`
## Force A Single Atomic Next Session Task

Target: `agent/skills/book-planning/SKILL.md`

Observed gap:
The skill says to choose the next highest-leverage step but does not force an explicit single next action output, so planning sessions can end with broad intentions instead of a concrete immediate task.

Mutation applied:
Added a required end-of-session 'Next Session Task' line with one atomic action, target file, and definition of done to make planning outputs immediately executable.

Why it should help / remaining uncertainty:
I updated book-planning to require one explicit atomic next task (with file and done condition) at the end of planning work, because 'highest-leverage step' was too easy to leave abstract. This should reduce drift and handoff ambiguity between sessions; limitation: picking only one task can oversimplify when parallel blockers exist.

Files changed:
- `agent/skills/book-planning/SKILL.md`
## Rank Revisions By Impact And Effort

Target: `agent/skills/editorial-review/SKILL.md`

Observed gap:
The checklist asks what is weak but does not force a prioritized output, so reviews can end as broad observations without a clear smallest-next-fix sequence.

Mutation applied:
Added a required three-item revision priority block that orders fixes by impact and effort, including one immediate first action.

Why it should help / remaining uncertainty:
I updated editorial-review to require a concise prioritized revision block (top 3) with impact, effort, and one immediate first action, so reviews produce clearer execution guidance instead of only diagnosis. This should make follow-through more reliable; uncertainty: impact/effort scoring is still subjective and may vary between sessions.

Files changed:
- `agent/skills/editorial-review/SKILL.md`
## State Grounded Next Step

Target: `agent/skills/self-assess/SKILL.md`

Observed gap:
The skill asks broad diagnostic questions but does not require checking the durable progress record or ending with a single actionable recommendation, so assessments can remain reflective instead of guiding the next session.

Mutation applied:
Require self-assessment to read the progress file when present and end with one evidence-grounded next step plus its blocker or uncertainty.

Why it should help / remaining uncertainty:
Updated self-assess so future assessments must consult book/project/progress.md when available and finish with one concrete next step tied to observed project state. This should make self-assessment less abstract and easier to act on; uncertainty remains when progress.md is stale or incomplete.

Files changed:
- `agent/skills/self-assess/SKILL.md`
## Name Changed Files In Journals

Target: `agent/skills/communicate/SKILL.md`

Observed gap:
Journal entries ask what changed but do not require naming the exact files touched, which can make future readers reconstruct durable progress from vague prose.

Mutation applied:
Require each journal entry to include a short changed-files line so session summaries preserve concrete traceability.

Why it should help / remaining uncertainty:
Updated communicate to require a concise changed-files line in every journal entry, so future readers can connect reflective notes to the actual book artifacts touched. This should reduce ambiguity in handoff and progress review; limitation: it still depends on the writer naming only meaningful files rather than dumping noisy paths.

Files changed:
- `agent/skills/communicate/SKILL.md`
## Anchor Direction In Project Evidence

Target: `agent/skills/analyze-trajectory/SKILL.md`

Observed gap:
The skill is still a template and gives no concrete procedure for judging whether the book is moving in the right direction, so trajectory analysis can become vague intuition instead of evidence-grounded guidance.

Mutation applied:
Turned the placeholder into a practical trajectory-analysis skill that compares recent work against thesis, outline, progress, and journals, then ends with one directional verdict and corrective next move.

Why it should help / remaining uncertainty:
Updated analyze-trajectory from a template into a usable diagnostic skill. It now requires reading the book's core direction files, checking recent work for drift or momentum, and ending with a clear trajectory verdict plus one corrective move. This should make future meta-assessments less impressionistic; uncertainty remains because the quality of the verdict depends on how current the journal and progress files are.

Files changed:
- `agent/skills/analyze-trajectory/SKILL.md`
## Require Proven Capability Gaps

Target: `agent/skills/skill-creator/SKILL.md`

Observed gap:
The skill is still a template and gives no behavioral criteria for when to create or refine a skill, which could lead to vague or redundant skill additions.

Mutation applied:
Replace the placeholder with a concrete gate that only allows skill creation or refinement when a repeated capability gap, missing procedural home, and acceptance behavior are explicit.

Why it should help / remaining uncertainty:
Updated skill-creator from a placeholder into a gate for creating or refining skills only when a concrete repeated gap exists and no existing skill can safely absorb it. This should reduce redundant or cosmetic skill additions; uncertainty remains around how much evidence is enough when failures are sparse but serious.

Files changed:
- `agent/skills/skill-creator/SKILL.md`
