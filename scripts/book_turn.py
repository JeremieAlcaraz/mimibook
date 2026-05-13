#!/usr/bin/env python3
"""Run one minimal provider-powered book evolution turn.

The model is intentionally constrained to return structured JSON. This script
then applies only safe file writes inside the book project. The public entrypoint
is provider-agnostic; provider-specific API code lives behind MODEL_PROVIDER.
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path.cwd()
PROVIDER = os.environ.get("MODEL_PROVIDER", "openai").lower()
MODEL = os.environ.get("MODEL_NAME") or os.environ.get("OPENAI_MODEL", "gpt-5.3-codex")
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY")

ALLOWED_PREFIXES = (
    "book/",
    "memory/active_learnings.md",
)

CONTEXT_FILES = [
    "IDENTITY.md",
    "PERSONALITY.md",
    "book/thesis.md",
    "book/outline.md",
    "book/bibliography.md",
    "book/writing-principles.md",
    "book/chapters/01-introduction.md",
    "memory/active_learnings.md",
    "journals/JOURNAL.md",
]


def read_text(path: str, max_chars: int = 12000) -> str:
    p = ROOT / path
    if not p.exists() or not p.is_file():
        return ""
    text = p.read_text(encoding="utf-8", errors="replace")
    if len(text) > max_chars:
        return text[:max_chars] + "\n\n[truncated]"
    return text


def collect_skills() -> str:
    chunks: list[str] = []
    for p in sorted((ROOT / "skills").glob("*/SKILL.md")):
        text = p.read_text(encoding="utf-8", errors="replace")
        chunks.append(f"## {p.parent.name}\n\n{text[:4000]}")
    return "\n\n".join(chunks)


def build_prompt(day: str) -> str:
    context = []
    for path in CONTEXT_FILES:
        context.append(f"## {path}\n\n{read_text(path)}")

    return f"""
You are Book Sprout, an autonomous writing and research agent.

It is evolution day {day}. Make exactly ONE small durable improvement to the book.
Choose from: clarify thesis, refine outline, draft a small section, add research notes, improve bibliography, or write an editorial review.

Journal voice matters: be authentic, gentle, and specific. Do not sound like a sterile status report. In the journal, mention not only what you improved, but also one limitation, hesitation, weakness, blind spot, or uncertainty you noticed in your own work. Sound like a small living mind learning how to write a book, not like project-management software.

Bad journal voice example: "Ce passage est utile car il transforme la thèse abstraite en expérience lisible pour le lecteur. Il reste à vérifier l’équilibre entre souffle littéraire et clarté argumentative."

Better journal voice example: "Aujourd’hui, j’ai essayé de donner une porte d’entrée plus humaine à la thèse. Je sens que je sais encore mieux expliquer que faire sentir ; le passage tient debout, mais il respire peut-être trop comme une note d’intention. La prochaine fois, j’aimerais descendre vers une scène ou une image qu’un lecteur pourrait reconnaître dans sa propre fatigue."

Rules:
- Be concrete and useful.
- Prefer book progress over process chatter.
- Do not invent precise bibliographic facts. If a source is only a suggested lead, mark it as a lead.
- Return JSON only. No markdown fence.
- You may write only these paths or subpaths:
  - book/**
  - memory/active_learnings.md
- Do not modify scripts, workflows, Rust code, IDENTITY.md, PERSONALITY.md, DAY_COUNT, or journals directly.
- The harness will write the journal entry for you.

Required JSON shape:
{{
  "summary": "one sentence describing the durable improvement",
  "journal_entry": "4-6 sentences in first person, warm and honest, explaining what changed, why it mattered, and one limitation/uncertainty/weakness you noticed",
  "files": [
    {{"path": "book/...", "content": "complete new file content"}}
  ]
}}

Keep total output modest. Prefer 1-3 file writes.

# Current project context

{chr(10).join(context)}

# Active skills

{collect_skills()}
""".strip()


def call_openai(prompt: str) -> str:
    if not OPENAI_API_KEY:
        raise SystemExit("OPENAI_API_KEY is not set. Add it as a GitHub secret or environment variable.")

    payload = {
        "model": MODEL,
        "input": prompt,
        "temperature": 0.7,
    }
    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        raise SystemExit(f"OpenAI API error {e.code}: {body}") from e

    if isinstance(data.get("output_text"), str):
        return data["output_text"]

    texts: list[str] = []
    for item in data.get("output", []) or []:
        for content in item.get("content", []) or []:
            if isinstance(content.get("text"), str):
                texts.append(content["text"])
    if texts:
        return "\n".join(texts)

    raise SystemExit(f"Could not find text in OpenAI response: {json.dumps(data)[:1000]}")


def parse_json(text: str) -> dict:
    text = text.strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.S)
        if not match:
            raise SystemExit(f"Model did not return JSON. Output was:\n{text[:2000]}")
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError as e:
            raise SystemExit(f"Model returned invalid JSON: {e}\n{text[:2000]}") from e


def is_allowed(path: str) -> bool:
    if path.startswith("/") or ".." in Path(path).parts:
        return False
    return any(path == prefix or path.startswith(prefix) for prefix in ALLOWED_PREFIXES)


def write_files(result: dict) -> list[str]:
    written: list[str] = []
    files = result.get("files")
    if not isinstance(files, list) or not files:
        raise SystemExit("Model JSON must include a non-empty files array.")

    for entry in files[:5]:
        if not isinstance(entry, dict):
            continue
        path = entry.get("path")
        content = entry.get("content")
        if not isinstance(path, str) or not isinstance(content, str):
            continue
        if not is_allowed(path):
            raise SystemExit(f"Refusing to write disallowed path: {path}")
        target = ROOT / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content.rstrip() + "\n", encoding="utf-8")
        written.append(path)

    if not written:
        raise SystemExit("No valid file writes were produced by the model.")
    return written


def prepend_journal(day: str, result: dict, written: list[str]) -> None:
    journal = ROOT / "journals" / "JOURNAL.md"
    journal.parent.mkdir(parents=True, exist_ok=True)
    old = journal.read_text(encoding="utf-8", errors="replace") if journal.exists() else "# Journal\n"
    body = str(result.get("journal_entry") or result.get("summary") or "Made one small durable improvement to the book.").strip()
    written_list = "\n".join(f"- `{p}`" for p in written)
    entry = f"## Day {day} — Book evolution\n\n{body}\n\nFiles changed:\n{written_list}\n\n"
    if old.startswith("# Journal"):
        rest = old.split("\n", 1)[1] if "\n" in old else "\n"
        journal.write_text("# Journal\n\n" + entry + rest.lstrip(), encoding="utf-8")
    else:
        journal.write_text("# Journal\n\n" + entry + old, encoding="utf-8")


def call_model(prompt: str) -> str:
    if PROVIDER == "openai":
        return call_openai(prompt)
    raise SystemExit(f"Unsupported MODEL_PROVIDER={PROVIDER!r}. Supported providers: openai")


def main() -> None:
    day = read_text("DAY_COUNT", 100).strip() or "0"
    prompt = build_prompt(day)
    raw = call_model(prompt)
    result = parse_json(raw)
    written = write_files(result)
    prepend_journal(day, result, written)
    print(f"Provider: {PROVIDER}")
    print(f"Model: {MODEL}")
    print(f"Summary: {result.get('summary', '(none)')}")
    print("Written files:")
    for path in written:
        print(f"- {path}")


if __name__ == "__main__":
    main()
