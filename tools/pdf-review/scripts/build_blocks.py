#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from book_context import book_root_from_env, load_registry, public_root, repo_relative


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


def chapter_paths(book_root: Path, registry: dict[str, object]) -> list[Path]:
    chapters = sorted(registry["publication"]["chapters"], key=lambda chapter: chapter["order"])
    paths = [book_root / Path(chapter["path"]) for chapter in chapters]
    if not paths:
        raise RuntimeError("Book registry contains no chapters")
    missing = [path for path in paths if not path.exists()]
    if missing:
        raise FileNotFoundError("Missing chapter(s): " + ", ".join(str(path) for path in missing))
    return paths


def build_source_map(book_root: Path, registry: dict[str, object]) -> dict[str, object]:
    blocks = []
    global_index = 0
    for chapter_order, path in enumerate(chapter_paths(book_root, registry), start=1):
        file_blocks = list(iter_blocks(path))
        visible_index = 0
        for raw_index, (start, end, text) in enumerate(file_blocks, start=1):
            if not text or text.startswith("<!--"):
                continue
            visible_index += 1
            global_index += 1
            blocks.append({
                "id": f"{path.stem}-b{visible_index:04d}",
                "file": repo_relative(path),
                "chapter_order": chapter_order,
                "block_index": visible_index,
                "raw_block_index": raw_index,
                "global_index": global_index,
                "line_start": start,
                "line_end": end,
                "text": text,
                "normalized": normalize(text),
            })
    return {"version": 3, "repo_root": str(book_root), "book_id": registry["book"]["id"], "blocks": blocks}


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the source map for one explicit book project.")
    parser.add_argument("--book-root", type=Path, default=None)
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    book_root = book_root_from_env(str(args.book_root) if args.book_root else None)
    registry = load_registry(book_root)
    output = args.output or (public_root(registry) / "source-map.json")
    output = output.expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = build_source_map(book_root, registry)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {output} with {len(payload['blocks'])} blocks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
