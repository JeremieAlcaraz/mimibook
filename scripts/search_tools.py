#!/usr/bin/env python3
"""Reusable sandbox-friendly search tools.

Self-contained extraction inspired by Hermes' web_search/web_extract toolset
and arXiv skill. Uses only the Python standard library by default.
Optional backends:
- SEARXNG_URL for meta-search JSON API
- BRAVE_SEARCH_API_KEY for Brave Search API
- ddgs CLI/Python package as a fallback if installed

Public functions return dictionaries that are easy to expose to an LLM sandbox:
- web_search(query, limit=5)
- web_extract(urls, max_chars=12000)
- arxiv_search(...)
- semantic_scholar_search(...), semantic_scholar_paper(...)
- crossref_search(...)
- pubmed_search(...), pubmed_fetch(...)
- who_search(...), ilo_search(...), eu_osha_search(...)
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from typing import Any, Dict, Iterable, List, Optional

USER_AGENT = os.getenv("SEARCH_TOOLS_USER_AGENT", "search-tools/1.0 (+https://example.local)")


def _request(url: str, *, headers: Optional[dict] = None, timeout: int = 20) -> bytes:
    req_headers = {"User-Agent": USER_AGENT, **(headers or {})}
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _json_request(url: str, *, headers: Optional[dict] = None, timeout: int = 20) -> Any:
    return json.loads(_request(url, headers=headers, timeout=timeout).decode("utf-8", "replace"))


class _TextHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self._in_title = False
        self._skip = 0
        self.parts: List[str] = []
        self.links: List[dict] = []
        self._href: Optional[str] = None
        self._link_text: List[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        attrs_d = dict(attrs)
        if tag in {"script", "style", "noscript", "svg"}:
            self._skip += 1
        if tag == "title":
            self._in_title = True
        if tag == "a" and attrs_d.get("href"):
            self._href = attrs_d["href"]
            self._link_text = []
        if tag in {"p", "div", "section", "article", "br", "li", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style", "noscript", "svg"} and self._skip:
            self._skip -= 1
        if tag == "title":
            self._in_title = False
        if tag == "a" and self._href:
            text = " ".join("".join(self._link_text).split())
            if text:
                self.links.append({"text": text[:160], "href": self._href})
            self._href = None
            self._link_text = []

    def handle_data(self, data: str) -> None:
        if self._skip:
            return
        if self._in_title:
            self.title += data
        if self._href is not None:
            self._link_text.append(data)
        self.parts.append(data)

    def text(self) -> str:
        text = html.unescape(" ".join("".join(self.parts).split()))
        # Restore rough paragraph breaks.
        text = re.sub(r"\s*\n\s*", "\n", text)
        return text.strip()


def _duckduckgo_html_search(query: str, limit: int) -> List[dict]:
    """No-key fallback using DuckDuckGo's HTML endpoint."""
    q = urllib.parse.urlencode({"q": query})
    url = f"https://duckduckgo.com/html/?{q}"
    raw = _request(url).decode("utf-8", "replace")
    results: List[dict] = []
    # DDG HTML result anchors look like class="result__a" href="...".
    for m in re.finditer(r'<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>(.*?)</a>', raw, re.S):
        href = html.unescape(m.group(1))
        title = re.sub("<.*?>", "", m.group(2), flags=re.S)
        title = html.unescape(" ".join(title.split()))
        parsed = urllib.parse.urlparse(href)
        qs = urllib.parse.parse_qs(parsed.query)
        if "uddg" in qs:
            href = qs["uddg"][0]
        results.append({"url": href, "title": title, "description": ""})
        if len(results) >= limit:
            break
    return results


def _searxng_search(query: str, limit: int) -> List[dict]:
    base = os.environ["SEARXNG_URL"].rstrip("/")
    url = base + "/search?" + urllib.parse.urlencode({"q": query, "format": "json"})
    data = _json_request(url)
    out = []
    for item in data.get("results", [])[:limit]:
        out.append({
            "url": item.get("url", ""),
            "title": item.get("title", ""),
            "description": item.get("content") or item.get("description") or "",
        })
    return out


