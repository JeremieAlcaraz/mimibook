# Skill Evolution Journal

No real skill evolution cycle has been applied yet.

The previous placeholder cycle mechanism has been disabled. Future entries must describe a concrete skill mutation, why it improves future agent behavior, and one remaining limitation or uncertainty.
## Require Explicit Source Credibility Checks

Target: `skills/book-research/SKILL.md`

Observed gap:
The skill asks for source capture but does not require any explicit credibility check, which can lead to weak or biased sources being treated too similarly to strong ones.

Mutation applied:
Added a mandatory quick source reliability check so each research note records why the source is trustworthy, limited, or uncertain before using its claims.

Why it should help / remaining uncertainty:
Updated book-research to require a short credibility assessment per source (authority, evidence type, likely bias, confidence) so future notes better separate reliable grounding from shaky material. This should improve claim quality and citation judgment; limitation: fast assessments can still be wrong when source context is incomplete.

Files changed:
- `skills/book-research/SKILL.md`
## Close Each Draft With Open Citation Tracking

Target: `skills/chapter-drafting/SKILL.md`

Observed gap:
The skill requires citation placeholders but does not require tracking unresolved placeholders, so unsupported claims can persist unnoticed across drafting sessions.

Mutation applied:
Added a mandatory end-of-draft open-citation checklist that lists unresolved evidence needs before considering a section complete.

Why it should help / remaining uncertainty:
Updated chapter-drafting to require a short unresolved-citations block at the end of each drafted section, so uncertain claims are explicitly carried forward instead of being forgotten. This should improve factual follow-through between drafting and research; limitation: the checklist still depends on honest self-detection of weak claims.

Files changed:
- `skills/chapter-drafting/SKILL.md`
