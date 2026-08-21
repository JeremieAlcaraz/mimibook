# Scripts

## `audit_paragraph_rhythm.py`

Advisory audit for mature-manuscript paragraph rhythm. It estimates visual line counts per paragraph and flags patterns that can make prose feel mechanical, especially repeated `3-5 lines → 1 line` transitions or a high ratio of isolated one-line paragraphs.

The metrics serve reader experience, not formatting compliance. Use the output to guide corrective edits such as merge, cut, condense, or light reflow. Do not add text just to satisfy the script.

### Useful commands

```bash
# Defaults to the canonical book; pass explicit chapter files for another book.
python3 scripts/audit_paragraph_rhythm.py
python3 scripts/audit_paragraph_rhythm.py books/le-monde-va-vite-pas-nous/manuscript/chapters/05-retrouver-du-silence.md
python3 scripts/audit_paragraph_rhythm.py --line-width 90 <book-root>/manuscript/chapters/*.md
```

## `search_tools.py`

Local, dependency-light CLI for web and academic research used by the book workflow.

It is adapted from `~/Downloads/search-tools/search_tools.py` and intentionally works with Python standard library only for the core academic APIs.

### Useful commands

```bash
python3 scripts/search_tools.py --help
python3 scripts/search_tools.py search "attention economy interruptions" --limit 5
python3 scripts/search_tools.py extract https://example.com
python3 scripts/search_tools.py arxiv "technostress knowledge workers" --max 3
python3 scripts/search_tools.py semantic-scholar "attention residue task switching" --limit 3
python3 scripts/search_tools.py crossref "attention residue task switching" --limit 3
python3 scripts/search_tools.py pubmed "chronic stress fatigue attention" --limit 3
python3 scripts/search_tools.py who "occupational burnout digital work" --limit 3
python3 scripts/search_tools.py ilo "working time stress digital work" --limit 3
python3 scripts/search_tools.py eu-osha "psychosocial risks digital work" --limit 3
python3 scripts/search_tools.py academic "technostress knowledge workers" --limit 2
```

### Backends

- `web_search` tries, in order: `SEARXNG_URL`, `BRAVE_SEARCH_API_KEY`, `ddgs`, then a best-effort DuckDuckGo HTML fallback.
- `arxiv`, `crossref`, `pubmed`, and basic Semantic Scholar calls do not require project secrets.
- Set `CROSSREF_MAILTO` for heavier CrossRef use.
- Set `SEMANTIC_SCHOLAR_API_KEY` to reduce Semantic Scholar rate-limit errors.
- arXiv can temporarily return HTTP 429 rate-limit errors; the CLI reports them as JSON `error` fields instead of crashing.

### Limits

- `web_extract` fetches static HTML only; it does not render JavaScript.
- PDFs are detected but not parsed into text.
- Web search can return empty results when no configured backend is available or a fallback is blocked.
- API responses are discovery material, not manuscript-ready claims. Use the research skills to evaluate credibility before citing.