def _brave_search(query: str, limit: int) -> List[dict]:
    url = "https://api.search.brave.com/res/v1/web/search?" + urllib.parse.urlencode({"q": query, "count": min(limit, 20)})
    data = _json_request(url, headers={"Accept": "application/json", "X-Subscription-Token": os.environ["BRAVE_SEARCH_API_KEY"]})
    out = []
    for item in data.get("web", {}).get("results", [])[:limit]:
        out.append({"url": item.get("url", ""), "title": item.get("title", ""), "description": item.get("description", "")})
    return out


def _ddgs_cli_search(query: str, limit: int) -> List[dict]:
    proc = subprocess.run(["ddgs", "text", "-q", query, "-m", str(limit), "-o", "json"], text=True, capture_output=True, timeout=30)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "ddgs failed")
    data = json.loads(proc.stdout or "[]")
    return [{"url": x.get("href") or x.get("url", ""), "title": x.get("title", ""), "description": x.get("body", "")} for x in data[:limit]]


def web_search(query: str, limit: int = 5) -> Dict[str, Any]:
    """Search the web. Return {data: {web: [{url,title,description}]}}."""
    limit = max(1, min(int(limit), 20))
    errors = []
    backends = []
    if os.getenv("SEARXNG_URL"):
        backends.append(("searxng", _searxng_search))
    if os.getenv("BRAVE_SEARCH_API_KEY"):
        backends.append(("brave", _brave_search))
    if shutil.which("ddgs"):
        backends.append(("ddgs", _ddgs_cli_search))
    backends.append(("duckduckgo-html", _duckduckgo_html_search))

    for name, fn in backends:
        try:
            results = fn(query, limit)
            if results:
                return {"data": {"web": results}, "backend": name}
        except Exception as exc:  # continue fallback chain
            errors.append(f"{name}: {exc}")
    return {"data": {"web": []}, "errors": errors}


def web_extract(urls: Iterable[str], max_chars: int = 12000) -> Dict[str, Any]:
    """Fetch URLs and extract readable text. Return {results: [...]}.

    This is intentionally conservative: no JS rendering, no crawling, no local file URLs.
    """
    results = []
    for url in urls:
        try:
            parsed = urllib.parse.urlparse(url)
            if parsed.scheme not in {"http", "https"}:
                raise ValueError("only http/https URLs are allowed")
            raw = _request(url, timeout=25)
            content_type = ""
            # Basic PDF handling: expose bytes count and URL rather than parsing.
            if url.lower().endswith(".pdf") or raw[:4] == b"%PDF":
                results.append({"url": url, "title": url.rsplit("/", 1)[-1], "content": f"[PDF binary: {len(raw)} bytes]", "error": None})
                continue
            text_raw = raw.decode("utf-8", "replace")
            parser = _TextHTMLParser()
            parser.feed(text_raw)
            content = parser.text()[:max_chars]
            results.append({"url": url, "title": " ".join(parser.title.split())[:200], "content": content, "links": parser.links[:50], "error": None})
        except Exception as exc:
            results.append({"url": url, "title": "", "content": "", "error": str(exc)})
    return {"results": results}


ARXIV_NS = {"a": "http://www.w3.org/2005/Atom"}


