---
name: web-research
description: Turn web, institutional, and academic search results into credible book research notes for Le monde va vite, pas nous. Use when searching external sources with scripts/search_tools.py, verifying claims, moving from leads to verified sources, or preparing bibliography entries for chapters.
tools: [bash, read_file, write_file, edit_file]
origin: adapted-for-book-factory
---

# Web Research for the Book

Use this skill when the book needs external evidence from web pages, institutions, PubMed, CrossRef, Semantic Scholar, arXiv, WHO, ILO, EU-OSHA, or other credible sources.

The goal is not to collect impressive references. The goal is to turn sources into **careful, usable, humane support** for the manuscript.

The book’s voice remains soft and literary, but the research underneath must be precise.

## Core rule

Never turn a search result into a manuscript claim directly.

A result must pass through this chain first:

1. research question;
2. search command;
3. source selection;
4. extraction or metadata lookup;
5. credibility check;
6. claim boundary;
7. note file;
8. bibliography update;
9. progress update if chapter status changes.

If any step is missing, mark the item as a **lead**, not a verified source.

## Autonomous loop safety

The scheduled `evolve` loop can read skills and write files, but it does not automatically execute `scripts/search_tools.py` as an interactive tool call.

Therefore, during an autonomous evolution session:

- do **not** mark a source as `verified` merely because it is plausible or remembered;
- mark it as `lead` unless the exact source metadata and evidence boundary are already present in project context, or the session has actually run a command and logged it;
- if you cannot run the search command, create a research task or a `lead` note instead of pretending verification happened;
- a `verified` source must include either a real command/API log from this session or enough exact bibliographic metadata to be independently checked.

This rule is stricter than ordinary drafting because false confidence is worse than an honest gap.

## Local CLI

Use the local CLI from the repository root:

```bash
python3 scripts/search_tools.py --help
python3 scripts/search_tools.py search "attention economy interruptions" --limit 5
python3 scripts/search_tools.py extract https://example.com
python3 scripts/search_tools.py pubmed "chronic stress fatigue attention" --limit 5
python3 scripts/search_tools.py crossref "attention residue task switching" --limit 5
python3 scripts/search_tools.py semantic-scholar "technostress knowledge workers" --limit 5
python3 scripts/search_tools.py arxiv "technostress knowledge workers" --max 5
python3 scripts/search_tools.py who "occupational burnout digital work" --limit 5
python3 scripts/search_tools.py ilo "working time stress digital work" --limit 5
python3 scripts/search_tools.py eu-osha "psychosocial risks digital work" --limit 5
python3 scripts/search_tools.py academic "technostress knowledge workers" --limit 3
```

Prefer specialized sources before generic web search:

- health, fatigue, stress, sleep, nervous system → PubMed first;
- DOI metadata, books, journal articles → CrossRef;
- citation metadata, related papers, HCI/CS → Semantic Scholar;
- AI, HCI, preprints, computer science → arXiv, with caution;
- burnout, work, public health → WHO, ILO, EU-OSHA;
- broad discovery → `academic` or `search`, then verify.

## Status labels

Every source must receive exactly one status:

- **verified** — metadata is sufficient, source is credible, claim boundary is clear.
- **lead** — promising but not yet checked, extracted, or corroborated.
- **needs-corroboration** — source is useful but too weak or isolated for the intended claim.
- **rejected** — source was inspected and should not be used, with reason.

Do not mix verified sources and leads in prose. Leads can guide later research; they cannot support manuscript claims.

## Credibility check

For every selected source, record:

- **Who is speaking?** author, institution, journal, publisher.
- **What kind of evidence?** meta-analysis, review, empirical study, experiment, observational study, report, book, essay, opinion.
- **How close is it to our claim?** direct support, adjacent support, context only.
- **What are the limits?** sample, field, date, conflict of interest, advocacy angle, preprint status, corporate or institutional incentive.
- **What can we safely say?** a cautious sentence that would be acceptable in the manuscript.
- **What must we not say?** any causal or universal overreach the source does not support.

If this check feels too heavy, the source is probably not ready to cite.

## Required note format

Create or update a file in `<book-root>/research/notes/` using this structure:

```markdown
# Notes de recherche — <topic>

Statut : <lead / mixed / verified>  
Dernière mise à jour : YYYY-MM-DD

## Question de recherche

<What the search tried to clarify for the book.>

## Search log

- Command: `python3 scripts/search_tools.py ...`
- Date accessed: YYYY-MM-DD
- Selection rationale: <why these sources were kept or rejected>

## Sources vérifiées

### 1. <Short source name>

- Status: verified
- Citation: <authors/institution, title, venue/publisher, year>
- URL / DOI / PMID / arXiv ID: <...>
- Date accessed: YYYY-MM-DD
- Evidence type: <review / empirical / report / book / etc.>
- Key claims:
  - <claim in source, not our interpretation>
- Useful for:
  - <chapter and section>
- Credibility check:
  - Speaker: <...>
  - Evidence: <...>
  - Limits / bias: <...>
  - Confidence: high / medium / low
- Safe manuscript use:
  - <one cautious sentence the book may use>
- Do not claim:
  - <overreach to avoid>

## Leads à vérifier

- <lead with why it may matter and what is missing>

## Sources rejetées

- <source> — rejected because <reason>

## Bibliography updates needed

- [ ] Add <source> to `<book-root>/research/bibliography.md`

## Progress updates needed

- [ ] Update `<book-root>/project/progress.md` for <chapter> if this changes source status or next action.
```

## Bibliography rule

After a source becomes verified, update `<book-root>/research/bibliography.md` unless the task explicitly asks only for discovery.

Use a concise entry that includes:

```text
- Status: verified — Author/Institution, Title, Venue/Publisher, Year, URL/DOI/PMID — accessed YYYY-MM-DD — relevance to chapter X.
```

Keep leads separate from verified entries.

## Progress rule

If the research materially changes a chapter’s readiness, update `<book-root>/project/progress.md`:

- sources / notes useful;
- sources still missing;
- status if it changes;
- next action.

Do not silently leave the work board stale.

## Manuscript use rule

When research is later converted into prose:

- preserve the book voice from `<book-root>/project/voice.md`;
- avoid academic name-dropping unless it helps the reader;
- prefer: “les recherches suggèrent”, “plusieurs travaux indiquent”, “une littérature sur…” when evidence is suggestive;
- avoid: “la science prouve”, “on sait que”, “tout le monde”, “toujours”, unless the evidence truly supports it;
- cite or mark open citation placeholders for claims that remain unresolved.

## Completion checklist

A web research task is complete only when:

- [ ] the research question is explicit;
- [ ] commands or APIs used are logged, or the source is explicitly left as `lead`;
- [ ] selected sources have statuses;
- [ ] verified sources have credibility checks;
- [ ] claim boundaries are written;
- [ ] note file is updated;
- [ ] bibliography is updated for verified sources, or TODOs explain why not;
- [ ] progress is updated if chapter readiness changed.
