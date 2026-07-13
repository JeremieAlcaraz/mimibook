#!/usr/bin/env python3
from __future__ import annotations

import json
import re
from pathlib import Path

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
CHAPTERS = REPO_ROOT / "book" / "chapters"
OUT = TOOL_ROOT / "public" / "source-map.json"

CHAPTER_ORDER = [
    "00-avant-propos-remerciements.md",
    "00-introduction-avant-meme-de-sortir-du-lit.md",
    "01-tout-reclame-notre-attention.md",
    "02-la-performance-est-devenue-une-ambiance.md",
    "03-organiser-sa-vie-puis-s-y-perdre.md",
    "04-la-fatigue-invisible.md",
    "05-retrouver-du-silence.md",
    "06-le-monde-va-vite-pas-nous.md",
    "07-une-autre-maniere-de-travailler.md",
    "08-technologie-outil-ou-climat-mental.md",
    "09-refaire-de-la-place-au-vivant.md",
    "10-conclusion-habiter-a-nouveau-sa-vie.md",
]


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


def chapter_paths() -> list[Path]:
    paths = [CHAPTERS / name for name in CHAPTER_ORDER]
    missing = [path for path in paths if not path.exists()]
    if missing:
        raise FileNotFoundError("Missing chapter(s): " + ", ".join(str(path) for path in missing))
    return paths


def build_source_map() -> dict[str, object]:
    blocks = []
    global_index = 0
    for chapter_order, path in enumerate(chapter_paths(), start=1):
        file_blocks = list(iter_blocks(path))
        visible_index = 0
        for raw_index, (start, end, text) in enumerate(file_blocks, start=1):
            if not text or text.startswith("<!--"):
                continue
            visible_index += 1
            global_index += 1
            blocks.append({
                "id": f"{path.stem}-b{visible_index:04d}",
                "file": str(path.relative_to(REPO_ROOT)),
                "chapter_order": chapter_order,
                "block_index": visible_index,
                "raw_block_index": raw_index,
                "global_index": global_index,
                "line_start": start,
                "line_end": end,
                "text": text,
                "normalized": normalize(text),
            })
    return {"version": 3, "repo_root": str(REPO_ROOT), "blocks": blocks}


def main() -> int:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = build_source_map()
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {OUT} with {len(payload['blocks'])} blocks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