def arxiv_search(query: Optional[str] = None, *, author: Optional[str] = None, category: Optional[str] = None,
                 ids: Optional[str] = None, max_results: int = 5, sort: str = "relevance") -> Dict[str, Any]:
    """Search arXiv via the public API. No API key required."""
    params = {}
    if ids:
        params["id_list"] = ids
    else:
        parts = []
        if query:
            parts.append("all:" + urllib.parse.quote(query))
        if author:
            parts.append("au:" + urllib.parse.quote(author))
        if category:
            parts.append("cat:" + category)
        if not parts:
            raise ValueError("provide query, author, category, or ids")
        params["search_query"] = "+AND+".join(parts)
    params["max_results"] = str(max(1, min(int(max_results), 50)))
    params["sortBy"] = {"relevance": "relevance", "date": "submittedDate", "updated": "lastUpdatedDate"}.get(sort, sort)
    params["sortOrder"] = "descending"
    url = "https://export.arxiv.org/api/query?" + "&".join(f"{k}={v}" for k, v in params.items())
    try:
        root = ET.fromstring(_request(url, timeout=20))
    except Exception as exc:
        return {"source": "arxiv", "total": 0, "results": [], "api_url": url, "error": str(exc)}

    papers = []
    for entry in root.findall("a:entry", ARXIV_NS):
        raw_id = entry.findtext("a:id", default="", namespaces=ARXIV_NS).strip()
        full_id = raw_id.split("/abs/")[-1] if "/abs/" in raw_id else raw_id
        base_id = full_id.split("v")[0]
        papers.append({
            "id": full_id,
            "title": " ".join(entry.findtext("a:title", default="", namespaces=ARXIV_NS).split()),
            "authors": [a.findtext("a:name", default="", namespaces=ARXIV_NS) for a in entry.findall("a:author", ARXIV_NS)],
            "summary": " ".join(entry.findtext("a:summary", default="", namespaces=ARXIV_NS).split()),
            "published": entry.findtext("a:published", default="", namespaces=ARXIV_NS)[:10],
            "updated": entry.findtext("a:updated", default="", namespaces=ARXIV_NS)[:10],
            "categories": [c.get("term") for c in entry.findall("a:category", ARXIV_NS)],
            "abs_url": f"https://arxiv.org/abs/{base_id}",
            "pdf_url": f"https://arxiv.org/pdf/{base_id}",
        })
    total = root.findtext("{http://a9.com/-/spec/opensearch/1.1/}totalResults")
    return {"source": "arxiv", "total": int(total or len(papers)), "results": papers, "api_url": url}


def _semantic_scholar_headers() -> dict:
    key = os.getenv("SEMANTIC_SCHOLAR_API_KEY")
    return {"x-api-key": key} if key else {}


def semantic_scholar_search(query: str, limit: int = 5, fields: Optional[str] = None) -> Dict[str, Any]:
    """Search Semantic Scholar papers. Free basic use, no key required.

    Good for citation counts, related AI/HCI papers, authors, venues, DOI/arXiv IDs.
    Set SEMANTIC_SCHOLAR_API_KEY to reduce rate-limit errors.
    """
    fields = fields or "title,authors,year,abstract,citationCount,referenceCount,influentialCitationCount,isOpenAccess,openAccessPdf,fieldsOfStudy,publicationVenue,externalIds,url"
    params = urllib.parse.urlencode({"query": query, "limit": max(1, min(int(limit), 100)), "fields": fields})
    url = f"https://api.semanticscholar.org/graph/v1/paper/search?{params}"
    try:
        return {"source": "semantic_scholar", "api_url": url, **_json_request(url, headers=_semantic_scholar_headers(), timeout=20)}
    except Exception as exc:
        return {"source": "semantic_scholar", "api_url": url, "data": [], "error": str(exc)}


def semantic_scholar_paper(paper_id: str, fields: Optional[str] = None) -> Dict[str, Any]:
    """Fetch one Semantic Scholar paper by ID, DOI:<doi>, arXiv:<id>, PMID:<id>, etc."""
    fields = fields or "title,authors,year,abstract,citationCount,referenceCount,influentialCitationCount,isOpenAccess,openAccessPdf,fieldsOfStudy,publicationVenue,externalIds,url,references,citations"
    encoded = urllib.parse.quote(paper_id, safe=":/")
    url = f"https://api.semanticscholar.org/graph/v1/paper/{encoded}?" + urllib.parse.urlencode({"fields": fields})
    try:
        return {"source": "semantic_scholar", "api_url": url, **_json_request(url, headers=_semantic_scholar_headers(), timeout=20)}
    except Exception as exc:
        return {"source": "semantic_scholar", "api_url": url, "error": str(exc)}


