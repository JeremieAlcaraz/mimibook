#!/usr/bin/env python3
from __future__ import annotations
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHAPTERS = ROOT / "chapters"
OUT = ROOT / "public" / "source-map.json"


def normalize(text: str) -> str:
    text = text.lower()
    text = text.replace("\u00ad", "")
    text = text.replace("ﬁ", "fi").replace("ﬂ", "fl")
    text = text.replace("’", "'").replace("“", '"').replace("”", '"').replace("«", '"').replace("»", '"')
    text = text.replace("–", "-").replace("—", "-")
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
global_index = 0
for chapter_order, path in enumerate(sorted(CHAPTERS.glob("*.md")), start=1):
    file_blocks = list(iter_blocks(path))
    visible_index = 0
    for raw_index, (start, end, text) in enumerate(file_blocks, start=1):
        if not text or text.startswith("<!--"):
            continue
        visible_index += 1
        global_index += 1
        blocks.append({
            "id": f"{path.stem}-b{visible_index:04d}",
            "file": str(path.relative_to(ROOT)),
            "chapter_order": chapter_order,
            "block_index": visible_index,
            "raw_block_index": raw_index,
            "global_index": global_index,
            "line_start": start,
            "line_end": end,
            "text": text,
            "normalized": normalize(text),
        })

OUT.write_text(json.dumps({"version": 2, "blocks": blocks}, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"Wrote {OUT} with {len(blocks)} blocks")
