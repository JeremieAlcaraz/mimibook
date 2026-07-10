#!/usr/bin/env python3
from __future__ import annotations
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHAPTERS = ROOT / "chapters"
OUT = ROOT / "public" / "source-map.json"

def normalize(text: str) -> str:
    text = text.lower()
    text = text.replace("’", "'").replace("“", '"').replace("”", '"').replace("«", '"').replace("»", '"')
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"[^\wÀ-ÿ'\" -]+", "", text)
    return text.strip()

def iter_blocks(path: Path):
    lines = path.read_text(encoding="utf-8").splitlines()
    block = []
    start = None
    for idx, line in enumerate(lines, start=1):
        if line.strip():
            if start is None:
                start = idx
            block.append(line)
        else:
            if block:
                text = "\n".join(block).strip()
                yield start, idx - 1, text
                block, start = [], None
    if block:
        yield start, len(lines), "\n".join(block).strip()

blocks = []
for path in sorted(CHAPTERS.glob("*.md")):
    for i, (start, end, text) in enumerate(iter_blocks(path), start=1):
        if not text or text.startswith("<!--"):
            continue
        blocks.append({
            "id": f"{path.stem}-b{i:04d}",
            "file": str(path.relative_to(ROOT)),
            "line_start": start,
            "line_end": end,
            "text": text,
            "normalized": normalize(text),
        })
OUT.write_text(json.dumps({"blocks": blocks}, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"Wrote {OUT} with {len(blocks)} blocks")