def crossref_search(query: str, limit: int = 5, *, crossref_filter: Optional[str] = None) -> Dict[str, Any]:
    """Search CrossRef metadata for DOI-backed journal articles, books, chapters, proceedings."""
    params = {"query": query, "rows": max(1, min(int(limit), 100))}
    if crossref_filter:
        params["filter"] = crossref_filter
    mailto = os.getenv("CROSSREF_MAILTO")
    if mailto:
        params["mailto"] = mailto
    url = "https://api.crossref.org/works?" + urllib.parse.urlencode(params)
    data = _json_request(url, timeout=20)
    items = []
    for item in data.get("message", {}).get("items", []):
        items.append({
            "title": " ".join((item.get("title") or [""])[0].split()),
            "DOI": item.get("DOI"),
            "type": item.get("type"),
            "publisher": item.get("publisher"),
            "container_title": (item.get("container-title") or [None])[0],
            "issued": item.get("issued", {}).get("date-parts", [[None]])[0],
            "authors": [" ".join(part for part in [a.get("given"), a.get("family")] if part) for a in item.get("author", [])[:10]],
            "url": item.get("URL"),
            "is_referenced_by_count": item.get("is-referenced-by-count"),
        })
    return {"source": "crossref", "api_url": url, "results": items, "raw_message": data.get("message", {})}


def pubmed_search(query: str, limit: int = 10, sort: str = "relevance") -> Dict[str, Any]:
    """Search PubMed/NIH via NCBI E-utilities and return PMIDs.

    Use for fatigue, stress, health, medicine, public health, occupational health,
    and neuroscience. Defaults to relevance rather than newest-first because broad
    multi-term queries otherwise drift into recent but weakly related papers.
    """
    params = urllib.parse.urlencode({"db": "pubmed", "term": query, "retmode": "json", "retmax": max(1, min(int(limit), 100)), "sort": sort})
    url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?{params}"
    data = _json_request(url, timeout=20)
    ids = data.get("esearchresult", {}).get("idlist", [])
    return {"source": "pubmed", "api_url": url, "ids": ids, "count": int(data.get("esearchresult", {}).get("count", 0))}


def pubmed_fetch(ids: Iterable[str]) -> Dict[str, Any]:
    """Fetch PubMed article summaries for PMIDs via NCBI ESummary."""
    id_list = [str(x) for x in ids]
    params = urllib.parse.urlencode({"db": "pubmed", "id": ",".join(id_list), "retmode": "json"})
    url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?{params}"
    data = _json_request(url, timeout=20)
    result = data.get("result", {})
    articles = []
    for pmid in result.get("uids", []):
        item = result.get(pmid, {})
        articles.append({
            "pmid": pmid,
            "title": item.get("title"),
            "authors": [a.get("name") for a in item.get("authors", [])],
            "journal": item.get("fulljournalname") or item.get("source"),
            "pubdate": item.get("pubdate"),
            "doi": next((aid.get("value") for aid in item.get("articleids", []) if aid.get("idtype") == "doi"), None),
            "url": f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/",
        })
    return {"source": "pubmed", "api_url": url, "results": articles}


def _site_search(query: str, sites: List[str], limit: int = 5, source: str = "site_search", search_url: Optional[str] = None) -> Dict[str, Any]:
    site_expr = " OR ".join(f"site:{s}" for s in sites)
    q = f"({site_expr}) {query}"
    out = web_search(q, limit=limit)
    if not out.get("data", {}).get("web") and search_url:
        # No-key web-search fallbacks can be blocked/rate-limited. Return the
        # institution's official search URL so callers still have a deterministic
        # next step instead of mistaking an empty result for no evidence.
        out.setdefault("data", {})["web"] = [{
            "url": search_url.format(q=urllib.parse.quote(query), q_plus=urllib.parse.quote_plus(query)),
            "title": f"Official {source} search for: {query}",
            "description": "Fallback link: web backend returned no parsed results.",
        }]
        out["fallback"] = "official_search_url"
    return {"source": source, "query": q, **out}


def who_search(query: str, limit: int = 5) -> Dict[str, Any]:
    """Search WHO pages/publications through the configured web search backend."""
    return _site_search(query, ["who.int"], limit, "who", "https://www.who.int/search?query={q_plus}")


def ilo_search(query: str, limit: int = 5) -> Dict[str, Any]:
    """Search ILO pages/publications through the configured web search backend."""
    return _site_search(query, ["ilo.org"], limit, "ilo", "https://www.ilo.org/search?query={q_plus}")


def eu_osha_search(query: str, limit: int = 5) -> Dict[str, Any]:
    """Search EU-OSHA pages/publications through the configured web search backend."""
    return _site_search(query, ["osha.europa.eu"], limit, "eu_osha", "https://osha.europa.eu/en/search?search_api_fulltext={q_plus}")


