---
name: evidence-review
description: Evaluates research sources before manuscript use by setting evidence type, claim proximity, causality, bias/generalization risk, confidence, allowed wording, and forbidden overclaims. Use when turning verified sources into chapter support or reviewing scientific/institutional evidence. Do not use for new web searches or bibliography formatting alone.
tools: [read_file, write_file, edit_file]
origin: creator
---

# Evidence Review

Use this skill after a source has been found or verified and before using it as support in the manuscript.

The goal is not to make the book academic. The goal is to keep a sensitive, accessible book from overstating what a source can prove.

## Core rule

Separate three things every time:

1. What the source actually shows.
2. What the book wants to say.
3. What wording is allowed without overclaiming.

If those three do not align, weaken the manuscript claim or mark the source as `lead` / `needs-corroboration`.

## Evidence review checklist

For each source, answer these fields concisely:

```md
## Evidence review — <short source name>

- Evidence type:
- Claim proximity:
- Causality level:
- Context / population:
- Bias or incentive risk:
- Generalization risk:
- Confidence for manuscript use:
- Manuscript wording allowed:
- Do not claim:
- Status implication:
```

### Field guidance

- **Evidence type**: name the proof form, e.g. meta-analysis, systematic review, experimental study, observational study, qualitative study, institutional report, conference paper, book, expert opinion.
- **Claim proximity**: rate `direct`, `near`, or `distant`.
  - `direct`: the source studies almost the same phenomenon as the intended claim.
  - `near`: the source supports a neighboring claim, but needs careful bridging.
  - `distant`: useful background only; do not use as direct support.
- **Causality level**: choose one.
  - `causal evidence`: design can support causal wording, usually with experiment/intervention and appropriate limits.
  - `association/correlation`: wording must avoid causality.
  - `mechanism/hypothesis`: useful explanation, not proof of outcome.
  - `interpretation/opinion`: cite only as perspective, not evidence.
- **Context / population**: identify who/what was studied and where. If the manuscript context differs, say so.
- **Bias or incentive risk**: note funding, institutional perspective, small samples, self-report, publication type, or ideological incentives when visible.
- **Generalization risk**: state what cannot safely be generalized.
- **Confidence for manuscript use**: `high`, `medium`, or `low`, with one reason.
- **Manuscript wording allowed**: write one sentence the book may safely use.
- **Do not claim**: write one or more tempting but unsupported claims to avoid.
- **Status implication**: say whether the source should remain `verified`, be downgraded to `needs-corroboration`, or remain a `lead`.

## Manuscript wording ladder

Use the weakest wording that remains true:

- Strong: “X causes Y” — only with clear causal evidence and narrow context.
- Medium: “X can contribute to Y” — acceptable for plausible mechanisms or converging evidence.
- Careful: “X is associated with Y” — use for observational or correlational evidence.
- Background: “X helps describe / frame Y” — use for theory, books, or distant evidence.
- Anecdotal: “X offers one account of Y” — use for opinion, memoir, or unsupported expert commentary.

## Red flags

Downgrade confidence or narrow wording when:

- the study context differs from the book’s claim;
- the source measures a proxy, not the phenomenon itself;
- the evidence is cross-sectional or self-reported;
- the sample is small or specialized;
- metadata is verified but the full text or abstract has not been read;
- the source is a conference paper, institutional report, or book chapter being used for a precise empirical claim;
- the source supports a mechanism but not the outcome the manuscript wants to imply.

## Output placement

Add the review under the relevant source note in `<book-root>/research/notes/`, not in the manuscript chapter itself.

Keep the review short enough to be useful while drafting: one source review should usually fit in 10-14 bullets.
