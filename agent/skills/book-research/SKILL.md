---
name: book-research
description: Research sources for the book, summarize them, extract usable claims, and maintain notes plus bibliography.
tools: [bash, read_file, write_file, edit_file]
origin: creator
---

# Book Research

Use this skill when learning, gathering sources, or validating claims for the book.

For any external web, institutional, PubMed, CrossRef, Semantic Scholar, arXiv, WHO, ILO, or EU-OSHA lookup, also follow `agent/skills/web-research/SKILL.md`. `book-research` defines the book-level responsibility; `web-research` defines the source-verification protocol.

Before turning a verified source into manuscript support, also follow `agent/skills/evidence-review/SKILL.md` to set the source's evidence type, claim proximity, causality level, generalization limits, allowed wording, and forbidden overclaims.

## Responsibilities

- Search for relevant sources using the `web-research` protocol when external lookup is needed.
- Write source/topic notes in `book/research/notes/`.
- Maintain `book/research/bibliography.md` as the durable source register.
- Distinguish source claims from your interpretation.
- Mark uncertainty and missing citations.
- Assess source credibility before relying on its claims.
- Run an evidence review before using a source to support a manuscript claim.
- Update `book/project/progress.md` when research changes a chapter’s source status or next action.

## Output pattern

For each meaningful source, capture:

- citation / URL;
- date accessed;
- key claims;
- useful quotes or paraphrases;
- relevance to the book;
- caveats or bias;
- where it may fit in the outline.

Also include a brief **credibility check** with:

- who is making the claim (author/institution);
- what kind of evidence is used (data, expert synthesis, anecdote, opinion);
- likely bias or incentive;
- your confidence level (high / medium / low) for using it in the book.

If confidence is low, do not treat the claim as settled; mark it for corroboration.

For manuscript-ready sources, include an **evidence review** using the format from `agent/skills/evidence-review/SKILL.md`. The review must explicitly distinguish causal evidence, association/correlation, mechanism/hypothesis, and interpretation/opinion.

## Bibliography discipline

After a source becomes `verified`, update `book/research/bibliography.md` in the same work session unless there is a clear reason not to.

A bibliography entry must include:

- full citation;
- identifiers when available: DOI, PMID, arXiv ID, stable URL;
- source type;
- status;
- chapter targets;
- evidence note path;
- claim boundary;
- manuscript use guidance.

Keep `Verified references`, `Needs corroboration`, `Leads and candidates`, and `Rejected / not suitable` separated. Do not place leads in the verified section.

## Source status discipline

Use exactly one of these statuses for each source:

- `verified` — usable as support with a clear claim boundary.
- `lead` — promising but not yet checked enough to cite.
- `needs-corroboration` — relevant but too weak or isolated for the intended claim.
- `rejected` — inspected and not suitable, with reason.

Do not use leads as manuscript support. Leads only guide future research.