def academic_search(query: str, limit: int = 5) -> Dict[str, Any]:
    """Query several scholarly/public-health sources and keep failures isolated."""
    calls = {
        "arxiv": lambda: arxiv_search(query, max_results=limit),
        "semantic_scholar": lambda: semantic_scholar_search(query, limit=limit),
        "crossref": lambda: crossref_search(query, limit=limit),
        "pubmed": lambda: pubmed_fetch(pubmed_search(query, limit=limit).get("ids", [])),
        "who": lambda: who_search(query, limit=limit),
        "ilo": lambda: ilo_search(query, limit=limit),
        "eu_osha": lambda: eu_osha_search(query, limit=limit),
    }
    out: Dict[str, Any] = {"query": query, "sources": {}}
    for name, fn in calls.items():
        try:
            out["sources"][name] = fn()
        except Exception as exc:
            out["sources"][name] = {"error": str(exc)}
    return out


def sandbox_globals() -> Dict[str, Any]:
    """Convenience mapping for restricted exec/eval sandboxes."""
    return {
        "web_search": web_search,
        "web_extract": web_extract,
        "arxiv_search": arxiv_search,
        "semantic_scholar_search": semantic_scholar_search,
        "semantic_scholar_paper": semantic_scholar_paper,
        "crossref_search": crossref_search,
        "pubmed_search": pubmed_search,
        "pubmed_fetch": pubmed_fetch,
        "who_search": who_search,
        "ilo_search": ilo_search,
        "eu_osha_search": eu_osha_search,
        "academic_search": academic_search,
    }


def main(argv: Optional[List[str]] = None) -> int:
    p = argparse.ArgumentParser(description="Reusable web/academic search tools")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("search"); s.add_argument("query"); s.add_argument("--limit", type=int, default=5)
    e = sub.add_parser("extract"); e.add_argument("urls", nargs="+"); e.add_argument("--max-chars", type=int, default=12000)
    a = sub.add_parser("arxiv"); a.add_argument("query", nargs="?"); a.add_argument("--author"); a.add_argument("--category"); a.add_argument("--id", dest="ids"); a.add_argument("--max", type=int, default=5); a.add_argument("--sort", default="relevance")
    ss = sub.add_parser("semantic-scholar"); ss.add_argument("query"); ss.add_argument("--limit", type=int, default=5)
    sp = sub.add_parser("semantic-paper"); sp.add_argument("paper_id")
    cr = sub.add_parser("crossref"); cr.add_argument("query"); cr.add_argument("--limit", type=int, default=5); cr.add_argument("--filter")
    ps = sub.add_parser("pubmed"); ps.add_argument("query"); ps.add_argument("--limit", type=int, default=10); ps.add_argument("--ids-only", action="store_true")
    pf = sub.add_parser("pubmed-fetch"); pf.add_argument("ids", nargs="+")
    for name in ("who", "ilo", "eu-osha", "academic"):
        q = sub.add_parser(name); q.add_argument("query"); q.add_argument("--limit", type=int, default=5)
    args = p.parse_args(argv)
    if args.cmd == "search": out = web_search(args.query, args.limit)
    elif args.cmd == "extract": out = web_extract(args.urls, args.max_chars)
    elif args.cmd == "arxiv": out = arxiv_search(args.query, author=args.author, category=args.category, ids=args.ids, max_results=args.max, sort=args.sort)
    elif args.cmd == "semantic-scholar": out = semantic_scholar_search(args.query, args.limit)
    elif args.cmd == "semantic-paper": out = semantic_scholar_paper(args.paper_id)
    elif args.cmd == "crossref": out = crossref_search(args.query, args.limit, crossref_filter=args.filter)
    elif args.cmd == "pubmed":
        found = pubmed_search(args.query, args.limit)
        out = found if args.ids_only else {"search": found, "fetch": pubmed_fetch(found.get("ids", []))}
    elif args.cmd == "pubmed-fetch": out = pubmed_fetch(args.ids)
    elif args.cmd == "who": out = who_search(args.query, args.limit)
    elif args.cmd == "ilo": out = ilo_search(args.query, args.limit)
    elif args.cmd == "eu-osha": out = eu_osha_search(args.query, args.limit)
    else: out = academic_search(args.query, args.limit)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
